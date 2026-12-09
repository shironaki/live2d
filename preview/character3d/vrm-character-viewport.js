/**
 * VrmCharacterViewport v11.0 — Modular 9-Subsystem Living 3D WebGL VRM Engine for Аи (`Ai`).
 *
 * Deterministic Single-Frame Execution Order:
 *   1. `AnimationController.updateMixer(dt)`         — Reset normalized pose -> step `.vrma` clip
 *   2. `ReactionEmotionController.update(dt, ...)`   — Multi-channel emotions, blinks, saccades, idle habits
 *   3. `AudioLipsyncController.update(dt)`           — 3-band spectral visemes & conversational turn states
 *   4. `AnimationController.sanitizeAnimatedPose()`  — Post-mixer body/head/hand/knee/floor non-penetration
 *   5. `IkFkSolver.updateNormalizedBeforeVrm(dt)`    — Analytic hinge+pole+twist IK, 12 contact poses, 30 fingers
 *   6. `HairPhysicsController` & `ClothPhysicsController` — Dynamic colliders & distinct material physics
 *   7. `vrm.update(safeDt)`                          — Humanoid normalization, LookAt, Expressions, 87 SpringBones
 *   8. `_applyDirect41FaceMorphs(dt)` + `IkFkSolver.updateAfterVrm(dt)` — 41 micro-morphs, proportions, bust springs
 *   9. `WardrobeManager.updateCompanionGarments()`   — Companion 3D Evening Dress skeleton & spring sync
 *  10. `renderer.render(scene, camera)`
 */

import * as THREE from "../vendor/three.module.min.js";
import { OrbitControls } from "../vendor/OrbitControls.js";
import { GLTFLoader } from "../vendor/GLTFLoader.js";
import { VRMLoaderPlugin, VRMUtils } from "../vendor/three-vrm.module.min.js";
import {
  VRMAnimationLoaderPlugin,
  VRMLookAtQuaternionProxy,
} from "../vendor/three-vrm-animation.module.min.js";

import { CollisionContactSolver } from "./collision-contact-solver.js?v=13.7";
import { IkFkSolver, CONTACT_POSES_3D, HAND_GESTURES_3D } from "./ik-fk-solver.js?v=13.7";
import { AnimationController } from "./animation-controller.js?v=13.7";
import { WardrobeManager, GARMENT_CATALOG_3D, OUTFIT_PRESETS_3D } from "./wardrobe-manager.js?v=13.7";
import { HairPhysicsController } from "./hair-physics.js?v=13.7";
import { ClothPhysicsController } from "./cloth-physics.js?v=13.7";
import { InteractionController } from "./interaction-controller.js?v=13.7";
import { ReactionEmotionController } from "./reaction-emotion-controller.js?v=13.7";
import { AudioLipsyncController } from "./audio-lipsync-controller.js?v=13.7";

const DEFAULT_VRM_URL = "./assets/vrm/Ai_Canonical_3D.vrm?v=13.7";
const GOTHIC_DRESS_MODULE_URL = "./assets/vrm/garments/Ai_Gothic_Dress_3D.vrm?v=13.7";
const ANATOMICAL_SKELETON_URL = "./assets/vrm/Ai_Anatomical_Skeleton_3D.glb";
const FEMALE_BASE_MESH_URL = "./assets/vrm/Ai_Female_Base_Mesh_3D.glb";
const Q_TPOSE_WORLD_INV = new THREE.Quaternion(0, -1, 0, 0);

/** The previous panty pose-ease morph was disabled after the runtime-equivalent
 * outer-surface audit showed more close contacts with it active. Re-enable only after
 * the corrective target passes the same posed clearance suite used for the garments. */
const PANTY_POSE_EASE_BY_LOCOMOTION = {
  idle: 0.0,
  look_around: 0.0,
  walk: 0.0,
  catwalk_turn: 0.0,
  run: 0.0,
  jump: 0.0,
  sit: 0.0,
  spin_dance: 0.0,
  clapping: 0.0,
  stretch: 0.0,
  greeting: 0.0,
  farewell: 0.0,
  angry: 0.0,
  sad: 0.0,
  shy: 0.0,
  surprised: 0.0,
  thinking: 0.0,
  talking: 0.0,
  sleepy: 0.0,
  v_sign: 0.0,
};

export { CONTACT_POSES_3D, HAND_GESTURES_3D, GARMENT_CATALOG_3D, OUTFIT_PRESETS_3D };

export const VRMA_CLIPS = {
  idle: "./assets/vrm/animations/idle.vrma",
  look_around: "./assets/vrm/animations/look_around.vrma",
  walk: "./assets/vrm/animations/walk.vrma",
  run: "./assets/vrm/animations/run.vrma",
  greeting: "./assets/vrm/animations/greeting.vrma",
  farewell: "./assets/vrm/animations/farewell.vrma",
  spin_dance: "./assets/vrm/animations/spin_dance.vrma",
  catwalk_turn: "./assets/vrm/animations/catwalk_turn.vrma",
  sit: "./assets/vrm/animations/sit.vrma",
  jump: "./assets/vrm/animations/jump.vrma",
  stretch: "./assets/vrm/animations/stretch.vrma",
  v_sign: "./assets/vrm/animations/v_sign.vrma",
  shy: "./assets/vrm/animations/shy.vrma",
  thinking: "./assets/vrm/animations/thinking.vrma",
  clapping: "./assets/vrm/animations/clapping.vrma",
  angry: "./assets/vrm/animations/angry.vrma",
  sad: "./assets/vrm/animations/sad.vrma",
  surprised: "./assets/vrm/animations/surprised.vrma",
  sleepy: "./assets/vrm/animations/sleepy.vrma",
  talking: "./assets/vrm/animations/talking.vrma",
};

export const CAMERA_PRESETS_3D = {
  full: { pos: [0.0, 0.94, 3.05], target: [0.0, 0.86, 0.0], fov: 30 },
  front: { pos: [0.0, 0.94, 3.05], target: [0.0, 0.86, 0.0], fov: 30 },
  three_quarter: { pos: [1.55, 0.98, 2.55], target: [0.0, 0.88, 0.0], fov: 30 },
  q34: { pos: [1.55, 0.98, 2.55], target: [0.0, 0.88, 0.0], fov: 30 },
  right: { pos: [2.85, 0.94, 0.08], target: [0.0, 0.86, 0.0], fov: 30 },
  side_r: { pos: [2.85, 0.94, 0.08], target: [0.0, 0.86, 0.0], fov: 30 },
  left: { pos: [-2.85, 0.94, 0.08], target: [0.0, 0.86, 0.0], fov: 30 },
  side_l: { pos: [-2.85, 0.94, 0.08], target: [0.0, 0.86, 0.0], fov: 30 },
  back: { pos: [0.0, 0.98, -2.95], target: [0.0, 0.88, 0.0], fov: 30 },
  top: { pos: [0.0, 2.95, 1.25], target: [0.0, 0.92, 0.0], fov: 34 },
  bottom: { pos: [0.0, 0.28, 2.45], target: [0.0, 0.92, 0.0], fov: 32 },
  bust: { pos: [0.0, 1.25, 1.25], target: [0.0, 1.18, 0.0], fov: 28 },
  portrait: { pos: [0.0, 1.25, 1.25], target: [0.0, 1.18, 0.0], fov: 28 },
  face: { pos: [0.0, 1.40, 0.72], target: [0.0, 1.37, 0.0], fov: 25 },
};

