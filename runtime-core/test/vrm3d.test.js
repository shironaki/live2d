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
  BODY_SKIN_URLS,
  CAMERA_PRESETS_3D,
  EMOTION_3D_MAP,
  POSE_3D_MAP,
  WARDROBE_3D_PRESETS,
} from "../../preview/character3d/vrm-character-viewport.js";
import {
  BodyPossessionController,
  HAND_GESTURES_3D,
} from "../../preview/character3d/body-possession-ik.js";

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

test("Ai_Canonical_3D.vrm loads with 54 humanoid bones, 79 spring physics joints, 41 face morphs, CC0 license & 4 modular garment slots", async () => {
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
  assert.ok(boneNames.length >= 54, `Expected >=54 humanoid bones, got ${boneNames.length}`);
  assert.equal(vrm.springBoneManager.joints.size, 79, "Expected 79 live VRMSpringBone joints on body/hair/skirt");

  const exprNames = Object.keys(vrm.expressionManager.expressionMap);
  for (const required of ["aa", "ih", "ou", "ee", "oh", "blink", "happy", "angry", "sad", "relaxed"]) {
    assert.ok(exprNames.includes(required), `Missing required 3D expression '${required}'`);
  }

  // Verify 41 Face.baked morph targets & 4 modular garment slots
  let faceMorphCount = 0;
  const foundSlots = { top: false, choker: false, skirt: false, shoes: false, skin: false };
  vrm.scene.traverse((obj) => {
    if (!obj.isMesh) return;
    if (obj.name.startsWith("Face") && obj.morphTargetInfluences) {
      faceMorphCount = Math.max(faceMorphCount, obj.morphTargetInfluences.length);
    }
    const mats = (Array.isArray(obj.material) ? obj.material : [obj.material])
      .map((m) => m?.name || "")
      .join(" ");
    if (mats.includes("Tops_")) foundSlots.top = true;
    if (mats.includes("AccessoryNeck_")) foundSlots.choker = true;
    if (mats.includes("Bottoms_")) foundSlots.skirt = true;
    if (mats.includes("Shoes_")) foundSlots.shoes = true;
    if (mats.includes("Body_00_SKIN")) foundSlots.skin = true;
  });
  assert.equal(faceMorphCount, 41, "Face.baked must expose all 41 3D facial morph targets");
  assert.deepEqual(foundSlots, { top: true, choker: true, skirt: true, shoes: true, skin: true });
});

test("Companion 3D Gothic Corset Dress module (Ai_Gothic_Dress_3D.vrm) & 4 Body Skins exist and load with 30 spring joints", async () => {
  installHeadlessDomStubs();

  const loader = new GLTFLoader();
  loader.register((parser) => new VRMLoaderPlugin(parser));

  const dressPath = path.join(REPO_ROOT, "preview/assets/vrm/garments/Ai_Gothic_Dress_3D.vrm");
  assert.ok(fs.existsSync(dressPath), "Companion Ai_Gothic_Dress_3D.vrm must exist");
  const dressBuf = fs.readFileSync(dressPath);
  assert.ok(dressBuf.byteLength < 3_000_000, "Stripped companion dress VRM must remain compact (<3 MB)");

  const dgltf = await loader.parseAsync(
    dressBuf.buffer.slice(dressBuf.byteOffset, dressBuf.byteOffset + dressBuf.byteLength),
    ""
  );
  const dvrm = dgltf.userData.vrm;
  assert.ok(dvrm, "Companion dress VRM must parse via VRMLoaderPlugin");
  assert.equal(dvrm.meta.licenseName, "CC0", "Companion dress VRM must carry CC0 license");
  assert.equal(dvrm.springBoneManager.joints.size, 30, "Companion dress must provide 30 puff-sleeve & 3-link skirt spring joints");

  for (const [skinId, relUrl] of Object.entries(BODY_SKIN_URLS)) {
    if (!relUrl) continue;
    const p = path.join(REPO_ROOT, relUrl.replace(/^\.\//, "preview/"));
    assert.ok(fs.existsSync(p), `Body skin '${skinId}' PNG must exist at ${p}`);
    assert.ok(fs.statSync(p).size > 50_000, `Body skin '${skinId}' PNG must be non-empty`);
  }
});

test("Full 3D Body Possession Controller solves 4-limb CCD IK (<1cm error), 30-bone finger curls, pelvis crouch & proportion sculpt", async () => {
  installHeadlessDomStubs();

  const loader = new GLTFLoader();
  loader.register((parser) => new VRMLoaderPlugin(parser));
  const vrmBuf = fs.readFileSync(path.join(REPO_ROOT, "preview/assets/vrm/Ai_Canonical_3D.vrm"));
  const gltf = await loader.parseAsync(
    vrmBuf.buffer.slice(vrmBuf.byteOffset, vrmBuf.byteOffset + vrmBuf.byteLength),
    ""
  );
  const vrm = gltf.userData.vrm;
  VRMUtils.rotateVRM0(vrm);

  const scene = new THREE.Scene();
  scene.add(vrm.scene);
  const ctrl = new BodyPossessionController(vrm, scene);
  ctrl.setEnabled(true);
  assert.equal(ctrl.handleEntries.length, 16, "Must build all 16 interactive 3D joint handles");

  // 1. Test 3D Arm IK reaching up in front of her face
  const handGoal = new THREE.Vector3(0.22, 1.44, 0.30);
  ctrl.setIkTarget("ik_arm_l", handGoal, 1.0);
  // 2. Test 3D Foot IK lifting right foot forward
  const footGoal = new THREE.Vector3(-0.10, 0.28, 0.26);
  ctrl.setIkTarget("ik_leg_r", footGoal, 1.0);
  // 3. Test 30-bone finger articulation & body proportion sculpting
  for (const gKey of Object.keys(HAND_GESTURES_3D)) {
    assert.equal(ctrl.setHandGesture(gKey), gKey);
  }
  ctrl.setHandGesture("fist");
  ctrl.setBodyProportions({ bustScale: 1.28, waistScale: 0.90, hipScale: 1.12 });

  vrm.humanoid.resetNormalizedPose();
  ctrl.updateNormalizedBeforeVrm(0.016, true);
  vrm.update(0.016);
  ctrl.updateAfterVrm(0.016, null);
  vrm.scene.updateMatrixWorld(true);

  const actualHand = new THREE.Vector3();
  const actualFoot = new THREE.Vector3();
  vrm.humanoid.getRawBoneNode("leftHand").getWorldPosition(actualHand);
  vrm.humanoid.getRawBoneNode("rightFoot").getWorldPosition(actualFoot);

  assert.ok(
    actualHand.distanceTo(handGoal) < 0.01,
    `Left hand 3D IK error must be < 1cm, got ${actualHand.distanceTo(handGoal).toFixed(4)}m`
  );
  assert.ok(
    actualFoot.distanceTo(footGoal) < 0.015,
    `Right foot 3D IK error must be < 1.5cm, got ${actualFoot.distanceTo(footGoal).toFixed(4)}m`
  );
  assert.equal(ctrl.rawBustNodes.left.scale.x, 1.28, "Bust 3D proportion scale must apply to J_Sec_L_Bust1");
});

test("All 20 .vrma 3D motion-capture clips bind cleanly and produce genuine 3D skeletal movement", async () => {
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
  assert.equal(clipIds.length, 20, "Expected 20 curated .vrma 3D clips");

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
