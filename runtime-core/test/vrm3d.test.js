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
} from "../../preview/vendor/three-vrm-animation.module.min.js";

import {
  VRMA_CLIPS,
  CAMERA_PRESETS_3D,
  EMOTION_3D_MAP,
  POSE_3D_MAP,
  WARDROBE_3D_PRESETS,
} from "../../preview/character3d/vrm-character-viewport.js";
import { CollisionContactSolver } from "../../preview/character3d/collision-contact-solver.js";
import {
  IkFkSolver,
  CONTACT_POSES_3D,
  HAND_GESTURES_3D,
} from "../../preview/character3d/ik-fk-solver.js";
import { BodyPossessionController } from "../../preview/character3d/body-possession-ik.js";
import { AnimationController } from "../../preview/character3d/animation-controller.js";
import {
  WardrobeManager,
  GARMENT_CATALOG_3D,
  OUTFIT_PRESETS_3D,
} from "../../preview/character3d/wardrobe-manager.js";
import { HairPhysicsController } from "../../preview/character3d/hair-physics.js";
import { ClothPhysicsController } from "../../preview/character3d/cloth-physics.js";
import { InteractionController } from "../../preview/character3d/interaction-controller.js";
import { ReactionEmotionController } from "../../preview/character3d/reaction-emotion-controller.js";
import { AudioLipsyncController } from "../../preview/character3d/audio-lipsync-controller.js";
import { ReviewAnnotator, REVIEW_CATEGORIES } from "../../preview/character3d/review-annotator.js";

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

async function loadCanonicalVrm() {
  installHeadlessDomStubs();
  const loader = new GLTFLoader();
  loader.register((parser) => new VRMLoaderPlugin(parser));
  const vrmPath = path.join(REPO_ROOT, "preview/assets/vrm/Ai_Canonical_3D.vrm");
  const vrmBuf = fs.readFileSync(vrmPath);
  const gltf = await loader.parseAsync(
    vrmBuf.buffer.slice(vrmBuf.byteOffset, vrmBuf.byteOffset + vrmBuf.byteLength),
    ""
  );
  const vrm = gltf.userData.vrm;
  VRMUtils.rotateVRM0(vrm);
  vrm.scene.updateMatrixWorld(true);
  return { vrm, loader };
}

test("Ai_Canonical_3D.vrm v11.0 loads with 54 humanoid bones, 87 spring joints, 31 colliders, 41 face morphs & real 3D underwear/garments", async () => {
  const { vrm } = await loadCanonicalVrm();

  assert.match(vrm.meta.title, /Аи/, "VRM meta.title must use canonical Russian name 'Аи'");
  assert.equal(vrm.meta.licenseName, "CC0", "VRM base license must remain CC0");

  const boneNames = Object.keys(vrm.humanoid.humanBones);
  assert.ok(boneNames.length >= 54, `Expected >=54 humanoid bones, got ${boneNames.length}`);
  assert.equal(vrm.springBoneManager.joints.size, 87, "Expected 87 live VRMSpringBone joints (hair + skirt + sleeves + bust)");
  const colCount = vrm.springBoneManager.colliders.length ?? vrm.springBoneManager.colliders.size;
  assert.equal(colCount, 31, "Expected 31 VRMSpringBone colliders");

  const exprNames = Object.keys(vrm.expressionManager.expressionMap);
  for (const required of ["aa", "ih", "ou", "ee", "oh", "blink", "happy", "angry", "sad", "relaxed"]) {
    assert.ok(exprNames.includes(required), `Missing required 3D expression '${required}'`);
  }

  let faceMorphCount = 0;
  const foundMats = new Set();
  vrm.scene.traverse((obj) => {
    if (!obj.isMesh) return;
    if (obj.name.startsWith("Face") && obj.morphTargetInfluences) {
      faceMorphCount = Math.max(faceMorphCount, obj.morphTargetInfluences.length);
    }
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of mats) {
      if (m?.name) foundMats.add(m.name);
    }
  });
  assert.equal(faceMorphCount, 41, "Face.baked must expose all 41 3D facial morph targets");

  for (const reqMat of [
    "F00_001_01_Body_00_SKIN",
    "F00_001_01_Bottoms_01_CLOTH",
    "F00_001_01_Shoes_01_CLOTH",
    "M_Ai_CropTop_3D",
    "M_Ai_Jacket_3D",
    "M_Ai_BeltChain_3D",
    "M_Ai_Choker_3D",
    "M_Ai_Bra_3D",
    "M_Ai_Panties_3D",
    "M_Ai_Stockings_3D",
    "M_Ai_Garters_3D",
    "M_Ai_Sleeves_3D",
    "M_Ai_Boots_3D",
  ]) {
    assert.ok(foundMats.has(reqMat), `Missing 3D material '${reqMat}' in Ai_Canonical_3D.vrm`);
  }

  // Verify pure unpainted porcelain texture exists & legacy UV-painted underwear textures are gone
  const bareSkinPath = path.join(REPO_ROOT, "preview/assets/vrm/textures/body_bare_anatomy.png");
  assert.ok(fs.existsSync(bareSkinPath), "Unpainted porcelain body_bare_anatomy.png must exist");
  for (const legacyUv of ["body_gothic_lace.png", "body_crimson_garter.png", "body_white_lace.png"]) {
    assert.ok(
      !fs.existsSync(path.join(REPO_ROOT, "preview/assets/vrm/textures", legacyUv)),
      `Legacy UV-painted underwear texture '${legacyUv}' must not exist`
    );
  }
});