export const EMOTION_3D_MAP = {
  neutral: { base: "neutral", micro: { MTH_Neutral: 0.12 }, clip: null },
  smile: { base: "relaxed", micro: { MTH_Up: 0.34, BRW_Fun: 0.35 }, clip: null },
  warm_smile: { base: "relaxed", micro: { MTH_Up: 0.38, BRW_Fun: 0.40 }, clip: null },
  happy: { base: "happy", micro: { EyeExtra_On: 0.55, HA_Fung1: 0.28 }, clip: "clapping" },
  laugh: { base: "happy", micro: { HA_Fung1: 0.50, EyeExtra_On: 0.75 }, clip: "clapping" },
  shy: { base: "shy", micro: { BRW_Sorrow: 0.62, MTH_Down: 0.28 }, clip: "shy" },
  shy_blush: { base: "shy", micro: { BRW_Sorrow: 0.68, MTH_Down: 0.32, EYE_Joy_L: 0.20, EYE_Joy_R: 0.20 }, clip: "shy" },
  curious: { base: "attentive", micro: { BRW_Surprised: 0.48, MTH_Up: 0.24, EyeExtra_On: 0.38 }, clip: "thinking" },
  wink: { base: "playful", micro: { MTH_Up: 0.52, HA_Fung1: 0.42, BRW_Fun: 0.55, EYE_Close_R: 0.95 }, clip: "v_sign" },
  surprised: { base: "surprised", micro: { EyeExtra_On: 0.65 }, clip: "surprised" },
  angry: { base: "angry", micro: { MTH_Down: 0.50, HA_Fung1: 0.40 }, clip: "angry" },
  annoyed: { base: "angry", micro: { BRW_Angry: 0.60, MTH_Down: 0.55 }, clip: "angry" },
  sad: { base: "sad", micro: { BRW_Sorrow: 0.80, MTH_Down: 0.42 }, clip: "sad" },
  sleepy: { base: "relaxed", micro: { BRW_Sorrow: 0.28, MTH_O: 0.20, EYE_Close: 0.55 }, clip: "sleepy" },
  proud: { base: "playful", micro: { MTH_Up: 0.62, BRW_Fun: 0.50, HA_Fung1: 0.34 }, clip: "catwalk_turn" },
};

export const POSE_3D_MAP = {
  natural_idle: { clip: "idle", contact: null },
  pose_idle: { clip: "idle", contact: null },
  hand_on_hip: { clip: "idle", contact: "hands_on_waist" },
  pose_hip: { clip: "idle", contact: "hands_on_waist" },
  shy_demure: { clip: "idle", contact: "hands_on_belly" },
  protective_cover: { clip: "idle", contact: "self_hug" },
  pose_demure: { clip: "idle", contact: "hands_on_belly" },
  friendly_wave: { clip: "greeting", contact: null },
  pose_wave: { clip: "greeting", contact: null },
  morning_stretch: { clip: "stretch", contact: null },
  pose_stretch: { clip: "stretch", contact: null },
  confident_open: { clip: "idle", contact: "arms_crossed_chest" },
  pose_confident: { clip: "idle", contact: "arms_crossed_chest" },
  pose_peace: { clip: "v_sign", contact: null },
  sit_graceful: { clip: "sit", contact: null },
  catwalk_model: { clip: "catwalk_turn", contact: null },
};

/** Preset ID aliases mapped cleanly onto True 3D `OUTFIT_PRESETS_3D` v12.0. */
export const WARDROBE_3D_PRESETS = {
  gothic_canon: { label: "Канон Аи — Готик-рок (косуха + кроп-топ + берцы)", targetPreset: "gothic_canon" },
  gothic_jacket: { label: "Косуха поверх кружевного белья", targetPreset: "gothic_jacket" },
  gothic_ballgown: { label: "Вечернее готическое платье (3D)", targetPreset: "gothic_dress" },
  street_casual: { label: "Кроп-топ и мини-юбка (без косухи)", targetPreset: "street_casual" },
  cozy_home: { label: "Домашний образ (кроп-топ + чулки)", targetPreset: "cozy_home" },
  evening_crimson: { label: "Вечернее готическое платье", targetPreset: "evening_crimson" },
  base_lingerie: { label: "3D Кружевное бельё, чулки и гартер", targetPreset: "lingerie_garter" },
  pure_anatomy: { label: "3D Бюстгальтер и трусики (босиком)", targetPreset: "bra_panties" },
};

const XRAY_BONE_PAIRS = [
  ["hips", "spine"], ["spine", "chest"], ["chest", "upperChest"], ["upperChest", "neck"], ["neck", "head"],
  ["upperChest", "leftShoulder"], ["leftShoulder", "leftUpperArm"], ["leftUpperArm", "leftLowerArm"], ["leftLowerArm", "leftHand"],
  ["leftHand", "leftThumbProximal"], ["leftHand", "leftIndexProximal"], ["leftHand", "leftMiddleProximal"], ["leftHand", "leftRingProximal"], ["leftHand", "leftLittleProximal"],
  ["upperChest", "rightShoulder"], ["rightShoulder", "rightUpperArm"], ["rightUpperArm", "rightLowerArm"], ["rightLowerArm", "rightHand"],
  ["rightHand", "rightThumbProximal"], ["rightHand", "rightIndexProximal"], ["rightHand", "rightMiddleProximal"], ["rightHand", "rightRingProximal"], ["rightHand", "rightLittleProximal"],
  ["hips", "leftUpperLeg"], ["leftUpperLeg", "leftLowerLeg"], ["leftLowerLeg", "leftFoot"], ["leftFoot", "leftToes"],
  ["hips", "rightUpperLeg"], ["rightUpperLeg", "rightLowerLeg"], ["rightLowerLeg", "rightFoot"], ["rightFoot", "rightToes"],
];

const CANON_41_MORPHS = [
  "ALL_Angry", "ALL_Fun", "ALL_Joy", "ALL_Sorrow", "ALL_Surprised",
  "BRW_Angry", "BRW_Fun", "BRW_Joy", "BRW_Sorrow", "BRW_Surprised",
  "EYE_Natural", "EYE_Angry", "EYE_Close", "EYE_Close_R", "EYE_Close_L",
  "EYE_Joy", "EYE_Joy_R", "EYE_Joy_L", "EYE_Sorrow", "EYE_Surprised", "EYE_Extra",
  "MTH_Up", "MTH_Down", "MTH_Angry", "MTH_Neutral", "MTH_Fun", "MTH_Joy", "MTH_Sorrow", "MTH_Surprised",
  "MTH_A", "MTH_I", "MTH_U", "MTH_E", "MTH_O",
  "HA_Fung1", "HA_Fung1_Low", "HA_Fung1_Up", "HA_Fung2", "HA_Fung2_Low", "HA_Fung2_Up",
  "EyeExtra_On",
];

