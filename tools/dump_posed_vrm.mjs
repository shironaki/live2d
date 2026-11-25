/**
 * Headless Three.js + `@pixiv/three-vrm` World-Space Posed Mesh Exporter for Visual & Geometric QA.
 */
import fs from "node:fs";
import path from "node:path";
import * as THREE from "../preview/vendor/three.module.min.js";
import { GLTFLoader } from "../preview/vendor/GLTFLoader.js";
import { VRMLoaderPlugin, VRMUtils } from "../preview/vendor/three-vrm.module.min.js";
import {
  VRMAnimationLoaderPlugin,
  VRMLookAtQuaternionProxy,
  createVRMAnimationClip,
} from "../preview/vendor/three-vrm-animation.module.min.js";

export function installHeadlessStubs() {
  const origWarn = console.warn;
  console.warn = (...a) => {
    if (!String(a[0]).includes("specVersion")) origWarn(...a);
  };
  globalThis.self = globalThis;
  globalThis.window = globalThis;
  if (!globalThis.ProgressEvent) {
    globalThis.ProgressEvent = class ProgressEvent {
      constructor(type, init = {}) {
        this.type = type;
        Object.assign(this, init);
      }
    };
  }
  if (!globalThis.document) {
    globalThis.document = {
      createElementNS: (_ns, tag) =>
        tag === "img"
          ? {
              width: 64,
              height: 64,
              addEventListener(ev, cb) {
                if (ev === "load") setTimeout(cb, 0);
              },
              removeEventListener() {},
            }
          : {
              getContext: () => ({
                drawImage() {},
                fillRect() {},
                getImageData: () => ({ data: new Uint8ClampedArray(16) }),
              }),
            },
    };
  }
  if (!globalThis.URL.createObjectURL) {
    globalThis.URL.createObjectURL = () => "blob:headless";
    globalThis.URL.revokeObjectURL = () => {};
  }
}

/** Extract embedded PNG images from a GLB/VRM file into `outDir` and map `materialName -> pngPath`. */
export function extractGlbMaterialTextures(glbPath, outDir, prefix = "vrm") {
  fs.mkdirSync(outDir, { recursive: true });
  const raw = fs.readFileSync(glbPath);
  const c0Len = raw.readUInt32LE(12);
  const gltf = JSON.parse(raw.subarray(20, 20 + c0Len).toString("utf8"));
  const binStart = 20 + c0Len + 8;

  const imagePaths = [];
  for (let i = 0; i < (gltf.images || []).length; i++) {
    const img = gltf.images[i];
    if (img.bufferView !== undefined) {
      const bv = gltf.bufferViews[img.bufferView];
      const off = binStart + (bv.byteOffset || 0);
      const slice = raw.subarray(off, off + bv.byteLength);
      const p = path.join(outDir, `${prefix}_img_${i}.png`);
      fs.writeFileSync(p, slice);
      imagePaths[i] = p;
    }
  }

  const matTexMap = new Map();
  const vrmMats = gltf.extensions?.VRM?.materialProperties || [];
  for (let mi = 0; mi < (gltf.materials || []).length; mi++) {
    const m = gltf.materials[mi];
    let texIdx = m.pbrMetallicRoughness?.baseColorTexture?.index;
    if (texIdx === undefined && vrmMats[mi]?.textureProperties?._MainTex !== undefined) {
      texIdx = vrmMats[mi].textureProperties._MainTex;
    }
    if (texIdx !== undefined && gltf.textures?.[texIdx]?.source !== undefined) {
      const srcIdx = gltf.textures[texIdx].source;
      if (imagePaths[srcIdx]) {
        matTexMap.set(m.name, imagePaths[srcIdx]);
      }
    }
  }
  return matTexMap;
}

/**
 * Dump all visible meshes in `roots` (`[vrm.scene, ...]`) after skinning + morph targets
 * into `outJsonPath` + `outBinPath` for `tools/rasterize_3d.py` & `scipy` collision checks.
 */