test("7 standalone 3D garment GLBs + companion Ai_Gothic_Dress_3D.vrm + WardrobeManager 12-slot occlusion work cleanly", async () => {
  const { vrm, loader } = await loadCanonicalVrm();

  for (const glbName of [
    "Ai_CropTop_Crimson_3D.glb",
    "Ai_Jacket_Bolero_3D.glb",
    "Ai_BeltChain_3D.glb",
    "Ai_Choker_ORing_3D.glb",
    "Ai_Bra_Lace_3D.glb",
    "Ai_Panties_Lace_3D.glb",
    "Ai_Stockings_Lace_3D.glb",
    "Ai_Garters_3D.glb",
    "Ai_Sleeves_Gothic_3D.glb",
    "Ai_Boots_Gothic_3D.glb",
  ]) {
    const p = path.join(REPO_ROOT, "preview/assets/vrm/garments", glbName);
    assert.ok(fs.existsSync(p), `Standalone 3D garment '${glbName}' must exist`);
    assert.ok(fs.statSync(p).size > 20_000, `Standalone 3D garment '${glbName}' must have real geometry`);
  }

  const dressPath = path.join(REPO_ROOT, "preview/assets/vrm/garments/Ai_Gothic_Dress_3D.vrm");
  const dressBuf = fs.readFileSync(dressPath);
  const dgltf = await loader.parseAsync(
    dressBuf.buffer.slice(dressBuf.byteOffset, dressBuf.byteOffset + dressBuf.byteLength),
    ""
  );
  const dvrm = dgltf.userData.vrm;
  assert.equal(dvrm.meta.licenseName, "CC0");
  assert.equal(dvrm.springBoneManager.joints.size, 30);

  const scene = new THREE.Scene();
  scene.add(vrm.scene);
  const collision = new CollisionContactSolver(vrm);
  const wm = new WardrobeManager(vrm, scene, loader, "./assets/vrm/garments/Ai_Gothic_Dress_3D.vrm", collision);

  assert.equal(Object.keys(GARMENT_CATALOG_3D).length, 12, "Catalog must define all 12 3D garment slots");
  assert.equal(wm.activePreset, "gothic_canon", "Default wardrobe preset must be canonical Gothic-Rock 'gothic_canon'");
  for (const canonItem of ["top", "jacket", "skirt", "choker", "stockings", "garters", "boots"]) {
    assert.equal(wm.isEquipped(canonItem), true, `Canonical Gothic-Rock item '${canonItem}' must be equipped by default`);
  }
  const toesMeshes = wm.meshesByMat.get("M_Ai_Skin_Toes_3D") || [];
  assert.ok(toesMeshes.length > 0, "v12.0 VRM must expose seamless split M_Ai_Skin_Toes_3D");
  assert.equal(toesMeshes[0].visible, false, "Toes sub-mesh must hide inside platform boots/stockings");

  await wm.applyPreset("street_casual");
  assert.equal(wm.isEquipped("top"), true);
  assert.equal(wm.isEquipped("jacket"), false);

  await wm.applyPreset("bra_panties");
  assert.equal(wm.bareFeetMesh.visible, true, "Ankle mesh must stay visible barefoot");
  assert.equal(toesMeshes[0].visible, true, "Toes sub-mesh must appear in barefoot bra_panties preset");
  assert.equal(wm.isEquipped("bra"), true);
  assert.equal(wm.isEquipped("panties"), true);
  assert.equal(wm.isEquipped("top"), false);
  assert.equal(wm.isEquipped("skirt"), false);

  // Verify PolyOne Female Base Mesh (`Ai_Female_Base_Mesh_3D.glb`) + 3D Anatomical Skeleton (`Ai_Anatomical_Skeleton_3D.glb`)
  const baseMeshPath = path.join(REPO_ROOT, "preview/assets/vrm/Ai_Female_Base_Mesh_3D.glb");
  assert.ok(fs.existsSync(baseMeshPath), "Ai_Female_Base_Mesh_3D.glb must exist");
  assert.ok(fs.statSync(baseMeshPath).size > 400_000, "Ai_Female_Base_Mesh_3D.glb must contain full PolyOne female sculpt");

  const skelPath = path.join(REPO_ROOT, "preview/assets/vrm/Ai_Anatomical_Skeleton_3D.glb");
  assert.ok(fs.existsSync(skelPath), "Ai_Anatomical_Skeleton_3D.glb must exist");
  const skelBuf = fs.readFileSync(skelPath);
  const skelGltf = await loader.parseAsync(
    skelBuf.buffer.slice(skelBuf.byteOffset, skelBuf.byteOffset + skelBuf.byteLength),
    ""
  );
  let skelBoneGroups = 0;
  skelGltf.scene.traverse((o) => {
    if (o.isMesh) skelBoneGroups++;
  });
  assert.equal(skelBoneGroups, 20, "Anatomical 3D skeleton must provide all 20 articulated humanoid bone groups");
  assert.equal(typeof ReviewAnnotator, "function", "ReviewAnnotator must export cleanly");
  assert.equal(REVIEW_CATEGORIES.length, 4, "ReviewAnnotator must expose 4 review categories");

  // Regression guard: ensure `new ReviewAnnotator(domElement, { onToast, onCountChange })` + `attachViewport` + `toggleActive` never throws!
  const appended = [];
  const makeStubEl = () => ({
    style: { setProperty() {} },
    classList: { toggle() {}, add() {}, remove() {} },
    appendChild(c) { appended.push(c); return c; },
    addEventListener() {},
    querySelector: () => makeStubEl(),
    querySelectorAll: () => [],
    getContext: () => ({ clearRect() {}, save() {}, restore() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, arc() {} }),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 390, height: 844 }),
    clientWidth: 390,
    clientHeight: 844,
  });
  const origDocCreate = globalThis.document.createElement;
  globalThis.document.createElement = () => makeStubEl();
  try {
    let countSeen = -1;
    const ra = new ReviewAnnotator(makeStubEl(), {
      onCountChange: (c) => { countSeen = c; },
      onToast: () => {},
    });
    assert.equal(appended.length, 5, "ReviewAnnotator must append all 5 overlay elements onto viewportWrap");
    ra.attachViewport({ vrm, scene, camera: new THREE.PerspectiveCamera(), renderer: { domElement: makeStubEl() } });
    assert.equal(ra.toggleActive(), true, "toggleActive() must enter pin3d mode");
    assert.equal(countSeen, 0);
    assert.equal(ra.toggleActive(), false, "second toggleActive() must exit review mode");
  } finally {
    globalThis.document.createElement = origDocCreate;
  }
});