export class VrmCharacterViewport {
  constructor(container, options = {}) {
    this.container = container;
    this.vrmUrl = options.vrmUrl || DEFAULT_VRM_URL;
    this.onReady = options.onReady || null;
    this.onProgress = options.onProgress || null;
    this.onHitZone = options.onHitZone || null;
    this.onPoseChanged = options.onPoseChanged || null;
    this.onWardrobeChanged = options.onWardrobeChanged || null;

    this.scene = new THREE.Scene();
    const w = Math.max(container.clientWidth || 800, 200);
    const h = Math.max(container.clientHeight || 600, 200);

    this.camera = new THREE.PerspectiveCamera(30, w / h, 0.05, 30.0);
    this.camera.position.set(0.0, 0.94, 3.05);

    const isMobileGpu = typeof navigator !== "undefined" && /Android|iPhone|iPad/i.test(navigator.userAgent || "");
    try {
      this.renderer = new THREE.WebGLRenderer({
        antialias: !isMobileGpu,
        alpha: true,
        preserveDrawingBuffer: true,
        powerPreference: isMobileGpu ? "default" : "high-performance",
      });
    } catch {
      this.renderer = new THREE.WebGLRenderer({ alpha: true, antialias: false });
    }
    this.renderer.setPixelRatio(isMobileGpu ? Math.min(window.devicePixelRatio || 1, 1.5) : Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(w, h);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.className = "vrm-webgl-canvas";
    container.innerHTML = "";
    container.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.target.set(0.0, 0.86, 0.0);
    this.controls.minDistance = 0.42;
    this.controls.maxDistance = 4.8;
    this.controls.minPolarAngle = 0.14;
    this.controls.maxPolarAngle = Math.PI * 0.88;
    this.controls.update();

    this._buildStageAndLighting();
    this._buildButterflies3D();
    this._heartParticles = [];
    this._anatomyRefGroup = null;
    this._anatomySavedPreset = null;

    this.lookAtTarget = new THREE.Object3D();
    this.lookAtTarget.position.set(0.0, 1.38, 1.85);
    this.scene.add(this.lookAtTarget);

    this._camGoalPos = null;
    this._camGoalTarget = null;
    this._camGoalFov = null;
    this.autoTurntable = false;
    this.controls.addEventListener("start", () => {
      this._camGoalPos = null;
      this._camGoalTarget = null;
      this._camGoalFov = null;
    });

    this.loader = new GLTFLoader();
    this.loader.register((parser) => new VRMLoaderPlugin(parser));
    this.loader.register((parser) => new VRMAnimationLoaderPlugin(parser));

    // 9 Modular Subsystems (populated in `init()`)
    this.vrm = null;
    this.collision = null;
    this.possession = null; // `IkFkSolver`
    this.anim = null;       // `AnimationController`
    this.wardrobe = null;   // `WardrobeManager`
    this.hairPhysics = null;
    this.clothPhysics = null;
    this.interaction = null;
    this.reactions = null;
    this.audioLipsync = null;

    this.qualityTier = "high";
    this.pointerTrackingEnabled = true;
    this.caressMode = false;

    // 41-morph Face.baked micro-expressions
    this.faceMeshes = [];
    this.faceMorphIndex = {};
    this._emotionMicro = {};
    this._currentMicro = {};
    this.userFaceOverrides = {
      fangs: 0.0,
      starEyes: 0.0,
      smirkPout: 0.0,
      browMood: 0.0,
      eyeSmile: 0.0,
    };
    this._closeUpShyActive = false;
    this._closeUpCooldown = 0;

    // X-Ray skeleton overlay
    this.xrayEnabled = false;
    this._xrayGroup = null;
    this._xrayPositions = null;
    this._xrayJointMeshes = [];

    // Gizmo / Touch drag state
    this._raycaster = new THREE.Raycaster();
    this._activeHandleDrag = null;
    this._pointerNdc = new THREE.Vector2(0, 0);
    this._bindPointerInteraction();

    this._clock = new THREE.Clock();
    this._raf = 0;
    this._disposed = false;
    this._resizeObserver = new ResizeObserver(() => this.resize());
    this._resizeObserver.observe(container);
  }

  _buildStageAndLighting() {
    const ambient = new THREE.AmbientLight(0xf8f0fa, Math.PI * 0.38);
    this.scene.add(ambient);

    const keyLight = new THREE.DirectionalLight(0xfff9fc, Math.PI * 0.78);
    keyLight.position.set(1.35, 2.35, 2.45);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(2048, 2048);
    keyLight.shadow.camera.near = 0.5;
    keyLight.shadow.camera.far = 7.5;
    keyLight.shadow.camera.left = -1.4;
    keyLight.shadow.camera.right = 1.4;
    keyLight.shadow.camera.top = 2.2;
    keyLight.shadow.camera.bottom = -0.2;
    keyLight.shadow.bias = -0.0005;
    this.scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0xff5c8a, Math.PI * 0.24);
    rimLight.position.set(-1.6, 1.75, -2.1);
    this.scene.add(rimLight);

    const stageGroup = new THREE.Group();
    stageGroup.name = "StudioStage3D";

    const discGeo = new THREE.CircleGeometry(0.95, 64);
    discGeo.rotateX(-Math.PI / 2);
    const discMat = new THREE.MeshStandardMaterial({
      color: 0x161221,
      roughness: 0.55,
      metalness: 0.25,
      transparent: true,
      opacity: 0.78,
    });
    const disc = new THREE.Mesh(discGeo, discMat);
    disc.receiveShadow = true;
    stageGroup.add(disc);

    const innerRingGeo = new THREE.RingGeometry(0.66, 0.685, 64);
    innerRingGeo.rotateX(-Math.PI / 2);
    const innerRing = new THREE.Mesh(
      innerRingGeo,
      new THREE.MeshBasicMaterial({ color: 0xd81b56, transparent: true, opacity: 0.62, side: THREE.DoubleSide })
    );
    innerRing.position.y = 0.002;
    stageGroup.add(innerRing);

    const outerRingGeo = new THREE.RingGeometry(0.93, 0.955, 64);
    outerRingGeo.rotateX(-Math.PI / 2);
    const outerRing = new THREE.Mesh(
      outerRingGeo,
      new THREE.MeshBasicMaterial({ color: 0x7b2cbf, transparent: true, opacity: 0.38, side: THREE.DoubleSide })
    );
    outerRing.position.y = 0.002;
    stageGroup.add(outerRing);

    this.scene.add(stageGroup);
    this.stageGroup = stageGroup;
  }

  _buildButterflies3D() {
    this.butterfliesEnabled = true;
    const group = new THREE.Group();
    group.name = "AiCrimsonButterflies3D";

    // Sculpted butterfly wing shape (`upper + lower lobe`)
    const wingShape = new THREE.Shape();
    wingShape.moveTo(0, 0);
    wingShape.bezierCurveTo(0.018, 0.026, 0.044, 0.028, 0.040, 0.004);
    wingShape.bezierCurveTo(0.036, -0.004, 0.016, -0.002, 0.008, -0.004);
    wingShape.bezierCurveTo(0.030, -0.010, 0.032, -0.032, 0.010, -0.026);
    wingShape.bezierCurveTo(0.003, -0.022, 0.001, -0.008, 0, 0);
    const wingGeo = new THREE.ShapeGeometry(wingShape, 8);

    this._butterflies = [];
    const palette = [0xff2a6d, 0xd81b60, 0xff5c97, 0xe11d48, 0xf43f5e];
    for (let i = 0; i < 5; i++) {
      const bf = new THREE.Group();
      const mat = new THREE.MeshBasicMaterial({
        color: palette[i % palette.length],
        transparent: true,
        opacity: 0.86,
        side: THREE.DoubleSide,
      });
      const leftWing = new THREE.Mesh(wingGeo, mat);
      const rightWing = new THREE.Mesh(wingGeo, mat);
      leftWing.scale.set(-1, 1, 1);
      const scale = 0.72 + (i % 3) * 0.18;
      bf.scale.setScalar(scale);
      bf.add(leftWing, rightWing);
      group.add(bf);
      this._butterflies.push({
        root: bf,
        leftWing,
        rightWing,
        angle: (i / 5) * Math.PI * 2,
        speed: 0.36 + i * 0.07,
        radius: 0.34 + (i % 3) * 0.09,
        baseY: 0.86 + i * 0.145,
        phase: i * 1.37,
      });
    }
    this.scene.add(group);
    this._butterflyGroup = group;
  }

  setButterfliesEnabled(enabled) {
    this.butterfliesEnabled = Boolean(enabled);
    if (this._butterflyGroup) this._butterflyGroup.visible = this.butterfliesEnabled;
    return this.butterfliesEnabled;
  }

  _spawnHeartParticle(worldPoint) {
    if (!worldPoint || !this.scene) return;
    if (!this._heartGeo) {
      const hs = new THREE.Shape();
      hs.moveTo(0, -0.008);
      hs.bezierCurveTo(0.014, 0.002, 0.016, 0.015, 0.007, 0.016);
      hs.bezierCurveTo(0.002, 0.016, 0, 0.011, 0, 0.009);
      hs.bezierCurveTo(0, 0.011, -0.002, 0.016, -0.007, 0.016);
      hs.bezierCurveTo(-0.016, 0.015, -0.014, 0.002, 0, -0.008);
      this._heartGeo = new THREE.ShapeGeometry(hs, 6);
    }
    const mat = new THREE.MeshBasicMaterial({
      color: 0xff3b7f,
      transparent: true,
      opacity: 0.95,
      side: THREE.DoubleSide,
      depthTest: false,
    });
    const m = new THREE.Mesh(this._heartGeo, mat);
    m.renderOrder = 1150;
    m.position.copy(worldPoint).add(new THREE.Vector3((Math.random() - 0.5) * 0.06, 0.02, 0.04));
    this.scene.add(m);
    this._heartParticles.push({ mesh: m, age: 0, life: 1.25, vx: (Math.random() - 0.5) * 0.08 });
  }

  _updateButterfliesAndHearts(dt) {
    const t = performance.now() * 0.001;
    if (this._butterflyGroup?.visible && this._butterflies) {
      for (const b of this._butterflies) {
        b.angle += dt * b.speed;
        const r = b.radius + 0.04 * Math.sin(t * 0.9 + b.phase);
        b.root.position.set(
          Math.cos(b.angle) * r,
          b.baseY + 0.07 * Math.sin(t * 1.4 + b.phase),
          Math.sin(b.angle) * r
        );
        b.root.rotation.y = -b.angle + Math.PI * 0.5;
        b.root.rotation.x = 0.25;
        const flap = 0.85 * Math.sin(t * 13.5 + b.phase);
        b.leftWing.rotation.y = flap;
        b.rightWing.rotation.y = -flap;
      }
    }

    if (this._heartParticles?.length) {
      for (let i = this._heartParticles.length - 1; i >= 0; i--) {
        const p = this._heartParticles[i];
        p.age += dt;
        if (p.age >= p.life) {
          this.scene.remove(p.mesh);
          p.mesh.material.dispose();
          this._heartParticles.splice(i, 1);
          continue;
        }
        const k = p.age / p.life;
        p.mesh.position.y += dt * 0.18;
        p.mesh.position.x += dt * p.vx;
        p.mesh.quaternion.copy(this.camera.quaternion);
        p.mesh.material.opacity = 1.0 - k * k;
        p.mesh.scale.setScalar(0.85 + 0.45 * Math.sin(k * Math.PI));
      }
    }
  }