export function dumpWorldScene(roots, matTexMap, outJsonPath, outBinPath) {
  const textures = {};
  const pathToTexId = new Map();
  let nextTexId = 0;

  const primMeta = [];
  const chunks = [];
  let byteOffset = 0;

  const tmpPos = new THREE.Vector3();
  const tmpNrm = new THREE.Vector3();
  const normalMatrix = new THREE.Matrix3();

  for (const root of roots) {
    if (!root || !root.visible) continue;
    root.updateMatrixWorld(true);
    root.traverse((obj) => {
      if (!obj.isMesh || !obj.visible) return;
      // Check ancestor visibility
      let p = obj.parent;
      while (p) {
        if (!p.visible) return;
        p = p.parent;
      }

      if (obj.isSkinnedMesh && obj.skeleton) {
        obj.skeleton.update();
      }
      const geo = obj.geometry;
      const posAttr = geo.attributes.position;
      const nrmAttr = geo.attributes.normal;
      const uvAttr = geo.attributes.uv;
      if (!posAttr) return;

      const vCount = posAttr.count;
      const worldPos = new Float32Array(vCount * 3);
      const worldNrm = new Float32Array(vCount * 3);
      const uvs = new Float32Array(vCount * 2);

      // Bake morphTargetInfluences + skinning into exact world-space vertices!
      const morphPos = geo.morphAttributes?.position;
      const influences = obj.morphTargetInfluences;
      normalMatrix.getNormalMatrix(obj.matrixWorld);

      for (let vi = 0; vi < vCount; vi++) {
        tmpPos.fromBufferAttribute(posAttr, vi);
        if (morphPos && influences) {
          for (let mi = 0; mi < morphPos.length; mi++) {
            const inf = influences[mi];
            if (inf && Math.abs(inf) > 1e-4) {
              tmpPos.x += morphPos[mi].getX(vi) * inf;
              tmpPos.y += morphPos[mi].getY(vi) * inf;
              tmpPos.z += morphPos[mi].getZ(vi) * inf;
            }
          }
        }
        if (obj.isSkinnedMesh) {
          obj.applyBoneTransform(vi, tmpPos);
        }
        tmpPos.applyMatrix4(obj.matrixWorld);
        worldPos[vi * 3] = tmpPos.x;
        worldPos[vi * 3 + 1] = tmpPos.y;
        worldPos[vi * 3 + 2] = tmpPos.z;

        if (nrmAttr) {
          tmpNrm.fromBufferAttribute(nrmAttr, vi);
          tmpNrm.applyMatrix3(normalMatrix).normalize();
          worldNrm[vi * 3] = tmpNrm.x;
          worldNrm[vi * 3 + 1] = tmpNrm.y;
          worldNrm[vi * 3 + 2] = tmpNrm.z;
        } else {
          worldNrm[vi * 3 + 2] = 1;
        }

        if (uvAttr) {
          uvs[vi * 2] = uvAttr.getX(vi);
          uvs[vi * 2 + 1] = uvAttr.getY(vi);
        }
      }

      const posBytes = Buffer.from(worldPos.buffer);
      const nrmBytes = Buffer.from(worldNrm.buffer);
      const uvBytes = Buffer.from(uvs.buffer);
      const posOffset = byteOffset;
      chunks.push(posBytes);
      byteOffset += posBytes.length;
      const nrmOffset = byteOffset;
      chunks.push(nrmBytes);
      byteOffset += nrmBytes.length;
      const uvOffset = byteOffset;
      chunks.push(uvBytes);
      byteOffset += uvBytes.length;

      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      const groups =
        geo.groups && geo.groups.length > 0
          ? geo.groups
          : [{ start: 0, count: geo.index ? geo.index.count : vCount, materialIndex: 0 }];

      for (const grp of groups) {
        const mat = mats[grp.materialIndex || 0] || mats[0];
        if (!mat || mat.visible === false) continue;
        const mName = mat.name || "";
        if (mName.includes("(Outline)")) continue;

        const idxArr = new Uint32Array(grp.count);
        if (geo.index) {
          for (let k = 0; k < grp.count; k++) {
            idxArr[k] = geo.index.getX(grp.start + k);
          }
        } else {
          for (let k = 0; k < grp.count; k++) {
            idxArr[k] = grp.start + k;
          }
        }
        const idxBytes = Buffer.from(idxArr.buffer);
        const idxOffset = byteOffset;
        chunks.push(idxBytes);
        byteOffset += idxBytes.length;

        const cleanMatName = mName.replace(/\s*\(Instance\)\s*/g, "");
        const texPath = mat.userData?.overrideTexPath || matTexMap.get(cleanMatName) || matTexMap.get(mName);
        let texId = -1;
        if (texPath) {
          if (!pathToTexId.has(texPath)) {
            pathToTexId.set(texPath, nextTexId);
            textures[nextTexId] = texPath;
            nextTexId++;
          }
          texId = pathToTexId.get(texPath);
        }

        const c = mat.color || { r: 1, g: 1, b: 1 };
        const sc = mat.shadeColorFactor || { r: c.r * 0.84, g: c.g * 0.78, b: c.b * 0.82 };
        primMeta.push({
          meshName: obj.name,
          matName: cleanMatName,
          vertexCount: vCount,
          indexCount: grp.count,
          posOffset,
          nrmOffset,
          uvOffset,
          idxOffset,
          texId,
          color: [c.r, c.g, c.b],
          shadeColor: [sc.r, sc.g, sc.b],
          doubleSided: true,
          alphaCutoff: mName.includes("EYE") || mName.includes("FACE") ? 0.25 : 0.18,
        });
      }
    });
  }

  fs.writeFileSync(outBinPath, Buffer.concat(chunks));
  fs.writeFileSync(outJsonPath, JSON.stringify({ textures, primitives: primMeta }));
}