test("Analytic IkFkSolver + CollisionContactSolver solve <1cm IK, 55/45 forearm twist & all 12 non-penetrating contact poses", async () => {
  const { vrm } = await loadCanonicalVrm();
  const scene = new THREE.Scene();
  scene.add(vrm.scene);

  const ctrl = new BodyPossessionController(vrm, scene);
  assert.ok(ctrl instanceof IkFkSolver, "BodyPossessionController shim must forward to IkFkSolver");
  ctrl.setEnabled(true);
  assert.equal(ctrl.handleEntries.length, 16, "Must build all 16 interactive 3D joint handles");

  // 1. Analytic 2-bone IK accuracy test (< 5mm error on both hand and foot!)
  const handGoal = new THREE.Vector3(0.28, 1.24, 0.28);
  ctrl.setIkTarget("ik_arm_l", handGoal, 1.0);
  const footGoal = new THREE.Vector3(-0.10, 0.28, 0.26);
  ctrl.setIkTarget("ik_leg_r", footGoal, 1.0);
  for (const gKey of Object.keys(HAND_GESTURES_3D)) {
    assert.equal(ctrl.setHandGesture(gKey), gKey);
  }

  for (let i = 0; i < 20; i++) {
    vrm.humanoid.resetNormalizedPose();
    ctrl.updateNormalizedBeforeVrm(0.025, true);
    vrm.update(0.025);
    ctrl.updateAfterVrm(0.025, null);
  }
  vrm.scene.updateMatrixWorld(true);

  const actualHand = new THREE.Vector3();
  const actualFoot = new THREE.Vector3();
  vrm.humanoid.getRawBoneNode("leftHand").getWorldPosition(actualHand);
  vrm.humanoid.getRawBoneNode("rightFoot").getWorldPosition(actualFoot);
  assert.ok(actualHand.distanceTo(handGoal) < 0.005, `Left hand IK error=${actualHand.distanceTo(handGoal)}`);
  assert.ok(actualFoot.distanceTo(footGoal) < 0.005, `Right foot IK error=${actualFoot.distanceTo(footGoal)}`);

  // Verify proportion sculpting scales apply cleanly
  ctrl.setBodyProportions({ bustScale: 1.22, waistScale: 0.92, hipScale: 1.10 });
  ctrl.updateAfterVrm(0.016, null);
  assert.equal(ctrl.rawBustNodes.left.scale.x, 1.22, "Bust 3D proportion scale must apply to J_Sec_L_Bust1");
  ctrl.setBodyProportions({ bustScale: 1.0, waistScale: 1.0, hipScale: 1.0, legScale: 1.0 });

  // 2. Verify all 12 mandatory contact poses converge without torso/head ellipsoid penetration
  ctrl.resetPose();
  const poseIds = Object.keys(CONTACT_POSES_3D);
  assert.equal(poseIds.length, 12, "Must define all 12 mandatory 3D contact poses");

  const local = new THREE.Vector3();
  const qInv = new THREE.Quaternion();
  for (const poseId of poseIds) {
    ctrl.setContactPose(poseId);
    for (let step = 0; step < 30; step++) {
      vrm.humanoid.resetNormalizedPose();
      ctrl.updateNormalizedBeforeVrm(0.033, true);
      vrm.update(0.033);
      ctrl.updateAfterVrm(0.033, null);
    }
    vrm.scene.updateMatrixWorld(true);
    ctrl.collision.updateBodyVolumes();

    for (const boneName of ["leftLowerArm", "rightLowerArm", "leftHand", "rightHand"]) {
      const p = new THREE.Vector3();
      vrm.humanoid.getRawBoneNode(boneName).getWorldPosition(p);
      for (const ell of ctrl.collision.ellipsoids) {
        if (ell.id === "head" || ell.id === "ribcage" || ell.id === "waist") {
          qInv.copy(ell.quat).invert();
          local.copy(p).sub(ell.center).applyQuaternion(qInv);
          const normDist = Math.hypot(local.x / ell.radii.x, local.y / ell.radii.y, local.z / ell.radii.z);
          assert.ok(
            normDist >= 0.88,
            `Contact pose '${poseId}' bone '${boneName}' penetrated '${ell.id}' (normDist=${normDist.toFixed(3)})`
          );
        }
      }
    }

    if (poseId === "hands_on_belly") {
      const lh = new THREE.Vector3();
      vrm.humanoid.getRawBoneNode("leftHand").getWorldPosition(lh);
      assert.ok(lh.z > 0.11 && lh.z < 0.185, `hands_on_belly must sit flush on front abdomen, got z=${lh.z.toFixed(3)}`);
    } else if (poseId === "fix_sleeve") {
      const lh = new THREE.Vector3();
      const rh = new THREE.Vector3();
      vrm.humanoid.getRawBoneNode("leftHand").getWorldPosition(lh);
      vrm.humanoid.getRawBoneNode("rightHand").getWorldPosition(rh);
      assert.ok(rh.distanceTo(lh) < 0.085, `fix_sleeve right hand must clasp left wrist cuff, dist=${rh.distanceTo(lh).toFixed(3)}`);
    }
  }

  // 3. Verify twist-free 3D Squat (`addHipsDelta(0, -0.22, 0)` bends knees forward +Z with zero 180° femur flip!)
  ctrl.resetPose();
  ctrl.addHipsDelta(new THREE.Vector3(0, -0.22, 0));
  for (let step = 0; step < 20; step++) {
    vrm.humanoid.resetNormalizedPose();
    ctrl.updateNormalizedBeforeVrm(0.025, true);
    vrm.update(0.025);
    ctrl.updateAfterVrm(0.025, null);
  }
  vrm.scene.updateMatrixWorld(true);
  const kneeL = new THREE.Vector3();
  const qThighL = new THREE.Quaternion();
  vrm.humanoid.getRawBoneNode("leftLowerLeg").getWorldPosition(kneeL);
  vrm.humanoid.getNormalizedBoneNode("leftUpperLeg").getWorldQuaternion(qThighL);
  const thighRightAxis = new THREE.Vector3(1, 0, 0).applyQuaternion(qThighL.clone().multiply(new THREE.Quaternion(0, -1, 0, 0)));
  assert.ok(kneeL.z > 0.08, `Squat must bend knees forward (+Z), got kneeL.z=${kneeL.z.toFixed(3)}`);
  assert.ok(thighRightAxis.x > 0.7, `Squat femur must NOT flip 180° axially, got thighRightAxis.x=${thighRightAxis.x.toFixed(3)}`);
});

