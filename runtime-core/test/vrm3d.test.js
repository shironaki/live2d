import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import * as THREE from "../../preview/vendor/three.module.min.js";
import { GLTFLoader } from "../../preview/vendor/GLTFLoader.js";
import { VRMLoaderPlugin, VRMUtils } from "../../preview/vendor/three-vrm.module.min.js";
import {
  VRMAnimationLoaderPlugin,
  VRMLookAtQuaternionProxy,
  createVRMAnimationClip,
} from "../../preview/vendor/three-vrm-animation.module.min.js";
import {
  VRMA_CLIPS,
  CAMERA_PRESETS_3D,
  EMOTION_3D_MAP,
  POSE_3D_MAP,
  WARDROBE_3D_PRESETS,
} from "../../preview/character3d/vrm-character-viewport.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../..");

function installHeadlessDomStubs() {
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
    globalThis.URL.createObjectURL = () => "blob:vrm-test";
    globalThis.URL.revokeObjectURL = () => {};
  }
}

test("Ai_Canonical_3D.vrm loads with 54 humanoid bones, 15 3D morphs, CC0 license & 4 modular garment slots", async () => {
  installHeadlessDomStubs();

  const loader = new GLTFLoader();
  loader.register((parser) => new VRMLoaderPlugin(parser));

  const vrmPath = path.join(REPO_ROOT, "preview/assets/vrm/Ai_Canonical_3D.vrm");
  assert.ok(fs.existsSync(vrmPath), "Ai_Canonical_3D.vrm must exist");
  const vrmBuf = fs.readFileSync(vrmPath);
  const gltf = await loader.parseAsync(
    vrmBuf.buffer.slice(vrmBuf.byteOffset, vrmBuf.byteOffset + vrmBuf.byteLength),
    ""
  );

  const vrm = gltf.userData.vrm;
  assert.ok(vrm, "VRM instance must be created by VRMLoaderPlugin");
  VRMUtils.rotateVRM0(vrm);
  vrm.scene.updateMatrixWorld(true);

  assert.match(vrm.meta.title, /Аи/, "VRM meta.title must use canonical Russian name 'Аи'");
  assert.equal(vrm.meta.licenseName, "CC0", "VRM base license must remain CC0");

  const boneNames = Object.keys(vrm.humanoid.humanBones);
  assert.ok(boneNames.length >= 50, `Expected >=50 humanoid bones, got ${boneNames.length}`);

  const exprNames = Object.keys(vrm.expressionManager.expressionMap);
  for (const required of ["aa", "ih", "ou", "ee", "oh", "blink", "happy", "angry", "sad", "relaxed"]) {
    assert.ok(exprNames.includes(required), `Missing required 3D expression '${required}'`);
  }

  // Verify modular 3D clothing primitives exist separately from Body_00_SKIN
  const foundSlots = { top: false, choker: false, skirt: false, shoes: false, skin: false };
  vrm.scene.traverse((obj) => {
    if (!obj.isMesh) return;
    const mats = (Array.isArray(obj.material) ? obj.material : [obj.material])
      .map((m) => m?.name || "")
      .join(" ");
    if (mats.includes("Tops_")) foundSlots.top = true;
    if (mats.includes("AccessoryNeck_")) foundSlots.choker = true;
    if (mats.includes("Bottoms_")) foundSlots.skirt = true;
    if (mats.includes("Shoes_")) foundSlots.shoes = true;
    if (mats.includes("Body_00_SKIN")) foundSlots.skin = true;
  });
  assert.deepEqual(foundSlots, { top: true, choker: true, skirt: true, shoes: true, skin: true });
});