  flyCameraTo(posArr, targetArr, fov = 30) {
    this.autoTurntable = false;
    this._camGoalPos = new THREE.Vector3().fromArray(posArr);
    this._camGoalTarget = new THREE.Vector3().fromArray(targetArr);
    this._camGoalFov = fov;
  }

  /**
   * 📌 Review-annotator integration: while the pin/marker studio is active,
   * raw pointer gestures must never trigger touch/caress/garment reactions —
   * they are reserved for placing 3D-anchored annotations (orbit still works).
   */
  setAnnotationModeActive(active) {
    this.annotationModeActive = Boolean(active);
    if (this.annotationModeActive) {
      this._directBodyTouchActive = false;
      this.interaction?.onPointerUp?.();
      this.controls.enabled = true;
    }
    return this.annotationModeActive;
  }

  /**
   * Raycast visible 3D surfaces of Аи (`vrm`, `dressVrm`, `anatomyRefGroup`) for 3D Review Pinning & Direct Garment Click!
   */
  raycastCharacterSurface(clientX, clientY) {
    if (!this.vrm) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1,
      -(((clientY - rect.top) / Math.max(1, rect.height)) * 2 - 1)
    );
    this._raycaster.setFromCamera(ndc, this.camera);

    const targets = [this.vrm.scene];
    if (this.wardrobe?.dressVrm?.scene?.visible) targets.push(this.wardrobe.dressVrm.scene);
    if (this._anatomyRefGroup?.visible) targets.push(this._anatomyRefGroup);

    const hits = this._raycaster.intersectObjects(targets, true);
    const meshHit = hits.find((h) => {
      if (!h.object?.isMesh || !h.object.visible) return false;
      let p = h.object.parent;
      while (p) {
        if (!p.visible) return false;
        p = p.parent;
      }
      return true;
    });
    if (!meshHit) return null;

    const mesh = meshHit.object;
    const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    const matName = mat?.name || "";
    const garmentId = this.wardrobe?.resolveGarmentIdFromMesh(mesh) || null;
    const garmentDef = garmentId ? GARMENT_CATALOG_3D[garmentId] : null;

    // Nearest humanoid raw bone for 3D bone-anchored pinning!
    let bestBone = "chest";
    let bestDist = Infinity;
    let bestNode = null;
    const wp = new THREE.Vector3();
    const boneCandidates = [
      "head", "neck", "upperChest", "chest", "spine", "hips",
      "leftShoulder", "leftUpperArm", "leftLowerArm", "leftHand",
      "rightShoulder", "rightUpperArm", "rightLowerArm", "rightHand",
      "leftUpperLeg", "leftLowerLeg", "leftFoot",
      "rightUpperLeg", "rightLowerLeg", "rightFoot",
    ];
    for (const bn of boneCandidates) {
      const rn = this.vrm.humanoid?.getRawBoneNode(bn);
      if (!rn) continue;
      rn.getWorldPosition(wp);
      const d = wp.distanceTo(meshHit.point);
      if (d < bestDist) {
        bestDist = d;
        bestBone = bn;
        bestNode = rn;
      }
    }

    const localVec = meshHit.point.clone();
    if (bestNode) {
      bestNode.updateMatrixWorld(true);
      bestNode.worldToLocal(localVec);
    }

    let labelRu = garmentDef?.labelRu || "";
    let partCategory = "appearance";
    if (!labelRu) {
      if (matName.includes("Hair")) labelRu = "Волосы Аи";
      else if (matName.includes("Eye") || matName.includes("Face")) labelRu = "Лицо / Глаза Аи";
      else if (mesh.name.includes("Girl_Base")) {
        labelRu = "PolyOne Female Base Mesh";
        partCategory = "anatomy_pose";
      } else {
        labelRu = `Тело Аи (${bestBone})`;
        partCategory = "anatomy_pose";
      }
    }