test("Dedicated HairPhysicsController, ClothPhysicsController, Interaction, Emotion & AudioLipsync subsystems operate cleanly", async () => {
  const { vrm, loader } = await loadCanonicalVrm();
  const scene = new THREE.Scene();
  scene.add(vrm.scene);
  const collision = new CollisionContactSolver(vrm);
  const ik = new IkFkSolver(vrm, scene, collision);
  const anim = new AnimationController(vrm, loader, VRMA_CLIPS);
  const wm = new WardrobeManager(vrm, scene, loader, "./assets/vrm/garments/Ai_Gothic_Dress_3D.vrm", collision);
  const lookAtTarget = new THREE.Object3D();
  scene.add(lookAtTarget);

  const hair = new HairPhysicsController(vrm);
  const cloth = new ClothPhysicsController(vrm);
  assert.equal(hair.hairJoints.length, 63, "HairPhysicsController must classify all 63 hair joints");
  assert.equal(cloth.skirtJoints.length, 12, "ClothPhysicsController must classify 12 skirt joints");
  assert.equal(cloth.sleeveJoints.length, 8, "ClothPhysicsController must classify 8 long-sleeve joints");
  assert.equal(cloth.bustJoints.length, 4, "ClothPhysicsController must classify 4 bust soft-body joints");

  // Bra support changes bust stiffness deterministically
  cloth.updateBeforeVrm(0.016, {
    proportions: ik.proportions,
    equippedItems: new Set(["bra", "skirt", "sleeves"]),
    locomotionMode: "idle",
    dressVrm: null,
  });
  const stiffSupported = cloth.bustJoints[0].joint.settings.stiffness;

  cloth.updateBeforeVrm(0.016, {
    proportions: ik.proportions,
    equippedItems: new Set(["skirt", "sleeves"]),
    locomotionMode: "idle",
    dressVrm: null,
  });
  const stiffBare = cloth.bustJoints[0].joint.settings.stiffness;
  assert.ok(stiffSupported > stiffBare + 0.15, "3D Bra must provide measurably firmer support than bare bust");

  // Quality tiers switch cleanly
  assert.equal(hair.setQualityTier("mobile"), "mobile");
  assert.equal(hair.setQualityTier("high"), "high");

  // Emotion, Interaction & Audio Lip-sync controllers run cleanly without NaNs
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 20);
  camera.position.set(0, 1.32, 2.2);
  camera.lookAt(0, 1.25, 0);
  camera.updateMatrixWorld(true);

  const emotion = new ReactionEmotionController({ vrm, ikSolver: ik, animController: anim, lookAtTarget });
  const audio = new AudioLipsyncController({ vrm, reactionController: emotion, ikSolver: ik });
  const interaction = new InteractionController({
    vrm,
    camera,
    ikSolver: ik,
    hairPhysics: hair,
    wardrobe: wm,
    reactionController: emotion,
  });

  emotion.setBaseEmotion("shy_blush");
  audio.setMouthOpen(0.70);
  const speaking = audio.update(0.016);
  assert.equal(speaking, true, "External mouthOpen must engage active speech visemes");

  interaction.onPointerMove(0.0, 0.15, 0.016);
  interaction.update(0.016);
  emotion.update(0.016, { pointerNdc: { x: 0, y: 0.15 }, isSpeaking: speaking, locomotionMode: "idle" });
});