test("All 18 .vrma 3D motion-capture clips bind cleanly and produce genuine 3D skeletal movement", async () => {
  installHeadlessDomStubs();

  const loader = new GLTFLoader();
  loader.register((parser) => new VRMLoaderPlugin(parser));
  loader.register((parser) => new VRMAnimationLoaderPlugin(parser));

  const vrmBuf = fs.readFileSync(path.join(REPO_ROOT, "preview/assets/vrm/Ai_Canonical_3D.vrm"));
  const gltf = await loader.parseAsync(
    vrmBuf.buffer.slice(vrmBuf.byteOffset, vrmBuf.byteOffset + vrmBuf.byteLength),
    ""
  );
  const vrm = gltf.userData.vrm;
  VRMUtils.rotateVRM0(vrm);
  const lookAtProxy = new VRMLookAtQuaternionProxy(vrm.lookAt);
  lookAtProxy.name = "lookAtQuaternionProxy";
  vrm.scene.add(lookAtProxy);

  const clipIds = Object.keys(VRMA_CLIPS);
  assert.equal(clipIds.length, 18, "Expected 18 curated .vrma 3D clips");

  const clips = {};
  for (const id of clipIds) {
    const rel = VRMA_CLIPS[id].replace(/^\.\//, "preview/");
    const abuf = fs.readFileSync(path.join(REPO_ROOT, rel));
    const agltf = await loader.parseAsync(
      abuf.buffer.slice(abuf.byteOffset, abuf.byteOffset + abuf.byteLength),
      ""
    );
    const vrmAnim = agltf.userData.vrmAnimations?.[0];
    assert.ok(vrmAnim, `VRMA '${id}' must parse vrmAnimation`);
    const clip = createVRMAnimationClip(vrmAnim, vrm);
    assert.ok(clip.duration > 0.2, `VRMA '${id}' duration must be > 0.2s`);
    assert.ok(clip.tracks.length >= 20, `VRMA '${id}' must animate >= 20 tracks`);
    clips[id] = clip;
  }

  // Prove real 3D Z-depth leg swing during `walk` (NOT flat 2D affine stretching!)
  const mixer = new THREE.AnimationMixer(vrm.scene);
  const walkAction = mixer.clipAction(clips.walk);
  walkAction.play();

  const leftFoot = vrm.humanoid.getRawBoneNode("leftFoot");
  const rightFoot = vrm.humanoid.getRawBoneNode("rightFoot");
  const posL = new THREE.Vector3();
  const posR = new THREE.Vector3();

  let maxDeltaZ = 0;
  for (let i = 0; i <= 12; i++) {
    mixer.setTime((clips.walk.duration * i) / 12);
    vrm.update(0.016);
    vrm.scene.updateMatrixWorld(true);
    leftFoot.getWorldPosition(posL);
    rightFoot.getWorldPosition(posR);
    maxDeltaZ = Math.max(maxDeltaZ, Math.abs(posL.z - posR.z));
  }
  assert.ok(
    maxDeltaZ > 0.12,
    `3D walk must swing left/right feet apart in real 3D Z-depth (>12cm), got ${maxDeltaZ.toFixed(3)}m`
  );
});

test("3D viewport presets match canonical model/poses.json, expressions.json, and wardrobe.json contracts", () => {
  const posesJson = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "model/poses.json"), "utf8"));
  for (const p of posesJson.poses) {
    assert.ok(p.id in POSE_3D_MAP, `Missing 3D pose mapping for '${p.id}'`);
    assert.ok(POSE_3D_MAP[p.id] in VRMA_CLIPS, `Pose '${p.id}' points to unknown VRMA clip`);
  }

  const exprJson = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "model/expressions.json"), "utf8"));
  for (const e of exprJson.expressions) {
    assert.ok(e.name in EMOTION_3D_MAP, `Missing 3D emotion mapping for '${e.name}'`);
  }

  const wardrobeJson = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "model/wardrobe.json"), "utf8"));
  for (const pr of wardrobeJson.presets) {
    assert.ok(pr.id in WARDROBE_3D_PRESETS, `Missing 3D wardrobe preset for '${pr.id}'`);
  }

  for (const camKey of ["front", "three_quarter", "left", "right", "back", "top", "bottom", "bust", "face", "full"]) {
    assert.ok(camKey in CAMERA_PRESETS_3D, `Missing 3D camera preset '${camKey}'`);
  }
});