    return {
      meshName: mesh.name || "Mesh",
      matName,
      garmentId,
      labelRu,
      partCategory,
      boneName: bestBone,
      localPos: localVec.toArray().map((n) => Number(n.toFixed(4))),
      worldPos: meshHit.point.toArray().map((n) => Number(n.toFixed(4))),
      point: meshHit.point.clone(),
    };
  }

  _ndcFromEvent(ev) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    return new THREE.Vector2(
      ((ev.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1,
      -(((ev.clientY - rect.top) / Math.max(1, rect.height)) * 2 - 1)
    );
  }

  _startHandleDrag(handleEntry, startPointWorld, ev) {
    const camDir = new THREE.Vector3();
    this.camera.getWorldDirection(camDir);
    const dragPlane = new THREE.Plane().setFromNormalAndCoplanarPoint(camDir.clone().negate(), startPointWorld);
    this._activeHandleDrag = {
      entry: handleEntry,
      plane: dragPlane,
      startWorld: startPointWorld.clone(),
      lastWorld: startPointWorld.clone(),
      lastX: ev.clientX,
      lastY: ev.clientY,
    };
    this.controls.enabled = false;
    this.renderer.domElement.style.cursor = "grabbing";
  }

  _bindPointerInteraction() {
    const dom = this.renderer.domElement;
    this._activePointers = new Set();
    this.annotationModeActive = Boolean(this.annotationModeActive);

    dom.addEventListener("pointerdown", (ev) => {
      this._activePointers.add(ev.pointerId);
      // Multi-touch pinch-to-zoom / 2-finger pan on mobile phones: immediately hand back to OrbitControls!
      if (this._activePointers.size >= 2) {
        if (this._directBodyTouchActive) {
          this._directBodyTouchActive = false;
          this.interaction?.onPointerUp();
        }
        this.controls.enabled = true;
        return;
      }

      if (!this.vrm || ev.button !== 0) return;
      this.audioLipsync?.notifyUserPresence();
      const ndc = this._ndcFromEvent(ev);
      this._pointerNdc.copy(ndc);
      this._raycaster.setFromCamera(ndc, this.camera);

      // 1. 3D Body Possession Gizmo Handles
      if (this.possession?.enabled) {
        const gizmoHits = this._raycaster.intersectObjects(
          this.possession.handleEntries.map((e) => e.mesh),
          false
        );
        if (gizmoHits.length > 0) {
          const hitMesh = gizmoHits[0].object;
          const entry = this.possession.handleEntries.find((e) => e.mesh === hitMesh);
          if (entry) {
            const worldPos = new THREE.Vector3();
            entry.rawNode.getWorldPosition(worldPos);
            this._startHandleDrag(entry, worldPos, ev);
            ev.stopPropagation();
            return;
          }
        }
      }

      // 2. Shift + Drag grabs nearest 3D bone directly
      if (ev.shiftKey && this.possession) {
        const bodyHits = this._raycaster.intersectObject(this.vrm.scene, true);
        const meshHit = bodyHits.find((h) => h.object?.isMesh && h.object.visible);
        if (meshHit) {
          let bestEntry = null;
          let bestDist = Infinity;
          const wp = new THREE.Vector3();
          for (const entry of this.possession.handleEntries) {
            entry.rawNode.getWorldPosition(wp);
            const d = wp.distanceTo(meshHit.point);
            if (d < bestDist) {
              bestDist = d;
              bestEntry = entry;
            }
          }
          if (bestEntry && bestDist < 0.38) {
            bestEntry.rawNode.getWorldPosition(wp);
            this._startHandleDrag(bestEntry, wp, ev);
            return;
          }
        }
      }

      // 2.5 Alt + Click directly on Аи's clothing toggles that 3D garment piece ON/OFF!
      if (ev.altKey && this.wardrobe && !this.annotationModeActive) {
        const surf = this.raycastCharacterSurface(ev.clientX, ev.clientY);
        if (surf?.garmentId) {
          this.toggleWardrobeItem(surf.garmentId).then((st) => {
            const nowOn = st?.equippedItems?.includes(surf.garmentId);
            this._spawnHeartParticle(surf.point);
            if (this.onHitZone) {
              this.onHitZone({
                zone: "garment_toggle",
                emotion: nowOn ? "happy" : "shy",
                clip: "idle",
                line: nowOn
                  ? `Надела: ${surf.labelRu} — ну как, мне идёт? ♡`
                  : `Сняла: ${surf.labelRu}… только не засматривайся слишком долго~`,
              });
            }
          });
          ev.stopPropagation();
          return;
        }
      }

      // 3. Direct 3D Anatomical Touch / Caress initiation (`InteractionController`):
      // Clicking/dragging directly ON Аи strokes/pets her without spinning the room; clicking empty space orbits 360°!
      // 📌 While the review annotator is active, clicks must ONLY place pins — suppress touch reactions!
      const hitZone = this.annotationModeActive ? null : this.interaction?.onPointerDown(ndc.x, ndc.y);
      if (hitZone) {
        this._directBodyTouchActive = true;
        this.controls.enabled = false;
        if (this.interaction?.activeTouch?.hitPoint) {
          this._spawnHeartParticle(this.interaction.activeTouch.hitPoint);
        }
      }
    });

    dom.addEventListener("pointermove", (ev) => {
      const ndc = this._ndcFromEvent(ev);
      this._pointerNdc.copy(ndc);
      this.audioLipsync?.notifyUserPresence();

      // Active 3D Body Possession Handle Drag
      if (this._activeHandleDrag && this.possession) {
        const drag = this._activeHandleDrag;
        const def = drag.entry.def;
        this._raycaster.setFromCamera(ndc, this.camera);
        const hitWorld = new THREE.Vector3();
        if (!this._raycaster.ray.intersectPlane(drag.plane, hitWorld)) return;

        const stepWorld = hitWorld.clone().sub(drag.lastWorld);
        const totalWorld = hitWorld.clone().sub(drag.startWorld);
        const dxPx = ev.clientX - drag.lastX;
        const dyPx = ev.clientY - drag.lastY;
        drag.lastWorld.copy(hitWorld);
        drag.lastX = ev.clientX;
        drag.lastY = ev.clientY;

        if (def.kind.startsWith("ik_")) {
          this.possession.setIkTarget(def.kind, hitWorld, 1.0);
        } else if (def.kind === "hips") {
          this.possession.addHipsDelta(stepWorld);
        } else if (def.kind === "soft_bust") {
          const side = def.id === "bustLeft" ? "left" : "right";
          this.possession.setSoftBustPull(side, totalWorld);
          this.reactions?.triggerReactiveEmotion("shy", 1.8);
        } else if (def.kind === "fk" && def.bone) {
          this.possession.addFkDelta(def.bone, dyPx * 0.0085, dxPx * 0.0095, -dxPx * 0.0045);
        }
        if (this.onPoseChanged) {
          this.onPoseChanged({ handleId: def.id, labelRu: def.labelRu, kind: def.kind });
        }
        return;
      }

      this.interaction?.onPointerMove(ndc.x, ndc.y, 0.016);

      if (this.possession?.enabled) {
        this._raycaster.setFromCamera(ndc, this.camera);
        const hits = this._raycaster.intersectObjects(
          this.possession.handleEntries.map((e) => e.mesh),
          false
        );
        dom.style.cursor = hits.length > 0 ? "grab" : "";
      }
    });

    const finishPointer = (ev) => {
      if (ev?.pointerId !== undefined) {
        this._activePointers.delete(ev.pointerId);
      }
      if (this._activeHandleDrag) {
        const def = this._activeHandleDrag.entry.def;
        if (def.kind === "soft_bust") {
          const side = def.id === "bustLeft" ? "left" : "right";
          this.possession?.releaseSoftBustPull(side);
        }
        this._activeHandleDrag = null;
        this.controls.enabled = true;
        dom.style.cursor = "";
        return;
      }

      if (this.caressMode || this._directBodyTouchActive) {
        this._directBodyTouchActive = false;
        this.controls.enabled = true;
      }

      const result = this.interaction?.onPointerUp();
      if (result && this.onHitZone) {
        if (result.gesture === "caress" && this.vrm?.humanoid) {
          const hn = this.vrm.humanoid.getRawBoneNode(result.zone.bone || "head");
          if (hn) {
            const hp = new THREE.Vector3();
            hn.getWorldPosition(hp);
            this._spawnHeartParticle(hp);
          }
        }
        this.onHitZone({
          zone: result.zone.id,
          zoneLabelRu: result.zone.labelRu,
          emotion: result.reaction?.emotion || "happy",
          clip: this.anim?.currentClipId || "idle",
          line: result.reaction?.captionRu || result.zone.labelRu,
        });
      }
    };

    dom.addEventListener("pointerup", finishPointer);
    dom.addEventListener("pointercancel", finishPointer);
  }

  async init() {
    const gltf = await new Promise((resolve, reject) => {
      this.loader.load(
        this.vrmUrl,
        resolve,
        (ev) => {
          if (this.onProgress && ev.total > 0) {
            this.onProgress(ev.loaded / ev.total, ev.loaded, ev.total);
          }
        },
        reject
      );
    });

    const vrm = gltf.userData.vrm;
    if (!vrm) throw new Error("Loaded GLB does not contain VRM extension data.");

    VRMUtils.removeUnnecessaryVertices(gltf.scene);
    VRMUtils.combineSkeletons(gltf.scene);
    VRMUtils.rotateVRM0(vrm);

    if (vrm.lookAt) {
      vrm.lookAt.target = this.lookAtTarget;
      const lookAtProxy = new VRMLookAtQuaternionProxy(vrm.lookAt);
      lookAtProxy.name = "lookAtQuaternionProxy";
      vrm.scene.add(lookAtProxy);
    }

    vrm.scene.traverse((obj) => {
      if (!obj.isMesh) return;
      obj.frustumCulled = false;
      obj.castShadow = true;
      if (obj.morphTargetDictionary && Object.keys(obj.morphTargetDictionary).length >= 30) {
        this.faceMeshes.push(obj);
        this.faceMorphIndex = { ...obj.morphTargetDictionary };
      } else if (obj.name.startsWith("Face") && obj.morphTargetInfluences?.length >= 41) {
        this.faceMeshes.push(obj);
        CANON_41_MORPHS.forEach((n, idx) => {
          this.faceMorphIndex[n] = idx;
        });
      }
    });

    this.vrm = vrm;
    this.scene.add(vrm.scene);

    // Instantiate all 9 clean v11.0 Character3D subsystems!
    this.collision = new CollisionContactSolver(vrm);
    this.possession = new IkFkSolver(vrm, this.scene, this.collision);
    this.anim = new AnimationController(vrm, this.loader, VRMA_CLIPS);
    this.wardrobe = new WardrobeManager(vrm, this.scene, this.loader, GOTHIC_DRESS_MODULE_URL, this.collision);
    this.hairPhysics = new HairPhysicsController(vrm);
    this.clothPhysics = new ClothPhysicsController(vrm);
    this.reactions = new ReactionEmotionController({
      vrm,
      ikSolver: this.possession,
      animController: this.anim,
      lookAtTarget: this.lookAtTarget,
      getEquippedItems: () => this.wardrobe?.equipped || new Set(),
    });
    this.audioLipsync = new AudioLipsyncController({
      vrm,
      reactionController: this.reactions,
      ikSolver: this.possession,
    });
    this.interaction = new InteractionController({
      vrm,
      camera: this.camera,
      ikSolver: this.possession,
      hairPhysics: this.hairPhysics,
      wardrobe: this.wardrobe,
      reactionController: this.reactions,
    });

    this._buildXraySkeletonOverlay();

    // Auto-detect mobile/Android viewport or low-core device for quality tier
    if (/Android|iPhone|iPad/i.test(navigator.userAgent || "")) {
      this.setQualityTier("mobile");
    }

    await this.anim.ensureClipLoaded("idle");
    await this.anim.playLoopingLocomotion("idle");
    this._preloadAllClipsInBackground();

    this._clock.start();
    const tick = () => {
      if (this._disposed) return;
      this._raf = requestAnimationFrame(tick);
      this.update(Math.min(this._clock.getDelta(), 0.05));
    };
    this._raf = requestAnimationFrame(tick);

    if (this.onReady) {
      this.onReady(this.getDiagnostics());
    }
    return this;
  }

  _preloadAllClipsInBackground() {
    const priorityOrder = [
      "walk", "greeting", "spin_dance", "catwalk_turn", "sit",
      "run", "jump", "look_around", "shy", "v_sign",
      "stretch", "thinking", "clapping", "talking",
      "surprised", "angry", "sad", "sleepy", "farewell",
    ];
    (async () => {
      for (const id of priorityOrder) {
        if (this._disposed) return;
        await this.anim?.ensureClipLoaded(id);
      }
    })();
  }

  // --- Public Studio APIs (v11.0 + full v10.0 compatibility) ---

  setQualityTier(tier) {
    this.qualityTier = tier === "mobile" || tier === "balanced" ? tier : "high";
    this.hairPhysics?.setQualityTier(this.qualityTier);
    this.clothPhysics?.setQualityTier(this.qualityTier);
    this.renderer.shadowMap.enabled = this.qualityTier !== "mobile";
    this.renderer.setPixelRatio(
      this.qualityTier === "mobile" ? 1.0 : Math.min(window.devicePixelRatio || 1, 2)
    );
    return this.qualityTier;
  }

  setContactPose(poseId) {
    const def = this.possession?.setContactPose(poseId);
    if (this.onPoseChanged) {
      this.onPoseChanged({ contactPose: this.possession?.activeContactPose || null, labelRu: def?.labelRu || "Свободная" });
    }
    return this.possession?.activeContactPose || null;
  }

  async toggleWardrobeItem(itemId) {
    const st = await this.wardrobe?.toggleItem(itemId);
    if (this.onWardrobeChanged && st) this.onWardrobeChanged(st);
    return st;
  }

  async setWardrobeItemEquipped(itemId, enabled) {
    const st = await this.wardrobe?.setItemEquipped(itemId, enabled);
    if (this.onWardrobeChanged && st) this.onWardrobeChanged(st);
    return st;
  }

  async applyWardrobePreset(presetId) {
    const mapped = WARDROBE_3D_PRESETS[presetId]?.targetPreset || presetId;
    const st = await this.wardrobe?.applyPreset(mapped);
    if (this.onWardrobeChanged && st) this.onWardrobeChanged(st);
    return this.getWardrobeState();
  }

  async setGarmentSlotVisible(slot, visible) {
    const itemId = slot === "heels" ? "boots" : slot;
    await this.setWardrobeItemEquipped(itemId, visible);
    return this.getWardrobeState();
  }

  toggleAnatomyMode(force) {
    const isMinimal = Boolean(this._anatomyModeActive);
    const next = typeof force === "boolean" ? force : !isMinimal;
    this._anatomyModeActive = next;

    if (next) {
      this._anatomySavedPreset = this.wardrobe?.activePreset || "gothic_canon";
      this.applyWardrobePreset("bra_panties");
      this._ensureFemaleBaseMeshLoaded();
      if (this._anatomyRefGroup) this._anatomyRefGroup.visible = true;
      this.setXrayOverlay(true);
    } else {
      if (this._anatomyRefGroup) this._anatomyRefGroup.visible = false;
      this.setXrayOverlay(false);
      this.applyWardrobePreset(this._anatomySavedPreset || "gothic_canon");
    }
    return next;
  }

  _ensureFemaleBaseMeshLoaded() {
    if (this._anatomyRefLoaded || this._anatomyRefLoading || !this.loader) return;
    if (!this._anatomyRefGroup) {
      this._anatomyRefGroup = new THREE.Group();
      this._anatomyRefGroup.name = "PolyOneFemaleBaseMeshGroup";
      this.scene.add(this._anatomyRefGroup);
    }
    this._anatomyRefLoading = true;
    this.loader
      .loadAsync(FEMALE_BASE_MESH_URL)
      .then((gltf) => {
        if (this._disposed || !this._anatomyRefGroup) return;
        const model = gltf.scene;
        const box = new THREE.Box3().setFromObject(model);
        const h = Math.max(0.01, box.max.y - box.min.y);
        const s = 1.60 / h;
        model.scale.setScalar(s);
        model.position.set(-0.62, -box.min.y * s, 0.0);

        const clayMat = new THREE.MeshStandardMaterial({
          color: 0xf7ded8,
          roughness: 0.48,
          metalness: 0.05,
        });
        const wireMat = new THREE.MeshBasicMaterial({
          color: 0x38bdf8,
          wireframe: true,
          transparent: true,
          opacity: 0.18,
        });

        model.traverse((obj) => {
          if (obj.isMesh) {
            obj.material = clayMat;
            obj.castShadow = true;
            const wf = new THREE.Mesh(obj.geometry, wireMat);
            obj.add(wf);
          }
        });
        this._anatomyRefGroup.add(model);
        this._anatomyRefLoaded = true;
      })
      .catch(() => {})
      .finally(() => {
        this._anatomyRefLoading = false;
      });
  }

  getWardrobeState() {
    const st = this.wardrobe?.getState() || { activePreset: "academy", equippedItems: [] };
    const eq = new Set(st.equippedItems);
    return {
      presetId: st.activePreset,
      equippedItems: st.equippedItems,
      slots: {
        bra: eq.has("bra"),
        panties: eq.has("panties"),
        stockings: eq.has("stockings"),
        garters: eq.has("garters"),
        top: eq.has("top"),
        jacket: eq.has("jacket"),
        sleeves: eq.has("sleeves"),
        skirt: eq.has("skirt"),
        dress: eq.has("dress"),
        choker: eq.has("choker"),
        shoes: eq.has("shoes"),
        boots: eq.has("boots"),
        heels: eq.has("boots"),
      },
    };
  }

  setLocomotion(mode) {
    // Clear locked contact pose when starting full-body locomotion (`walk`, `run`, `spin_dance`, `jump`)
    if (mode && mode !== "idle" && this.possession?.activeContactPose) {
      this.possession.setContactPose(null);
    }
    if (mode === "jump") return this.playOneShotClip("jump");
    if (mode === "wave" || mode === "greeting") return this.playOneShotClip("greeting");
    if (mode === "catwalk_once") return this.playOneShotClip("catwalk_turn");
    return this.anim?.playLoopingLocomotion(mode || "idle");
  }

  playOneShotClip(clipId) {
    if (this.possession?.activeContactPose) {
      this.possession.setContactPose(null);
    }
    return this.anim?.crossFadeToClip(clipId, { loop: false, fadeSec: 0.28, timeScale: 1.0 });
  }

  crossFadeToClip(clipId, opts) {
    return this.anim?.crossFadeToClip(clipId, opts);
  }

  setPose(poseId) {
    if (poseId in CONTACT_POSES_3D) {
      return this.setContactPose(poseId);
    }
    const mapped = POSE_3D_MAP[poseId] || POSE_3D_MAP.natural_idle;
    this.setContactPose(mapped.contact);
    const oneShotPoses = new Set(["greeting", "stretch", "catwalk_turn"]);
    if (oneShotPoses.has(mapped.clip)) {
      this.playOneShotClip(mapped.clip);
    } else {
      this.anim?.playLoopingLocomotion(mapped.clip === "sit" ? "sit" : "idle");
    }
  }

  setEmotion(emotionId, { withBodyClip = false } = {}) {
    const def = EMOTION_3D_MAP[emotionId] || EMOTION_3D_MAP.neutral;
    this._emotionMicro = { ...(def.micro || {}) };
    this.reactions?.setBaseEmotion(def.base);
    if (withBodyClip && def.clip && (this.anim?.locomotionMode || "idle") === "idle") {
      this.playOneShotClip(def.clip);
    }
  }

  setSpeechViseme(mouthOpen = 0, _mouthForm = 0, isSpeaking = false) {
    this.audioLipsync?.setMouthOpen(isSpeaking ? mouthOpen : 0);
  }

  attachAudioAnalyser(analyserNode) {
    this.audioLipsync?.attachAnalyserNode(analyserNode);
  }

  setPossessionMode(enabled) {
    return this.possession?.setEnabled(enabled) || false;
  }

  setPossessionHoldPose(hold) {
    return this.possession?.setHoldPose(hold) ?? true;
  }

  resetPossessionPose() {
    this.possession?.resetAllPoses();
  }

  setCaressMode(enabled) {
    this.caressMode = Boolean(enabled);
    this.renderer.domElement.style.cursor = this.caressMode ? "pointer" : "";
    return this.caressMode;
  }

  setHandGesture(gestureId) {
    return this.possession?.setHandGesture(gestureId in HAND_GESTURES_3D ? gestureId : "natural") || "natural";
  }

  setBodyProportions(props) {
    return this.possession?.setBodyProportions(props) || {};
  }

  setPhysicsTuning({ windStrength, jiggleMultiplier, breathIntensity } = {}) {
    if (windStrength !== undefined) {
      const w = Math.max(0, Math.min(1.5, Number(windStrength)));
      if (this.possession) this.possession.windStrength = w;
      if (this.hairPhysics) this.hairPhysics.windStrength = w;
      if (this.clothPhysics) this.clothPhysics.windStrength = w;
    }
    if (jiggleMultiplier !== undefined && this.possession) {
      this.possession.jiggleMultiplier = Math.max(0.25, Math.min(2.2, Number(jiggleMultiplier)));
    }
    if (breathIntensity !== undefined && this.possession) {
      this.possession.breathIntensity = Math.max(0, Math.min(2.5, Number(breathIntensity)));
    }
  }

  setFaceMicroOverride(key, value) {
    if (key in this.userFaceOverrides) {
      this.userFaceOverrides[key] = Number(value);
    }
  }

  triggerBlink() {
    if (this.reactions) this.reactions._blinkPhase = 0.01;
  }

  setPointerTracking(enabled) {
    this.pointerTrackingEnabled = Boolean(enabled);
  }

  setCameraPreset(presetName) {
    if (presetName === "turntable") {
      this.autoTurntable = !this.autoTurntable;
      return this.autoTurntable;
    }
    const preset = CAMERA_PRESETS_3D[presetName] || CAMERA_PRESETS_3D.full;
    this.autoTurntable = false;
    this._camGoalPos = new THREE.Vector3(...preset.pos);
    this._camGoalTarget = new THREE.Vector3(...preset.target);
    this._camGoalFov = preset.fov;
    return false;
  }

  setXrayOverlay(enabled) {
    this.xrayEnabled = Boolean(enabled);
    if (this._xrayGroup) this._xrayGroup.visible = this.xrayEnabled;
    if (this.xrayEnabled) {
      this._ensureAnatomicalSkeletonLoaded();
    }
    return this.xrayEnabled;
  }

  setXrayEnabled(enabled) {
    return this.setXrayOverlay(enabled);
  }

  _ensureAnatomicalSkeletonLoaded() {
    if (this._anatSkelLoaded || this._anatSkelLoading || !this._xrayGroup || !this.loader) return;
    this._anatSkelLoading = true;
    this.loader
      .loadAsync(ANATOMICAL_SKELETON_URL)
      .then((gltf) => {
        if (this._disposed || !this._xrayGroup) return;
        const boneMat = new THREE.MeshStandardMaterial({
          color: 0xe6f4fa,
          emissive: 0x155e75,
          emissiveIntensity: 0.45,
          roughness: 0.42,
          metalness: 0.12,
          transparent: true,
          opacity: 0.76,
          depthTest: false,
        });
        this._anatBoneMeshes = [];
        gltf.scene.traverse((obj) => {
          if (obj.isMesh && obj.name) {
            // Node name is humanoid bone id (e.g. `head`, `chest`, `hips`, `leftUpperLeg`)
            const boneName = obj.parent?.name && obj.parent.name !== "Ai_Anatomical_Skeleton_Root"
              ? obj.parent.name
              : obj.name.replace(/^Skel_/, "");
            const clone = new THREE.Mesh(obj.geometry, boneMat);
            clone.renderOrder = 998;
            clone.frustumCulled = false;
            clone.userData.boneName = boneName;
            this._xrayGroup.add(clone);
            this._anatBoneMeshes.push(clone);
          }
        });
        this._anatSkelLoaded = true;
      })
      .catch(() => {
        // Fallback line+joint X-Ray remains active if skeleton GLB fails in offline mock tests
      })
      .finally(() => {
        this._anatSkelLoading = false;
      });
  }

  _buildXraySkeletonOverlay() {
    if (!this.vrm) return;
    const group = new THREE.Group();
    group.name = "XRayHumanoidSkeleton3D";
    group.visible = false;

    const positions = new Float32Array(XRAY_BONE_PAIRS.length * 2 * 3);
    const lineGeo = new THREE.BufferGeometry();
    lineGeo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    const lines = new THREE.LineSegments(
      lineGeo,
      new THREE.LineBasicMaterial({ color: 0x38ef7d, depthTest: false, transparent: true, opacity: 0.55 })
    );
    lines.renderOrder = 999;
    group.add(lines);

    const sphereGeo = new THREE.SphereGeometry(0.0085, 10, 10);
    const sphereMat = new THREE.MeshBasicMaterial({ color: 0xff4d8d, depthTest: false, transparent: true, opacity: 0.85 });
    const uniqueBones = Array.from(new Set(XRAY_BONE_PAIRS.flat()));
    this._xrayJointMeshes = uniqueBones.map((boneName) => {
      const m = new THREE.Mesh(sphereGeo, sphereMat);
      m.renderOrder = 1000;
      m.userData.boneName = boneName;
      group.add(m);
      return m;
    });

    this.scene.add(group);
    this._xrayGroup = group;
    this._xrayPositions = positions;
    this._xrayLines = lines;
    this._anatBoneMeshes = [];
  }

  _updateXrayOverlay() {
    if (!this._xrayGroup || !this.vrm?.humanoid) return;
    const pa = new THREE.Vector3();
    const pb = new THREE.Vector3();
    for (let i = 0; i < XRAY_BONE_PAIRS.length; i++) {
      const [a, b] = XRAY_BONE_PAIRS[i];
      const na = this.vrm.humanoid.getRawBoneNode(a);
      const nb = this.vrm.humanoid.getRawBoneNode(b);
      if (!na || !nb) continue;
      na.getWorldPosition(pa);
      nb.getWorldPosition(pb);
      const o = i * 6;
      this._xrayPositions[o] = pa.x;
      this._xrayPositions[o + 1] = pa.y;
      this._xrayPositions[o + 2] = pa.z;
      this._xrayPositions[o + 3] = pb.x;
      this._xrayPositions[o + 4] = pb.y;
      this._xrayPositions[o + 5] = pb.z;
    }
    this._xrayLines.geometry.attributes.position.needsUpdate = true;
    for (const jm of this._xrayJointMeshes) {
      const n = this.vrm.humanoid.getRawBoneNode(jm.userData.boneName);
      if (n) n.getWorldPosition(jm.position);
    }
    if (this._anatBoneMeshes?.length) {
      const qNorm = new THREE.Quaternion();
      for (const bm of this._anatBoneMeshes) {
        const bName = bm.userData.boneName;
        const rawN = this.vrm.humanoid.getRawBoneNode(bName);
        const normN = this.vrm.humanoid.getNormalizedBoneNode(bName);
        if (rawN && normN) {
          rawN.getWorldPosition(bm.position);
          normN.getWorldQuaternion(qNorm);
          bm.quaternion.copy(qNorm).multiply(Q_TPOSE_WORLD_INV);
        }
      }
    }
  }

  _applyDirect41FaceMorphs(dt) {
    if (!this.faceMeshes.length) return;
    const alpha = 1 - Math.exp(-9.0 * dt);
    const goals = { ...this._emotionMicro };
    const u = this.userFaceOverrides;

    if (u.fangs > 0.01) goals.HA_Fung1 = Math.max(goals.HA_Fung1 || 0, u.fangs);
    if (u.starEyes > 0.01) {
      goals.EyeExtra_On = Math.max(goals.EyeExtra_On || 0, u.starEyes);
      goals.EYE_Extra = Math.max(goals.EYE_Extra || 0, u.starEyes * 0.35);
    }
    if (u.smirkPout > 0.02) goals.MTH_Up = Math.max(goals.MTH_Up || 0, u.smirkPout);
    else if (u.smirkPout < -0.02) goals.MTH_Down = Math.max(goals.MTH_Down || 0, -u.smirkPout);
    if (u.browMood > 0.02) goals.BRW_Fun = Math.max(goals.BRW_Fun || 0, u.browMood);
    else if (u.browMood < -0.02) goals.BRW_Sorrow = Math.max(goals.BRW_Sorrow || 0, -u.browMood);
    if (u.eyeSmile > 0.01) {
      goals.EYE_Joy_L = Math.max(goals.EYE_Joy_L || 0, u.eyeSmile);
      goals.EYE_Joy_R = Math.max(goals.EYE_Joy_R || 0, u.eyeSmile);
    }
    if (this._closeUpShyActive) {
      goals.BRW_Sorrow = Math.max(goals.BRW_Sorrow || 0, 0.50);
      goals.MTH_Down = Math.max(goals.MTH_Down || 0, 0.25);
    }

    const tracked = [
      "HA_Fung1", "EyeExtra_On", "EYE_Extra",
      "MTH_Up", "MTH_Down", "MTH_Neutral", "MTH_O",
      "BRW_Fun", "BRW_Sorrow", "BRW_Angry", "BRW_Surprised",
      "EYE_Joy_L", "EYE_Joy_R", "EYE_Close", "EYE_Close_R",
    ];
    for (const mName of tracked) {
      const idx = this.faceMorphIndex[mName];
      if (idx === undefined) continue;
      const goal = Math.min(1, Math.max(0, goals[mName] || 0));
      const prev = this._currentMicro[mName] || 0;
      const next = prev + (goal - prev) * alpha;
      this._currentMicro[mName] = next;
      for (const mesh of this.faceMeshes) {
        if (mesh.morphTargetInfluences && idx < mesh.morphTargetInfluences.length) {
          mesh.morphTargetInfluences[idx] = Math.max(mesh.morphTargetInfluences[idx] || 0, next);
        }
      }
    }
  }

  update(dt) {
    if (!this.vrm) return;

    // Close-up camera proximity shyness reflex (< 0.78m from face)
    const headNode = this.vrm.humanoid?.getRawBoneNode("head");
    if (headNode) {
      const headWorld = new THREE.Vector3();
      headNode.getWorldPosition(headWorld);
      this._closeUpShyActive = this.camera.position.distanceTo(headWorld) < 0.78;
      if (this._closeUpCooldown > 0) this._closeUpCooldown -= dt;
      if (this._closeUpShyActive && this._closeUpCooldown <= 0) {
        this._closeUpCooldown = 12.0;
        this.reactions?.triggerReactiveEmotion("shy", 2.6);
      }
    }

    // 1. Step AnimationMixer cleanly (resets normalized pose -> writes `.vrma` frame)
    this.anim.updateMixer(dt);

    // 2. Step Interaction & Emotion/Autonomous Living Controller
    this.interaction.update(dt);
    const isSpeaking = this.audioLipsync.update(dt);
    this.reactions.update(dt, {
      pointerNdc: this.pointerTrackingEnabled ? this._pointerNdc : null,
      isSpeaking,
      locomotionMode: this.anim.locomotionMode,
      manualPossessionActive: Boolean(this._activeHandleDrag) || Boolean(this.possession.enabled && this.possession.hasCustomPose()),
    });

    // 3. Post-Mixer Animated Self-Collision Sanitizer (smooth mocap-preserving push, zero pole/wrist snaps!)
    this.anim.sanitizeAnimatedPose(this.possession, this.collision, dt);

    // 4. Analytic Hinge+Pole+Twist IK, 12 Contact Poses, 30-Finger Articulation, Breathing & Recoil!
    this.possession.updateNormalizedBeforeVrm(
      dt,
      Boolean(this._activeHandleDrag),
      this.anim.currentClipHasFingerTracks()
    );

    // 5. Hair & Multi-Fabric Cloth/Lingerie Physics pre-update (with locomotion windstream & stride cadence!)
    const activeLoco = this.anim.currentClipId || this.anim.locomotionMode || "idle";
    this.hairPhysics.updateBeforeVrm(dt, this.collision.garmentMargins, {
      locomotionMode: activeLoco,
    });
    this.clothPhysics.updateBeforeVrm(dt, {
      proportions: this.possession.proportions,
      equippedItems: this.wardrobe.equipped,
      locomotionMode: activeLoco,
      dressVrm: this.wardrobe.dressVrm,
    });

    // 6. Step VRM Humanoid, LookAt, ExpressionManager & 87 VRMSpringBone chains with sub-stepped real-time dt!
    const physSteps = dt > 1 / 48 ? 2 : 1;
    const subPhysDt = this.clothPhysics.clampPhysicsDelta(dt / physSteps);
    this.vrm.update(subPhysDt);
    if (physSteps > 1 && this.vrm.springBoneManager) {
      this.vrm.springBoneManager.update(subPhysDt);
    }

    // 7. Post-VRM 41-morph micro-expressions, proportion sculpt scales & locomotion-coupled soft-body bust springs
    this._applyDirect41FaceMorphs(dt);
    const grabSide =
      this._activeHandleDrag?.entry?.def?.id === "bustLeft"
        ? "left"
        : this._activeHandleDrag?.entry?.def?.id === "bustRight"
          ? "right"
          : null;
    this.possession.updateAfterVrm(dt, this.camera, grabSide, {
      equippedItems: this.wardrobe.equipped,
      locomotionMode: activeLoco,
    });

    // 8. Companion 3D Gothic Evening Dress sync
    this.wardrobe.updateCompanionGarments(dt, this.possession.proportions);

    // 9. `Ai_Panties_PoseEase` morph — ease the shell out of the thigh sandwich / hip crest in deep poses
    this._updatePantyPoseEase(activeLoco);

    // 10. Camera glide / turntable + controls + render
    if (this._camGoalPos && this._camGoalTarget) {
      const k = 1 - Math.exp(-6.5 * dt);
      this.camera.position.lerp(this._camGoalPos, k);
      this.controls.target.lerp(this._camGoalTarget, k);
      if (this._camGoalFov && Math.abs(this.camera.fov - this._camGoalFov) > 0.05) {
        this.camera.fov += (this._camGoalFov - this.camera.fov) * k;
        this.camera.updateProjectionMatrix();
      }
      if (this.camera.position.distanceTo(this._camGoalPos) < 0.008) {
        this._camGoalPos = null;
        this._camGoalTarget = null;
        this._camGoalFov = null;
      }
    } else if (this.autoTurntable) {
      const offset = this.camera.position.clone().sub(this.controls.target);
      offset.applyAxisAngle(new THREE.Vector3(0, 1, 0), dt * 0.55);
      this.camera.position.copy(this.controls.target).add(offset);
    }

    this.controls.update();
    this._updateButterfliesAndHearts(dt);
    if (this.xrayEnabled) this._updateXrayOverlay();
    this.renderer.render(this.scene, this.camera);
  }

  resize() {
    if (!this.container || this._disposed) return;
    const w = Math.max(this.container.clientWidth || 800, 200);
    const h = Math.max(this.container.clientHeight || 600, 200);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  getAzimuthDegrees() {
    const dx = this.camera.position.x - this.controls.target.x;
    const dz = this.camera.position.z - this.controls.target.z;
    let deg = Math.round((Math.atan2(dx, dz) * 180) / Math.PI);
    if (deg < 0) deg += 360;
    return deg;
  }

  /** Resolve (once) the panty SkinnedMesh and ease `Ai_Panties_PoseEase` toward the
   * measured locomotion target; non-regressing sit/spin are intentionally left at baseline. */
  _updatePantyPoseEase(locomotionMode) {
    if (this._pantyPoseEaseMesh === undefined) {
      this._pantyPoseEaseMesh = null;
      this.vrm.scene.traverse((o) => {
        if (this._pantyPoseEaseMesh || !o.isMesh) return;
        const matName = Array.isArray(o.material) ? o.material[0]?.name : o.material?.name;
        if (matName === "M_Ai_Panties_3D") this._pantyPoseEaseMesh = o;
      });
    }
    const mesh = this._pantyPoseEaseMesh;
    const inf = mesh?.morphTargetInfluences;
    if (!mesh || !inf || !inf.length) return;
    const target = PANTY_POSE_EASE_BY_LOCOMOTION[locomotionMode] ?? 0.2;
    inf[0] += (target - inf[0]) * 0.18;
  }

  getDiagnostics() {
    const boneCount = this.vrm?.humanoid ? Object.keys(this.vrm.humanoid.humanBones).length : 0;
    const exprCount = this.vrm?.expressionManager
      ? Object.keys(this.vrm.expressionManager.expressionMap).length
      : 0;
    return {
      mode: "vrm3d_v11",
      title: this.vrm?.meta?.title || "Аи (3D VRM v11.0)",
      qualityTier: this.qualityTier,
      humanoidBones: boneCount,
      springJoints: this.vrm?.springBoneManager?.joints?.size || 0,
      dressSpringJoints: this.wardrobe?.dressVrm?.springBoneManager?.joints?.size || 0,
      faceMorphs: Object.keys(this.faceMorphIndex).length,
      expressions: exprCount,
      loadedClips: this.anim?.clips?.size || 0,
      currentClip: this.anim?.currentClipId || null,
      locomotion: this.anim?.locomotionMode || "idle",
      activeContactPose: this.possession?.activeContactPose || null,
      possessionEnabled: Boolean(this.possession?.enabled),
      wardrobe: this.getWardrobeState(),
    };
  }

  dispose() {
    this._disposed = true;
    // Do not leave hair springs detached from the VRM if the viewport is torn down mid-spin.
    this.hairPhysics?._setSpinPoseHairLock(false);
    cancelAnimationFrame(this._raf);
    this._resizeObserver?.disconnect();
    this.controls?.dispose();
    this.renderer?.dispose();
  }
}