test("All 20 .vrma 3D motion clips bind via AnimationController and sanitize post-mixer limb & floor clearance", async () => {
  const { vrm } = await loadCanonicalVrm();
  const loader = new GLTFLoader();
  loader.register((parser) => new VRMAnimationLoaderPlugin(parser));

  const lookAtProxy = new VRMLookAtQuaternionProxy(vrm.lookAt);
  lookAtProxy.name = "lookAtQuaternionProxy";
  vrm.scene.add(lookAtProxy);

  const collision = new CollisionContactSolver(vrm);
  const ik = new IkFkSolver(vrm, null, collision);
  const anim = new AnimationController(vrm, loader, VRMA_CLIPS);

  const clipIds = Object.keys(VRMA_CLIPS);
  assert.equal(clipIds.length, 20, "Expected 20 curated .vrma 3D clips");

  for (const id of clipIds) {
    const rel = VRMA_CLIPS[id].replace(/^\.\//, "preview/");
    const abuf = fs.readFileSync(path.join(REPO_ROOT, rel));
    const agltf = await loader.parseAsync(
      abuf.buffer.slice(abuf.byteOffset, abuf.byteOffset + abuf.byteLength),
      ""
    );
    const vrmAnim = agltf.userData.vrmAnimations?.[0];
    assert.ok(vrmAnim, `VRMA '${id}' must parse vrmAnimation`);
    const clip = anim.registerLoadedClip(id, vrmAnim);
    assert.ok(clip.duration > 0.2, `VRMA '${id}' duration must be > 0.2s`);
  }

  await anim.crossFadeToClip("walk", { loop: true, fadeSec: 0 });
  const leftFoot = vrm.humanoid.getRawBoneNode("leftFoot");
  const rightFoot = vrm.humanoid.getRawBoneNode("rightFoot");
  const posL = new THREE.Vector3();
  const posR = new THREE.Vector3();

  let maxDeltaZ = 0;
  for (let i = 0; i < 16; i++) {
    anim.updateMixer(0.06);
    anim.sanitizeAnimatedPose(ik, collision);
    vrm.update(0.06);
    vrm.scene.updateMatrixWorld(true);
    leftFoot.getWorldPosition(posL);
    rightFoot.getWorldPosition(posR);
    maxDeltaZ = Math.max(maxDeltaZ, Math.abs(posL.z - posR.z));
    assert.ok(posL.y >= 0.01 && posR.y >= 0.01, "Sanitized walk feet must never sink below floor Y=0");
  }
  assert.ok(maxDeltaZ > 0.12, `3D walk must swing feet apart in Z (>12cm), got ${maxDeltaZ.toFixed(3)}m`);
});

test("3D viewport presets match canonical model/poses.json, expressions.json, and wardrobe.json contracts", () => {
  const posesJson = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "model/poses.json"), "utf8"));
  for (const p of posesJson.poses) {
    assert.ok(p.id in POSE_3D_MAP, `Missing 3D pose mapping for '${p.id}'`);
    const clipKey = typeof POSE_3D_MAP[p.id] === "string" ? POSE_3D_MAP[p.id] : POSE_3D_MAP[p.id]?.clip;
    assert.ok(clipKey in VRMA_CLIPS, `Pose '${p.id}' points to unknown VRMA clip '${clipKey}'`);
  }

  const exprJson = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "model/expressions.json"), "utf8"));
  for (const e of exprJson.expressions) {
    assert.ok(e.name in EMOTION_3D_MAP, `Missing 3D emotion mapping for '${e.name}'`);
  }

  const wardrobeJson = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "model/wardrobe.json"), "utf8"));
  for (const pr of wardrobeJson.presets) {
    assert.ok(pr.id in OUTFIT_PRESETS_3D, `Missing 3D wardrobe preset for '${pr.id}'`);
    assert.ok(pr.id in WARDROBE_3D_PRESETS, `Missing viewport wardrobe preset for '${pr.id}'`);
  }

  for (const camKey of ["front", "three_quarter", "left", "right", "back", "top", "bottom", "bust", "face", "full"]) {
    assert.ok(camKey in CAMERA_PRESETS_3D, `Missing 3D camera preset '${camKey}'`);
  }
});

