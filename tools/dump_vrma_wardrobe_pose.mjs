#!/usr/bin/env node
/** Export a single posed outfit as world-space body/garment geometry for clearance QA. */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import * as THREE from "../preview/vendor/three.module.min.js";
import { GLTFLoader } from "../preview/vendor/GLTFLoader.js";
import { VRMLoaderPlugin, VRMUtils } from "../preview/vendor/three-vrm.module.min.js";
import {
  VRMAnimationLoaderPlugin,
  createVRMAnimationClip,
} from "../preview/vendor/three-vrm-animation.module.min.js";
import { WardrobeManager } from "../preview/character3d/wardrobe-manager.js";
import { CollisionContactSolver } from "../preview/character3d/collision-contact-solver.js";
import { IkFkSolver } from "../preview/character3d/ik-fk-solver.js";
import { AnimationController } from "../preview/character3d/animation-controller.js";
import { installHeadlessStubs } from "./dump_posed_vrm.mjs";

const [clipId = "idle", timeArg = "0", outfit = "gothic_canon", outPath = "/tmp/ai-posed-wardrobe.json", poseEaseArg = "0"] = process.argv.slice(2);
const poseEase = Math.max(0, Math.min(1, Number(poseEaseArg) || 0));
const rootDir = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const asset = (...parts) => path.join(rootDir, "preview/assets/vrm", ...parts);
installHeadlessStubs();

const loader = new GLTFLoader();
loader.register((parser) => new VRMLoaderPlugin(parser));
loader.register((parser) => new VRMAnimationLoaderPlugin(parser));
async function parseGlb(file) {
  const bytes = fs.readFileSync(file);
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const base = pathToFileURL(`${path.dirname(file)}${path.sep}`).href;
  return loader.parseAsync(buffer, base);
}

const mainGltf = await parseGlb(asset("Ai_Canonical_3D.vrm"));
const vrm = mainGltf.userData.vrm;
// Match the exact mesh/skeleton preprocessing order used by VrmCharacterViewport.init().
VRMUtils.removeUnnecessaryVertices(vrm.scene);
VRMUtils.combineSkeletons(vrm.scene);
VRMUtils.rotateVRM0(vrm);
const stage = new THREE.Scene();
stage.add(vrm.scene);
const collision = new CollisionContactSolver(vrm);
const wardrobe = new WardrobeManager(vrm, stage, loader, "", collision);
const ik = new IkFkSolver(vrm, stage, collision);
const poseSanitizer = new AnimationController(vrm, loader, {});
let dressVrm = null;
if (outfit === "gothic_dress") {
  const dressGltf = await parseGlb(asset("garments/Ai_Gothic_Dress_3D.vrm"));
  dressVrm = dressGltf.userData.vrm;
  VRMUtils.rotateVRM0(dressVrm);
  stage.add(dressVrm.scene);
  wardrobe.dressVrm = dressVrm;
  wardrobe.equipped = new Set(["dress", "stockings", "choker", "boots"]);
  wardrobe._refreshVisibilityAndColliders();
} else if (outfit === "bra_panties") {
  wardrobe.equipped = new Set(["bra", "panties"]);
  wardrobe._refreshVisibilityAndColliders();
} else if (outfit !== "gothic_canon") {
  throw new Error(`Unknown outfit: ${outfit}`);
}

let time = 0;
if (clipId !== "rest") {
  const animGltf = await parseGlb(asset("animations", `${clipId}.vrma`));
  const vrmAnim = animGltf.userData.vrmAnimations?.[0];
  if (!vrmAnim) throw new Error(`No VRMA animation in ${clipId}.vrma`);
  const clip = createVRMAnimationClip(vrmAnim, vrm);
  const mixer = new THREE.AnimationMixer(vrm.scene);
  mixer.clipAction(clip).play();
  time = Math.max(0, Math.min(Number(timeArg), clip.duration));
  vrm.humanoid?.resetNormalizedPose();
  mixer.setTime(time);
  poseSanitizer.currentClipId = clipId;
}
// The live viewport currently disables the experimental corrective morph for all
// locomotion modes; keep the audit in sync until that target is repaired and revalidated.
if (poseEase > 0) {
  vrm.scene.traverse((obj) => {
    if (!obj.isMesh) return;
    const materials = Array.isArray(obj.material) ? obj.material : [obj.material];
    const hasPanties = materials.some((mat) => mat?.name === "M_Ai_Panties_3D");
    const targetIndex = obj.morphTargetDictionary?.Ai_Panties_PoseEase;
    if (hasPanties && targetIndex !== undefined && obj.morphTargetInfluences?.length) {
      obj.morphTargetInfluences[targetIndex] = poseEase;
    }
  });
}
if (clipId !== "rest") {
  poseSanitizer.sanitizeAnimatedPose(ik, collision, 1 / 60);
}
vrm.update(1 / 60);
vrm.scene.updateMatrixWorld(true);
if (dressVrm) {
  wardrobe.updateCompanionGarments(1 / 60, null);
  dressVrm.scene.updateMatrixWorld(true);
}

const skinName = (name) => name.startsWith("M_Ai_Skin_") || name.endsWith("_Body_00_SKIN");
const garmentName = (name) =>
  name.startsWith("M_Ai_") && !name.startsWith("M_Ai_Skin_") ||
  ["F00_001_01_Bottoms_01_CLOTH", "F00_001_01_Shoes_01_CLOTH", "F00_002_01_Tops_01_CLOTH"].includes(name) ||
  name.includes("Onepiece_");
const packed = [];
const tmp = new THREE.Vector3();
for (const sceneRoot of [vrm.scene, dressVrm?.scene].filter(Boolean)) {
  sceneRoot.updateMatrixWorld(true);
  sceneRoot.traverse((obj) => {
    if (!obj.isMesh || !obj.visible) return;
    let raw = obj.material;
    const materials = Array.isArray(raw) ? raw : [raw];
    const relevant = materials.some((mat) => skinName(mat?.name || "") || garmentName(mat?.name || ""));
    if (!relevant) return;
    if (obj.isSkinnedMesh && obj.skeleton) obj.skeleton.update();
    const posAttr = obj.geometry.attributes.position;
    const worldPos = new Float32Array(posAttr.count * 3);
    for (let i = 0; i < posAttr.count; i++) {
      // getVertexPosition applies morph targets and skinning, matching the rendered mesh.
      if (obj.isSkinnedMesh) obj.getVertexPosition(i, tmp);
      else tmp.fromBufferAttribute(posAttr, i);
      tmp.applyMatrix4(obj.matrixWorld);
      worldPos.set([tmp.x, tmp.y, tmp.z], i * 3);
    }
    const index = obj.geometry.index;
    const groups = obj.geometry.groups.length
      ? obj.geometry.groups
      : [{ start: 0, count: index ? index.count : posAttr.count, materialIndex: 0 }];
    for (const group of groups) {
      const mat = materials[group.materialIndex || 0] || materials[0];
      const name = mat?.name || "";
      if (name.includes("(Outline)") || !(skinName(name) || garmentName(name))) continue;
      const indices = new Uint32Array(group.count);
      for (let k = 0; k < group.count; k++) indices[k] = index ? index.getX(group.start + k) : group.start + k;
      packed.push({
        name,
        kind: skinName(name) ? "skin" : "garment",
        positions: Array.from(worldPos),
        indices: Array.from(indices),
      });
    }
  });
}
fs.writeFileSync(outPath, JSON.stringify({ clipId, time, outfit, primitives: packed }));
console.log(`Wrote ${packed.length} posed body/garment primitives for ${outfit}/${clipId}@${time}s to ${outPath}`);