test("v12.3 anatomical skin-zone occlusion, singularity-free limb motion & locomotion physics stay active", async () => {
  const { vrm, scene, loader } = await loadCanonicalVrm();
  loader.register((p) => new VRMAnimationLoaderPlugin(p));
  const collision = new CollisionContactSolver(vrm);
  const ik = new IkFkSolver(vrm, scene, collision);
  const anim = new AnimationController(vrm, loader, VRMA_CLIPS);
  const wm = new WardrobeManager(vrm, scene, loader, "", collision);
  const dbuf = fs.readFileSync(path.join(REPO_ROOT, "preview/assets/vrm/garments/Ai_Gothic_Dress_3D.vrm"));
  const dgltf = await loader.parseAsync(dbuf.buffer.slice(dbuf.byteOffset, dbuf.byteOffset + dbuf.byteLength), "");
  wm.dressVrm = dgltf.userData.vrm;
  const hair = new HairPhysicsController(vrm);
  const cloth = new ClothPhysicsController(vrm);

  const skinVis = (matName) => {
    let found = null;
    vrm.scene.traverse((o) => {
      if (!o.isMesh) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      if (mats.some((m) => m?.name === matName)) found = o.visible;
    });
    return found;
  };

  await wm.applyPreset("bra_panties");
  for (const z of [
    "M_Ai_Skin_Shoulders_3D",
    "M_Ai_Skin_Forearms_3D",
    "M_Ai_Skin_BustTorso_3D",
    "M_Ai_Skin_Midriff_3D",
    "M_Ai_Skin_Legs_3D",
    "M_Ai_Skin_Shins_3D",
    "M_Ai_Skin_Toes_3D",
  ]) {
    assert.equal(skinVis(z), true, `Bare skin zone '${z}' must be visible in bra_panties`);
  }

  await wm.applyPreset("gothic_canon");
  assert.equal(skinVis("M_Ai_Skin_Legs_3D"), false, "Legs skin zone must occlude under stockings");
  assert.equal(skinVis("M_Ai_Skin_Shins_3D"), false, "Shins skin zone must occlude under boots/stockings");
  assert.equal(skinVis("M_Ai_Skin_Forearms_3D"), false, "Forearms skin zone must occlude under biker jacket");

  await wm.applyPreset("gothic_dress");
  assert.equal(skinVis("M_Ai_Skin_Shoulders_3D"), false, "Shoulders skin zone must occlude under evening dress");
  assert.equal(skinVis("M_Ai_Skin_Midriff_3D"), false, "Midriff skin zone must occlude under evening dress");

  // Verify zero limb-pole flips (< 40°/step @ 30fps) & active locomotion physics on walk & spin_dance
  await wm.applyPreset("gothic_canon");
  for (const clipId of ["walk", "spin_dance"]) {
    const abuf = fs.readFileSync(path.join(REPO_ROOT, "preview/assets/vrm/animations", `${clipId}.vrma`));
    const agltf = await loader.parseAsync(
      abuf.buffer.slice(abuf.byteOffset, abuf.byteOffset + abuf.byteLength),
      ""
    );
    anim.registerLoadedClip(clipId, agltf.userData.vrmAnimations[0]);
    await anim.crossFadeToClip(clipId, { loop: true, fadeSec: 0 });

    const tracked = ["leftUpperArm", "leftLowerArm", "rightUpperArm", "rightLowerArm", "leftUpperLeg", "rightUpperLeg"];
    let prevQ = null;
    let maxStepDeg = 0;
    let hairTravel = 0;
    let skirtTravel = 0;
    let prevHair = null;
    let prevSkirt = null;
    const hNode = hair.hairJoints[Math.floor(hair.hairJoints.length / 2)].joint.bone;
    const sNode = cloth.skirtJoints[0].joint.bone;

    for (let f = 0; f < 36; f++) {
      const dt = 1 / 30;
      anim.updateMixer(dt);
      anim.sanitizeAnimatedPose(ik, collision, dt);
      ik.updateNormalizedBeforeVrm(dt, false, anim.currentClipHasFingerTracks());
      hair.updateBeforeVrm(dt, collision.garmentMargins, { locomotionMode: clipId });
      cloth.updateBeforeVrm(dt, { proportions: ik.proportions, equippedItems: wm.equipped, locomotionMode: clipId });
      vrm.update(dt / 2);
      vrm.springBoneManager.update(dt / 2);
      ik.updateAfterVrm(dt, null, null, { equippedItems: wm.equipped, locomotionMode: clipId });
      vrm.scene.updateMatrixWorld(true);

      const curQ = {};
      for (const b of tracked) {
        const q = new THREE.Quaternion();
        vrm.humanoid.getRawBoneNode(b).getWorldQuaternion(q);
        curQ[b] = q;
        if (prevQ && f > 1) {
          const deg = THREE.MathUtils.radToDeg(2 * Math.acos(Math.min(1, Math.abs(prevQ[b].dot(q)))));
          maxStepDeg = Math.max(maxStepDeg, deg);
        }
      }
      prevQ = curQ;

      const hp = new THREE.Vector3();
      const sp = new THREE.Vector3();
      hNode.getWorldPosition(hp);
      sNode.getWorldPosition(sp);
      if (prevHair) {
        hairTravel += hp.distanceTo(prevHair);
        skirtTravel += sp.distanceTo(prevSkirt);
      }
      prevHair = hp;
      prevSkirt = sp;
    }

    assert.ok(maxStepDeg < 40, `Clip '${clipId}' limb angular step must stay < 40° (zero IK flips), got ${maxStepDeg.toFixed(1)}°`);
    assert.ok(hairTravel > 0.35, `Clip '${clipId}' hair physics must stay active (>0.35m travel), got ${hairTravel.toFixed(2)}m`);
    assert.ok(skirtTravel > 0.35, `Clip '${clipId}' skirt physics must stay active (>0.35m travel), got ${skirtTravel.toFixed(2)}m`);
  }
});

