/**
 * VrmCharacterViewport v10.0 — Living 3D WebGL VRM Character Engine for Аи (`Ai`)
 *
 * Capabilities:
 *   - Canonical 3D Anime Female Mesh (`Ai_Canonical_3D.vrm`) + Companion 3D Gothic Dress Module (`Ai_Gothic_Dress_3D.vrm`)
 *   - 4 Live-Swappable 3D Body / Lingerie / Legwear Skins (`gothic_lace`, `crimson_garter`, `white_lace`, `bare_anatomy`)
 *   - Full 3D Body Possession & Puppeteering (`BodyPossessionController`: 16 interactive 3D joint handles,
 *     4-limb world-space CCD IK with clavicle coupling, spine/head/pelvis FK + 3D crouch, 30-bone finger gestures,
 *     live 3D body proportion sculpting, turbulent 3D wind, and dual soft-body breast spring physics)
 *   - 41-Morph Direct Facial Micro-Expression Driver (`Face.baked`: fangs `HA_Fung1`, starry eyes `EyeExtra_On`,
 *     smirk `MTH_Up`, pout `MTH_Down`, independent brows `BRW_*`, eye micro-saccades & close-up camera shyness reflex)
 *   - 20 MIT-licensed 3D `.vrma` animations + 9 anatomical 3D touch/poke/caress zones with physical recoil
 */

import * as THREE from "../vendor/three.module.min.js";
import { OrbitControls } from "../vendor/OrbitControls.js";
import { GLTFLoader } from "../vendor/GLTFLoader.js";
import { VRMLoaderPlugin, VRMUtils } from "../vendor/three-vrm.module.min.js";
import {
  VRMAnimationLoaderPlugin,
  VRMLookAtQuaternionProxy,
  createVRMAnimationClip,
} from "../vendor/three-vrm-animation.module.min.js";
import { BodyPossessionController, HAND_GESTURES_3D } from "./body-possession-ik.js";

const DEFAULT_VRM_URL = "./assets/vrm/Ai_Canonical_3D.vrm";
const GOTHIC_DRESS_MODULE_URL = "./assets/vrm/garments/Ai_Gothic_Dress_3D.vrm";

export const BODY_SKIN_URLS = {
  gothic_lace: null, // Embedded canonical 2048x2048 texture inside `Ai_Canonical_3D.vrm`
  crimson_garter: "./assets/vrm/textures/body_crimson_garter.png",
  white_lace: "./assets/vrm/textures/body_white_lace.png",
  bare_anatomy: "./assets/vrm/textures/body_bare_anatomy.png",
};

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

/** Camera presets in real 3D meters (`y = 0` floor, `y ~ 1.56m` top of head). */
export const CAMERA_PRESETS_3D = {
  full: { pos: [0.0, 1.02, 2.55], target: [0.0, 0.86, 0.0], fov: 32 },
  front: { pos: [0.0, 1.02, 2.55], target: [0.0, 0.86, 0.0], fov: 32 },
  three_quarter: { pos: [1.38, 1.06, 2.15], target: [0.0, 0.88, 0.0], fov: 32 },
  q34: { pos: [1.38, 1.06, 2.15], target: [0.0, 0.88, 0.0], fov: 32 },
  right: { pos: [2.52, 0.98, 0.08], target: [0.0, 0.86, 0.0], fov: 32 },
  side_r: { pos: [2.52, 0.98, 0.08], target: [0.0, 0.86, 0.0], fov: 32 },
  left: { pos: [-2.52, 0.98, 0.08], target: [0.0, 0.86, 0.0], fov: 32 },
  side_l: { pos: [-2.52, 0.98, 0.08], target: [0.0, 0.86, 0.0], fov: 32 },
  back: { pos: [0.0, 1.04, -2.55], target: [0.0, 0.88, 0.0], fov: 32 },
  top: { pos: [0.0, 2.85, 1.15], target: [0.0, 0.92, 0.0], fov: 34 },
  bottom: { pos: [0.0, 0.28, 2.25], target: [0.0, 0.94, 0.0], fov: 34 },
  bust: { pos: [0.0, 1.30, 1.18], target: [0.0, 1.24, 0.0], fov: 28 },
  portrait: { pos: [0.0, 1.30, 1.18], target: [0.0, 1.24, 0.0], fov: 28 },
  face: { pos: [0.0, 1.40, 0.68], target: [0.0, 1.37, 0.0], fov: 25 },
};

/** Maps Studio Emotion IDs -> VRM 3D morphs + 41-morph micro-details + optional body clip. */
export const EMOTION_3D_MAP = {
  neutral: { weights: {}, micro: { MTH_Neutral: 0.15 }, clip: null },
  smile: { weights: { relaxed: 0.78, happy: 0.18 }, micro: { MTH_Up: 0.35, BRW_Fun: 0.35 }, clip: null },
  warm_smile: { weights: { relaxed: 0.82, happy: 0.20 }, micro: { MTH_Up: 0.38, BRW_Fun: 0.40 }, clip: null },
  happy: { weights: { happy: 0.95 }, micro: { EyeExtra_On: 0.65, HA_Fung1: 0.30 }, clip: "clapping" },
  laugh: { weights: { happy: 1.0, aa: 0.35 }, micro: { HA_Fung1: 0.55, EyeExtra_On: 0.85 }, clip: "clapping" },
  shy: { weights: { relaxed: 0.45, sad: 0.28 }, micro: { BRW_Sorrow: 0.65, MTH_Down: 0.32 }, clip: "shy" },
  shy_blush: { weights: { relaxed: 0.48, sad: 0.28 }, micro: { BRW_Sorrow: 0.72, MTH_Down: 0.38, EYE_Joy_L: 0.22, EYE_Joy_R: 0.22 }, clip: "shy" },
  curious: { weights: { Surprised: 0.42, relaxed: 0.22 }, micro: { BRW_Surprised: 0.55, MTH_Up: 0.28, EyeExtra_On: 0.45 }, clip: "thinking" },
  wink: { weights: { blinkRight: 1.0, relaxed: 0.45 }, micro: { MTH_Up: 0.55, HA_Fung1: 0.48, BRW_Fun: 0.60 }, clip: "v_sign", lockBlink: true },
  surprised: { weights: { Surprised: 0.95 }, micro: { EyeExtra_On: 0.75 }, clip: "surprised" },
  angry: { weights: { angry: 0.92 }, micro: { MTH_Down: 0.55, HA_Fung1: 0.45 }, clip: "angry" },
  annoyed: { weights: { angry: 0.58 }, micro: { BRW_Angry: 0.65, MTH_Down: 0.62 }, clip: "angry" },
  sad: { weights: { sad: 0.92 }, micro: { BRW_Sorrow: 0.85, MTH_Down: 0.45 }, clip: "sad" },
  sleepy: { weights: { blink: 0.68, relaxed: 0.35 }, micro: { BRW_Sorrow: 0.30, MTH_O: 0.22 }, clip: "sleepy", lockBlink: true },
  proud: { weights: { relaxed: 0.72, happy: 0.24 }, micro: { MTH_Up: 0.68, BRW_Fun: 0.55, HA_Fung1: 0.38 }, clip: "catwalk_turn" },
};

/** Maps Studio Pose IDs -> looping or one-shot 3D `.vrma` motion clips. */
export const POSE_3D_MAP = {
  natural_idle: "idle",
  pose_idle: "idle",
  hand_on_hip: "look_around",
  pose_hip: "look_around",
  shy_demure: "shy",
  protective_cover: "shy",
  pose_demure: "shy",
  friendly_wave: "greeting",
  pose_wave: "greeting",
  morning_stretch: "stretch",
  pose_stretch: "stretch",
  confident_open: "v_sign",
  pose_confident: "thinking",
  pose_peace: "v_sign",
  sit_graceful: "sit",
  catwalk_model: "catwalk_turn",
};

/** 7 Live 3D Wardrobe Presets (including 3D Gothic Corset Dress module & 4 body/legwear skins!). */
export const WARDROBE_3D_PRESETS = {
  gothic_canon: {
    label: "Готик-рок (канон)",
    dressModule: false,
    bodySkin: "gothic_lace",
    slots: { top: true, choker: true, skirt: true, shoes: true, dress: false, heels: false },
    tints: {
      top: { color: "#ffeef4", shade: "#451426" },
      choker: { color: "#f6eef8", shade: "#3d162a" },
      skirt: { color: "#f5f2fa", shade: "#34283e" },
      shoes: { color: "#f4f0f8", shade: "#2c2235" },
    },
  },
  gothic_ballgown: {
    label: "Готическое платье (корсет 3D)",
    dressModule: true,
    bodySkin: "crimson_garter",
    slots: { top: false, choker: true, skirt: false, shoes: false, dress: true, heels: true },
    tints: {
      choker: { color: "#ffccd9", shade: "#4a0c24" },
      dress: { color: "#fff2f6", shade: "#420a1f" },
      heels: { color: "#ffeef4", shade: "#2b0816" },
    },
  },
  street_casual: {
    label: "Городской стрит",
    dressModule: false,
    bodySkin: "gothic_lace",
    slots: { top: true, choker: false, skirt: true, shoes: true, dress: false, heels: false },
    tints: {
      top: { color: "#a8b8e8", shade: "#262f52" },
      choker: { color: "#f6eef8", shade: "#3d162a" },
      skirt: { color: "#d8dce8", shade: "#2b3040" },
      shoes: { color: "#e8e8f0", shade: "#252630" },
    },
  },
  cozy_home: {
    label: "Домашний уют (чулки)",
    dressModule: false,
    bodySkin: "white_lace",
    slots: { top: true, choker: false, skirt: false, shoes: false, dress: false, heels: false },
    tints: {
      top: { color: "#ffd6e4", shade: "#7c3b54" },
      choker: { color: "#f6eef8", shade: "#3d162a" },
      skirt: { color: "#f5f2fa", shade: "#34283e" },
      shoes: { color: "#f4f0f8", shade: "#2c2235" },
    },
  },
  evening_crimson: {
    label: "Вечерний бордо (гартеры)",
    dressModule: false,
    bodySkin: "crimson_garter",
    slots: { top: true, choker: true, skirt: true, shoes: false, dress: false, heels: true },
    tints: {
      top: { color: "#ff7aa2", shade: "#5e0b28" },
      choker: { color: "#ff88ad", shade: "#520922" },
      skirt: { color: "#e85c86", shade: "#4a0c24" },
      heels: { color: "#ff9ab8", shade: "#3b0a1d" },
    },
  },
  base_lingerie: {
    label: "Кружевное бельё и гартеры",
    dressModule: false,
    bodySkin: "crimson_garter",
    slots: { top: false, choker: true, skirt: false, shoes: false, dress: false, heels: false },
    tints: {
      choker: { color: "#f6eef8", shade: "#3d162a" },
    },
  },
  pure_anatomy: {
    label: "Чистая 3D анатомия (босиком)",
    dressModule: false,
    bodySkin: "bare_anatomy",
    slots: { top: false, choker: false, skirt: false, shoes: false, dress: false, heels: false },
    tints: {},
  },
};

/** Humanoid parent-child bone pairs for live 3D X-Ray skeleton overlay (including hands!). */
const XRAY_BONE_PAIRS = [
  ["hips", "spine"],
  ["spine", "chest"],
  ["chest", "upperChest"],
  ["upperChest", "neck"],
  ["neck", "head"],
  ["upperChest", "leftShoulder"],
  ["leftShoulder", "leftUpperArm"],
  ["leftUpperArm", "leftLowerArm"],
  ["leftLowerArm", "leftHand"],
  ["leftHand", "leftMiddleProximal"],
  ["leftMiddleProximal", "leftMiddleDistal"],
  ["upperChest", "rightShoulder"],
  ["rightShoulder", "rightUpperArm"],
  ["rightUpperArm", "rightLowerArm"],
  ["rightLowerArm", "rightHand"],
  ["rightHand", "rightMiddleProximal"],
  ["rightMiddleProximal", "rightMiddleDistal"],
  ["hips", "leftUpperLeg"],
  ["leftUpperLeg", "leftLowerLeg"],
  ["leftLowerLeg", "leftFoot"],
  ["leftFoot", "leftToes"],
  ["hips", "rightUpperLeg"],
  ["rightUpperLeg", "rightLowerLeg"],
  ["rightLowerLeg", "rightFoot"],
  ["rightFoot", "rightToes"],
];

const HUMANOID_SYNC_BONES = [
  "hips", "spine", "chest", "upperChest", "neck", "head",
  "leftShoulder", "leftUpperArm", "leftLowerArm", "leftHand",
  "rightShoulder", "rightUpperArm", "rightLowerArm", "rightHand",
  "leftUpperLeg", "leftLowerLeg", "leftFoot", "leftToes",
  "rightUpperLeg", "rightLowerLeg", "rightFoot", "rightToes",
];

export class VrmCharacterViewport {
  constructor(container, options = {}) {
    this.container = container;
    this.vrmUrl = options.vrmUrl || DEFAULT_VRM_URL;
    this.onProgress = options.onProgress || null;
    this.onHitZone = options.onHitZone || null;
    this.onReady = options.onReady || null;
    this.onPoseChanged = options.onPoseChanged || null;

    this.scene = new THREE.Scene();

    const w = Math.max(container.clientWidth || 900, 320);
    const h = Math.max(container.clientHeight || 700, 320);
    this.camera = new THREE.PerspectiveCamera(32, w / h, 0.05, 30.0);
    this.camera.position.set(0.0, 1.02, 2.55);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: "high-performance",
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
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
    this.controls.maxDistance = 4.6;
    this.controls.minPolarAngle = 0.14;
    this.controls.maxPolarAngle = Math.PI * 0.88;
    this.controls.update();

    this._buildStageAndLighting();

    // 3D LookAt target + Organic Eye Micro-Saccades
    this.lookAtTarget = new THREE.Object3D();
    this.lookAtTarget.position.set(0.0, 1.38, 1.8);
    this.scene.add(this.lookAtTarget);
    this._desiredLookAt = new THREE.Vector3(0.0, 1.38, 1.8);
    this._saccadeOffset = new THREE.Vector3();
    this._saccadeTimer = 1.2;

    // Camera proximity shyness detector
    this._closeUpShyActive = false;
    this._closeUpCooldown = 0;

    // Smooth camera transition state
    this._camGoalPos = null;
    this._camGoalTarget = null;
    this._camGoalFov = null;
    this.autoTurntable = false;

    this.controls.addEventListener("start", () => {
      this._camGoalPos = null;
      this._camGoalTarget = null;
      this._camGoalFov = null;
    });

    // Loader with VRMLoaderPlugin + VRMAnimationLoaderPlugin
    this.loader = new GLTFLoader();
    this.loader.register((parser) => new VRMLoaderPlugin(parser));
    this.loader.register((parser) => new VRMAnimationLoaderPlugin(parser));
    this.texLoader = new THREE.TextureLoader();

    this.vrm = null;
    this.dressVrm = null;
    this._dressLoadPromise = null;
    this.possession = null;
    this.mixer = null;
    this.clips = new Map();
    this._clipPromises = new Map();
    this.currentAction = null;
    this.currentClipId = null;
    this.locomotionMode = "idle";
    this._idleTimer = 0;

    // Wardrobe 3D mesh references & body skin textures
    this.garmentMeshes = {
      top: [],
      choker: [],
      skirt: [],
      shoes: [],
      dress: [],
      heels: [],
    };
    this.slotState = {
      top: true,
      choker: true,
      skirt: true,
      shoes: true,
      dress: false,
      heels: false,
    };
    this.bodyMaterials = [];
    this._defaultBodyMap = null;
    this._bodySkinCache = new Map();
    this.currentBodySkin = "gothic_lace";
    this.currentPresetId = "gothic_canon";
    this.anatomyMode = false;
    this._savedSlotState = null;

    // Direct 41-morph Face.baked control
    this.faceMeshes = [];
    this.faceMorphIndex = {};
    this._emotionMicro = {};
    this._currentMicro = {};
    this.userFaceOverrides = {
      fangs: 0.0,
      starEyes: 0.0,
      smirkPout: 0.0, // -1 pout .. +1 smirk
      browMood: 0.0,  // -1 shy/worried .. +1 playful
      eyeSmile: 0.0,  // 0 .. 1
    };

    this.pointerTrackingEnabled = true;
    this.caressMode = false; // When true, dragging directly across her strokes/pats instead of orbiting camera!

    // Facial expression + auto-blink + speech viseme state
    this.emotionId = "neutral";
    this._targetExpr = {};
    this._currentExpr = {};
    this._lockBlink = false;
    this._blinkTimer = 2.4;
    this._blinkPhase = -1;
    this._speechOpen = 0;
    this._speechForm = 0;
    this._isSpeaking = false;

    // X-Ray 3D skeleton state
    this.xrayEnabled = false;
    this._xrayGroup = null;
    this._xrayPositions = null;
    this._xrayJointMeshes = [];

    // Raycast click/touch + 3D Body Possession Handle Drag state
    this._raycaster = new THREE.Raycaster();
    this._pointerDownPos = null;
    this._activeHandleDrag = null;
    this._caressStrokeAccum = 0;
    this._bindPointerInteraction();

    this._clock = new THREE.Clock();
    this._raf = 0;
    this._disposed = false;

    this._resizeObserver = new ResizeObserver(() => this.resize());
    this._resizeObserver.observe(container);
  }

  _buildStageAndLighting() {
    const ambient = new THREE.AmbientLight(0xf8f0fa, Math.PI * 0.36);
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
    const innerRingMat = new THREE.MeshBasicMaterial({
      color: 0xd81b56,
      transparent: true,
      opacity: 0.62,
      side: THREE.DoubleSide,
    });
    const innerRing = new THREE.Mesh(innerRingGeo, innerRingMat);
    innerRing.position.y = 0.002;
    stageGroup.add(innerRing);

    const outerRingGeo = new THREE.RingGeometry(0.93, 0.955, 64);
    outerRingGeo.rotateX(-Math.PI / 2);
    const outerRingMat = new THREE.MeshBasicMaterial({
      color: 0x7b2cbf,
      transparent: true,
      opacity: 0.38,
      side: THREE.DoubleSide,
    });
    const outerRing = new THREE.Mesh(outerRingGeo, outerRingMat);
    outerRing.position.y = 0.002;
    stageGroup.add(outerRing);

    this.scene.add(stageGroup);
    this.stageGroup = stageGroup;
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
    const dragPlane = new THREE.Plane().setFromNormalAndCoplanarPoint(
      camDir.clone().negate(),
      startPointWorld
    );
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

    dom.addEventListener("pointerdown", (ev) => {
      this._pointerDownPos = { x: ev.clientX, y: ev.clientY, time: performance.now() };
      if (!this.vrm || ev.button !== 0) return;

      const ndc = this._ndcFromEvent(ev);
      this._raycaster.setFromCamera(ndc, this.camera);

      // 1. Check 3D Body Possession Gizmo Handles first when Possession Mode is ON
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

      // 2. Shift + Drag anywhere on Аи's 3D body grabs the nearest 3D bone directly even without gizmos!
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

      // 3. Caress / Headpat Mode: dragging directly on her strokes her hair/cheeks without spinning camera
      if (this.caressMode) {
        const bodyHits = this._raycaster.intersectObject(this.vrm.scene, true);
        const meshHit = bodyHits.find((h) => h.object?.isMesh && h.object.visible);
        if (meshHit) {
          this.controls.enabled = false;
          this._caressActivePoint = meshHit.point.clone();
          this._caressStrokeAccum = 0;
        }
      }
    });

    dom.addEventListener("pointermove", (ev) => {
      const rect = dom.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const nx = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
      const ny = -(((ev.clientY - rect.top) / rect.height) * 2 - 1);

      if (this.pointerTrackingEnabled) {
        this._desiredLookAt.set(nx * 0.72, 1.36 + ny * 0.42, 1.75);
      }

      // Active 3D Body Possession Handle Drag!
      if (this._activeHandleDrag && this.possession) {
        const drag = this._activeHandleDrag;
        const def = drag.entry.def;
        const ndc = this._ndcFromEvent(ev);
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
          this.setEmotion("shy_blush");
        } else if (def.kind === "fk" && def.bone) {
          // Intuitive screen-to-3D FK rotation (`dx` -> yaw/roll, `dy` -> pitch)
          this.possession.addFkDelta(def.bone, dyPx * 0.0085, dxPx * 0.0095, -dxPx * 0.0045);
        }
        if (this.onPoseChanged) {
          this.onPoseChanged({ handleId: def.id, labelRu: def.labelRu, kind: def.kind });
        }
        return;
      }

      // Active Gentle Caress / Headpat Stroke!
      if (this.caressMode && this._caressActivePoint && this.possession) {
        this.possession.applyCaressStroke(nx, ny);
        this._caressStrokeAccum += Math.hypot(ev.movementX || 0, ev.movementY || 0);
        if (this._caressStrokeAccum > 75) {
          this._caressStrokeAccum = 0;
          const y = this._caressActivePoint.y;
          if (y >= 1.25) {
            this.setEmotion("warm_smile");
            this.userFaceOverrides.eyeSmile = 0.72;
            if (this.onHitZone) {
              this.onHitZone({
                zone: "head_caress",
                emotion: "warm_smile",
                clip: "idle",
                line: "Мрр... так тепло и спокойно, когда ты меня гладишь~ Не останавливайся...",
                point: this._caressActivePoint.clone(),
              });
            }
          } else {
            this.setEmotion("shy_blush");
            if (this.onHitZone) {
              this.onHitZone({
                zone: "body_caress",
                emotion: "shy_blush",
                clip: "shy",
                line: "А-ах... щекотно же! Твои прикосновения такие нежные...",
                point: this._caressActivePoint.clone(),
              });
            }
          }
        }
        return;
      }

      // Hover cursor feedback over 3D Gizmo spheres
      if (this.possession?.enabled) {
        const ndc = this._ndcFromEvent(ev);
        this._raycaster.setFromCamera(ndc, this.camera);
        const hits = this._raycaster.intersectObjects(
          this.possession.handleEntries.map((e) => e.mesh),
          false
        );
        dom.style.cursor = hits.length > 0 ? "grab" : "";
      }
    });

    const finishPointer = (ev) => {
      if (this._activeHandleDrag) {
        const def = this._activeHandleDrag.entry.def;
        if (def.kind === "soft_bust") {
          const side = def.id === "bustLeft" ? "left" : "right";
          this.possession?.releaseSoftBustPull(side);
          if (this.onHitZone) {
            this.onHitZone({
              zone: "chest_bust",
              emotion: "shy_blush",
              clip: "shy",
              line: "Э-эй!! Полегче с физикой... я же настоящая, а не манекен!",
              point: this._activeHandleDrag.lastWorld.clone(),
            });
          }
        }
        this._activeHandleDrag = null;
        this.controls.enabled = true;
        dom.style.cursor = "";
        this._pointerDownPos = null;
        return;
      }

      if (this._caressActivePoint) {
        this._caressActivePoint = null;
        this.userFaceOverrides.eyeSmile = 0.0;
        this.controls.enabled = true;
      }

      if (!this._pointerDownPos || !this.vrm || !ev) return;
      const dx = ev.clientX - this._pointerDownPos.x;
      const dy = ev.clientY - this._pointerDownPos.y;
      const dt = performance.now() - this._pointerDownPos.time;
      this._pointerDownPos = null;
      if (Math.hypot(dx, dy) > 6 || dt > 420) return;

      const ndc = this._ndcFromEvent(ev);
      this._raycaster.setFromCamera(ndc, this.camera);
      const targets = [this.vrm.scene];
      if (this.dressVrm?.scene?.visible) targets.push(this.dressVrm.scene);
      const hits = this._raycaster.intersectObjects(targets, true);
      const meshHit = hits.find((h) => h.object?.isMesh && h.object.visible);
      if (meshHit) {
        this._handle3DCharacterTouch(meshHit.point);
      }
    };

    dom.addEventListener("pointerup", finishPointer);
    dom.addEventListener("pointercancel", finishPointer);
  }

  /** 9 Distinct Anatomical 3D Touch Zones + Physical 3D Recoil Impulse! */
  _handle3DCharacterTouch(worldPoint) {
    const y = worldPoint.y;
    const absX = Math.abs(worldPoint.x);
    let zone = "waist_torso";
    let emotion = "warm_smile";
    let clip = null;
    let line = "Мм? Ты рассматриваешь меня в 3D со всех сторон~";

    if (y >= 1.44) {
      zone = "head_pat";
      emotion = "happy";
      clip = "clapping";
      line = "Хе-хе, осторожнее с причёской... но когда гладят по голове — я таю~";
    } else if (y >= 1.31) {
      zone = "face_cheek";
      emotion = "shy_blush";
      clip = "shy";
      line = "Эй! Щёчки тёплые, правда?.. Не тыкай так внезапно!";
    } else if (y >= 1.23 && absX < 0.14) {
      zone = "neck_collarbone";
      emotion = "surprised";
      clip = "shy";
      line = "Ах! Шея и ключицы — самое щекотное место... мурашки побежали!";
    } else if (absX >= 0.22 && y >= 0.72 && y <= 1.24) {
      zone = "hand_touch";
      emotion = "warm_smile";
      clip = "greeting";
      line = "Возьмёшь меня за руку? Включи режим «Обладание 3D» — можешь двигать мои ладони как хочешь!";
    } else if (y >= 1.05 && absX < 0.19 && worldPoint.z >= -0.02) {
      zone = "chest_bust";
      emotion = "shy_blush";
      clip = "shy";
      line = "Э-эй!! Куда это ты нажимаешь?! Сердце сейчас выпрыгнет...";
    } else if (y >= 1.12) {
      zone = "shoulders_chest";
      emotion = "curious";
      clip = "look_around";
      line = "Плечи устали? Давай разомнёмся вместе!";
    } else if (y >= 0.88) {
      zone = "waist_stomach";
      emotion = "laugh";
      clip = "shy";
      line = "Хи-хи, ай! На талии я ужасно боюсь щекотки!";
    } else if (y >= 0.66) {
      zone = "hips_skirt";
      emotion = "annoyed";
      clip = "angry";
      line = "Хмф! Полегче с бёдрами и юбкой — я всё чувствую!";
    } else if (y >= 0.18) {
      zone = "legs_thighs";
      emotion = "shy_blush";
      clip = "catwalk_turn";
      line = "Нравятся мои чулки и ножки? Можешь переключать их в гардеробе~";
    } else {
      zone = "feet_shoes";
      emotion = "proud";
      clip = "spin_dance";
      line = "Как тебе моя походка? Давай покружимся на сцене!";
    }

    // Inject real physical 3D spring recoil into her skeleton & bust!
    if (this.possession) {
      const hitDir = worldPoint.clone().sub(this.camera.position).normalize();
      this.possession.applyPhysicalTouchImpulse(zone, hitDir, 1.0);
    }

    this.setEmotion(emotion);
    if (clip && (!this.possession || !this.possession.hasCustomPose())) {
      this.playOneShotClip(clip);
    }
    if (this.onHitZone) {
      this.onHitZone({ zone, emotion, clip: clip || this.currentClipId, line, point: worldPoint.clone() });
    }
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
    if (!vrm) {
      throw new Error("Loaded GLB does not contain VRM extension data.");
    }

    VRMUtils.removeUnnecessaryVertices(gltf.scene);
    VRMUtils.combineSkeletons(gltf.scene);
    VRMUtils.rotateVRM0(vrm);

    if (vrm.lookAt) {
      vrm.lookAt.target = this.lookAtTarget;
      const lookAtProxy = new VRMLookAtQuaternionProxy(vrm.lookAt);
      lookAtProxy.name = "lookAtQuaternionProxy";
      vrm.scene.add(lookAtProxy);
    }

    // Classify 3D garment meshes, Body skin materials, and 41-morph Face.baked meshes
    vrm.scene.traverse((obj) => {
      if (!obj.isMesh) return;
      obj.frustumCulled = false;
      obj.castShadow = true;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      const matNames = mats.map((m) => m?.name || "").join(" ");

      if (matNames.includes("Tops_")) {
        this.garmentMeshes.top.push(obj);
      } else if (matNames.includes("AccessoryNeck_")) {
        this.garmentMeshes.choker.push(obj);
      } else if (matNames.includes("Bottoms_")) {
        this.garmentMeshes.skirt.push(obj);
      } else if (matNames.includes("Shoes_")) {
        this.garmentMeshes.shoes.push(obj);
      } else if (matNames.includes("Body_00_SKIN")) {
        for (const m of mats) {
          if (m && !m.name?.includes("(Outline)")) {
            this.bodyMaterials.push(m);
            if (!this._defaultBodyMap && m.map) {
              this._defaultBodyMap = m.map;
              this._bodySkinCache.set("gothic_lace", m.map);
            }
          }
        }
      }

      if (obj.morphTargetDictionary && Object.keys(obj.morphTargetDictionary).length >= 30) {
        this.faceMeshes.push(obj);
        this.faceMorphIndex = { ...obj.morphTargetDictionary };
      } else if (
        obj.morphTargetInfluences &&
        obj.morphTargetInfluences.length >= 41 &&
        obj.geometry?.userData?.targetNames
      ) {
        this.faceMeshes.push(obj);
        obj.geometry.userData.targetNames.forEach((n, idx) => {
          this.faceMorphIndex[n] = idx;
        });
      } else if (obj.name.startsWith("Face") && obj.morphTargetInfluences?.length >= 41) {
        this.faceMeshes.push(obj);
        // Canonical VRoid 41 morph target table verified in `Ai_Canonical_3D.vrm`
        const CANON_41 = [
          "ALL_Angry", "ALL_Fun", "ALL_Joy", "ALL_Sorrow", "ALL_Surprised",
          "BRW_Angry", "BRW_Fun", "BRW_Joy", "BRW_Sorrow", "BRW_Surprised",
          "EYE_Natural", "EYE_Angry", "EYE_Close", "EYE_Close_R", "EYE_Close_L",
          "EYE_Joy", "EYE_Joy_R", "EYE_Joy_L", "EYE_Sorrow", "EYE_Surprised", "EYE_Extra",
          "MTH_Up", "MTH_Down", "MTH_Angry", "MTH_Neutral", "MTH_Fun", "MTH_Joy", "MTH_Sorrow", "MTH_Surprised",
          "MTH_A", "MTH_I", "MTH_U", "MTH_E", "MTH_O",
          "HA_Fung1", "HA_Fung1_Low", "HA_Fung1_Up", "HA_Fung2", "HA_Fung2_Low", "HA_Fung2_Up",
          "EyeExtra_On",
        ];
        CANON_41.forEach((n, idx) => {
          this.faceMorphIndex[n] = idx;
        });
      }
    });

    this.vrm = vrm;
    this.scene.add(vrm.scene);

    // Initialize Full 3D Body Possession, IK/FK, 30-Finger & Soft-Body Physics Controller!
    this.possession = new BodyPossessionController(vrm, this.scene);

    this.mixer = new THREE.AnimationMixer(vrm.scene);
    this.mixer.addEventListener("finished", (ev) => {
      if (ev.action === this.currentAction) {
        this._playLoopingLocomotion(this.locomotionMode);
      }
    });

    this._buildXraySkeletonOverlay();
    this.applyWardrobePreset("gothic_canon");

    await this.ensureClipLoaded("idle");
    this._playLoopingLocomotion("idle");

    // Preload companion 3D Gothic Dress VRM + remaining 19 `.vrma` clips in background
    this._preloadAllClipsInBackground();
    this.ensureGothicDressModuleLoaded();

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

  /** Load stripped `1.83 MB` companion 3D Gothic Corset Dress + Cross-Strap Heels VRM module. */
  async ensureGothicDressModuleLoaded() {
    if (this.dressVrm) return this.dressVrm;
    if (this._dressLoadPromise) return this._dressLoadPromise;

    this._dressLoadPromise = this.loader
      .loadAsync(GOTHIC_DRESS_MODULE_URL)
      .then((dgltf) => {
        const dvrm = dgltf.userData?.vrm;
        if (!dvrm || this._disposed) return null;
        VRMUtils.removeUnnecessaryVertices(dgltf.scene);
        VRMUtils.combineSkeletons(dgltf.scene);
        VRMUtils.rotateVRM0(dvrm);

        dvrm.scene.traverse((obj) => {
          if (!obj.isMesh) return;
          obj.frustumCulled = false;
          obj.castShadow = true;
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          const matNames = mats.map((m) => m?.name || "").join(" ");
          if (matNames.includes("Tops_")) {
            this.garmentMeshes.dress.push(obj);
            obj.visible = Boolean(this.slotState.dress);
          } else if (matNames.includes("Shoes_")) {
            this.garmentMeshes.heels.push(obj);
            obj.visible = Boolean(this.slotState.heels);
          }
        });

        this.dressVrm = dvrm;
        this.scene.add(dvrm.scene);
        // Re-apply current wardrobe preset tints if dress or heels are active
        if (this.slotState.dress || this.slotState.heels) {
          this._applyTintsForCurrentPreset();
        }
        return dvrm;
      })
      .catch((err) => {
        console.warn("[VRM3D] Companion Gothic Dress module failed to load:", err);
        return null;
      });

    return this._dressLoadPromise;
  }

  /** Synchronize companion `dressVrm` humanoid skeleton, proportions & 30 spring-bone physics joints! */
  _syncCompanionDressVrm(dt) {
    if (!this.dressVrm || !this.vrm) return;
    const anyVisible = this.slotState.dress || this.slotState.heels;
    this.dressVrm.scene.visible = anyVisible;
    if (!anyVisible) return;

    const srcHum = this.vrm.humanoid;
    const dstHum = this.dressVrm.humanoid;
    if (srcHum && dstHum) {
      for (const bName of HUMANOID_SYNC_BONES) {
        const sNode = srcHum.getNormalizedBoneNode(bName);
        const dNode = dstHum.getNormalizedBoneNode(bName);
        if (sNode && dNode) {
          dNode.quaternion.copy(sNode.quaternion);
          if (bName === "hips") {
            dNode.position.copy(sNode.position);
          }
        }
      }
    }

    // Apply turbulent 3D wind to the 30 puff-sleeve & 3-link flared gothic skirt joints!
    if (this.dressVrm.springBoneManager?.joints && this.possession) {
      const t = this.possession._time;
      const w = this.possession.windStrength;
      const gx = (Math.sin(t * 1.7) * 0.65 + Math.sin(t * 4.1) * 0.35) * w;
      const gz = (Math.cos(t * 1.3) * 0.45 + 0.25) * w;
      for (const joint of this.dressVrm.springBoneManager.joints) {
        joint.settings.gravityPower = Math.min(0.42, Math.max(0.06, Math.hypot(gx, 0.08, gz) * 0.3));
        joint.settings.gravityDir.set(gx, -0.35, gz).normalize();
      }
    }

    this.dressVrm.update(dt);

    // Sync bust & body proportion sculpt onto dress raw skeleton too!
    if (this.possession) {
      const { bustScale, hipScale, waistScale, legScale } = this.possession.proportions;
      const safeHip = Math.max(0.8, hipScale);
      const safeWaist = Math.max(0.8, waistScale);
      this.dressVrm.scene.traverse((obj) => {
        if (obj.name === "J_Sec_L_Bust1" || obj.name === "J_Sec_R_Bust1") {
          obj.scale.setScalar(bustScale);
        }
      });
      const dHips = dstHum?.getRawBoneNode("hips");
      const dSpine = dstHum?.getRawBoneNode("spine");
      const dChest = dstHum?.getRawBoneNode("chest");
      if (dHips) dHips.scale.set(safeHip, legScale, safeHip);
      if (dSpine) dSpine.scale.set(safeWaist / safeHip, 1.0 / Math.max(0.85, legScale), safeWaist / safeHip);
      if (dChest) dChest.scale.set(1 / safeWaist, 1.0, 1 / safeWaist);
      for (const lb of ["leftUpperLeg", "rightUpperLeg"]) {
        const lr = dstHum?.getRawBoneNode(lb);
        if (lr) lr.scale.set(1 / safeHip, 1.0, 1 / safeHip);
      }
    }
  }

  /** Swap 3D Body / Lingerie / Legwear MToon skin texture (`gothic_lace`, `crimson_garter`, `white_lace`, `bare_anatomy`). */
  async setBodySkin(skinId) {
    if (!(skinId in BODY_SKIN_URLS)) return this.currentBodySkin;
    this.currentBodySkin = skinId;

    let tex = this._bodySkinCache.get(skinId);
    if (!tex && BODY_SKIN_URLS[skinId]) {
      tex = await new Promise((resolve) => {
        this.texLoader.load(
          BODY_SKIN_URLS[skinId],
          (loaded) => {
            // Match GLTF VRM texture orientation (`flipY = false`, sRGB)
            loaded.flipY = false;
            loaded.colorSpace = THREE.SRGBColorSpace;
            loaded.needsUpdate = true;
            resolve(loaded);
          },
          undefined,
          () => resolve(this._defaultBodyMap)
        );
      });
      if (tex) this._bodySkinCache.set(skinId, tex);
    }

    if (tex) {
      for (const mat of this.bodyMaterials) {
        mat.map = tex;
        if ("shadeMultiplyTexture" in mat) {
          mat.shadeMultiplyTexture = tex;
        }
        mat.needsUpdate = true;
      }
    }
    return this.currentBodySkin;
  }

  async ensureClipLoaded(clipId) {
    if (!this.vrm) return null;
    if (this.clips.has(clipId)) return this.clips.get(clipId);
    if (this._clipPromises.has(clipId)) return this._clipPromises.get(clipId);

    const url = VRMA_CLIPS[clipId];
    if (!url) return null;

    const promise = this.loader
      .loadAsync(url)
      .then((agltf) => {
        const vrmAnim = agltf.userData?.vrmAnimations?.[0];
        if (!vrmAnim || !this.vrm) return null;
        const clip = createVRMAnimationClip(vrmAnim, this.vrm);
        clip.name = clipId;
        this.clips.set(clipId, clip);
        return clip;
      })
      .catch((err) => {
        console.warn(`[VRM3D] Failed to load VRMA '${clipId}':`, err);
        return null;
      })
      .finally(() => {
        this._clipPromises.delete(clipId);
      });

    this._clipPromises.set(clipId, promise);
    return promise;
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
        await this.ensureClipLoaded(id);
      }
    })();
  }

  async crossFadeToClip(clipId, { loop = true, fadeSec = 0.32, timeScale = 1.0 } = {}) {
    const clip = await this.ensureClipLoaded(clipId);
    if (!clip || !this.mixer) return false;

    const nextAction = this.mixer.clipAction(clip);
    nextAction.reset();
    nextAction.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, loop ? Infinity : 1);
    nextAction.clampWhenFinished = !loop;
    nextAction.timeScale = timeScale;
    nextAction.enabled = true;
    nextAction.setEffectiveWeight(1.0);

    if (this.currentAction && this.currentAction !== nextAction) {
      this.currentAction.crossFadeTo(nextAction, fadeSec, false);
    }
    nextAction.play();
    this.currentAction = nextAction;
    this.currentClipId = clipId;
    return true;
  }

  _playLoopingLocomotion(mode) {
    if (mode === "walk") {
      return this.crossFadeToClip("walk", { loop: true, fadeSec: 0.28, timeScale: 0.92 });
    }
    if (mode === "run") {
      return this.crossFadeToClip("run", { loop: true, fadeSec: 0.25, timeScale: 0.95 });
    }
    if (mode === "sit") {
      return this.crossFadeToClip("sit", { loop: true, fadeSec: 0.38, timeScale: 1.0 });
    }
    if (mode === "catwalk") {
      return this.crossFadeToClip("catwalk_turn", { loop: true, fadeSec: 0.32, timeScale: 0.95 });
    }
    if (mode === "spin" || mode === "dance" || mode === "spin_dance") {
      return this.crossFadeToClip("spin_dance", { loop: true, fadeSec: 0.30, timeScale: 0.92 });
    }
    return this.crossFadeToClip("idle", { loop: true, fadeSec: 0.38, timeScale: 1.0 });
  }

  setLocomotion(mode) {
    if (mode === "jump") {
      if (this.possession) this.possession._heartExcitement = Math.min(1, this.possession._heartExcitement + 0.45);
      this.playOneShotClip("jump");
      return;
    }
    if (mode === "wave" || mode === "greeting") {
      this.playOneShotClip("greeting");
      return;
    }
    if (mode === "catwalk_once") {
      this.playOneShotClip("catwalk_turn");
      return;
    }
    if (mode === "run" && this.possession) {
      this.possession._heartExcitement = Math.min(1, this.possession._heartExcitement + 0.55);
    }
    this.locomotionMode = mode || "idle";
    this._idleTimer = 0;
    this._playLoopingLocomotion(this.locomotionMode);
  }

  // --- New v10.0 Full Body Possession, Sculpt, Physics & Micro-Expression APIs ---

  setPossessionMode(enabled) {
    if (!this.possession) return false;
    return this.possession.setEnabled(enabled);
  }

  setPossessionHoldPose(hold) {
    if (!this.possession) return true;
    return this.possession.setHoldPose(hold);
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
    if (!this.possession) return "natural";
    return this.possession.setHandGesture(gestureId in HAND_GESTURES_3D ? gestureId : "natural");
  }

  setBodyProportions(props) {
    if (!this.possession) return {};
    return this.possession.setBodyProportions(props);
  }

  setPhysicsTuning({ windStrength, jiggleMultiplier, breathIntensity } = {}) {
    if (!this.possession) return;
    if (windStrength !== undefined) this.possession.windStrength = Math.max(0, Math.min(1.5, Number(windStrength)));
    if (jiggleMultiplier !== undefined) this.possession.jiggleMultiplier = Math.max(0.25, Math.min(2.2, Number(jiggleMultiplier)));
    if (breathIntensity !== undefined) this.possession.breathIntensity = Math.max(0, Math.min(2.5, Number(breathIntensity)));
  }

  setFaceMicroOverride(key, value) {
    if (key in this.userFaceOverrides) {
      this.userFaceOverrides[key] = Number(value);
    }
  }

  // --- Existing Public Studio APIs ---

  triggerBlink() {
    this._blinkPhase = 0.01;
  }

  setPointerTracking(enabled) {
    this.pointerTrackingEnabled = Boolean(enabled);
    if (!this.pointerTrackingEnabled) {
      this._desiredLookAt.set(0.0, 1.38, 1.8);
    }
  }

  playOneShotClip(clipId) {
    return this.crossFadeToClip(clipId, { loop: false, fadeSec: 0.28, timeScale: 1.0 });
  }

  setPose(poseId) {
    const clipId = POSE_3D_MAP[poseId] || "idle";
    const oneShotPoses = new Set(["greeting", "stretch", "catwalk_turn"]);
    if (oneShotPoses.has(clipId)) {
      this.playOneShotClip(clipId);
    } else {
      this.locomotionMode = clipId === "sit" ? "sit" : "idle";
      this.crossFadeToClip(clipId, { loop: true, fadeSec: 0.36 });
    }
  }

  setEmotion(emotionId, { withBodyClip = false } = {}) {
    const def = EMOTION_3D_MAP[emotionId] || EMOTION_3D_MAP.neutral;
    this.emotionId = emotionId;
    this._targetExpr = { ...def.weights };
    this._emotionMicro = { ...(def.micro || {}) };
    this._lockBlink = Boolean(def.lockBlink);
    if (withBodyClip && def.clip && this.locomotionMode === "idle") {
      this.playOneShotClip(def.clip);
    }
  }

  setSpeechViseme(mouthOpen = 0, mouthForm = 0, isSpeaking = false) {
    this._speechOpen = Math.max(0, Math.min(1, mouthOpen));
    this._speechForm = Math.max(-1, Math.min(1, mouthForm));
    if (isSpeaking && !this._isSpeaking && this.locomotionMode === "idle") {
      this.crossFadeToClip("talking", { loop: true, fadeSec: 0.35 });
    } else if (!isSpeaking && this._isSpeaking && this.currentClipId === "talking") {
      this._playLoopingLocomotion(this.locomotionMode);
    }
    this._isSpeaking = isSpeaking;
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

  _applyTintsForCurrentPreset() {
    const preset = WARDROBE_3D_PRESETS[this.currentPresetId] || WARDROBE_3D_PRESETS.gothic_canon;
    for (const [slot, tint] of Object.entries(preset.tints || {})) {
      for (const mesh of this.garmentMeshes[slot] || []) {
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const mat of mats) {
          if (!mat || mat.name?.includes("(Outline)")) continue;
          if (mat.color) mat.color.set(tint.color);
          if (mat.shadeColorFactor) mat.shadeColorFactor.set(tint.shade);
        }
      }
    }
  }

  applyWardrobePreset(presetId) {
    const preset = WARDROBE_3D_PRESETS[presetId] || WARDROBE_3D_PRESETS.gothic_canon;
    this.currentPresetId = presetId in WARDROBE_3D_PRESETS ? presetId : "gothic_canon";
    this.anatomyMode = this.currentPresetId === "base_lingerie" || this.currentPresetId === "pure_anatomy";

    if (preset.slots.dress || preset.slots.heels) {
      this.ensureGothicDressModuleLoaded();
    }

    for (const [slot, vis] of Object.entries(preset.slots)) {
      this.slotState[slot] = Boolean(vis);
      for (const mesh of this.garmentMeshes[slot] || []) {
        mesh.visible = Boolean(vis);
      }
    }

    if (preset.bodySkin) {
      this.setBodySkin(preset.bodySkin);
    }
    this._applyTintsForCurrentPreset();
    return this.getWardrobeState();
  }

  setGarmentSlotVisible(slot, visible) {
    if (!(slot in this.garmentMeshes)) return;
    const vis = Boolean(visible);
    if ((slot === "dress" || slot === "heels") && vis) {
      this.ensureGothicDressModuleLoaded();
    }
    // Equipping the 3D Gothic Corset Dress automatically hides base top/skirt so meshes never overlap
    if (slot === "dress" && vis) {
      this.setGarmentSlotVisible("top", false);
      this.setGarmentSlotVisible("skirt", false);
    } else if ((slot === "top" || slot === "skirt") && vis && this.slotState.dress) {
      this.setGarmentSlotVisible("dress", false);
    }
    if (slot === "heels" && vis && this.slotState.shoes) {
      this.setGarmentSlotVisible("shoes", false);
    } else if (slot === "shoes" && vis && this.slotState.heels) {
      this.setGarmentSlotVisible("heels", false);
    }

    this.slotState[slot] = vis;
    for (const mesh of this.garmentMeshes[slot]) {
      mesh.visible = vis;
    }
  }

  toggleAnatomyMode(force) {
    const next = typeof force === "boolean" ? force : !this.anatomyMode;
    if (next) {
      this._savedSlotState = { ...this.slotState, presetId: this.currentPresetId };
      this.applyWardrobePreset("pure_anatomy");
    } else if (this._savedSlotState) {
      const prevPreset =
        this._savedSlotState.presetId === "pure_anatomy" || this._savedSlotState.presetId === "base_lingerie"
          ? "gothic_canon"
          : this._savedSlotState.presetId;
      this.applyWardrobePreset(prevPreset || "gothic_canon");
      this._savedSlotState = null;
    } else {
      this.applyWardrobePreset("gothic_canon");
    }
    this.anatomyMode = next;
    return this.anatomyMode;
  }

  getWardrobeState() {
    return {
      presetId: this.currentPresetId,
      bodySkin: this.currentBodySkin,
      anatomyMode: this.anatomyMode,
      slots: { ...this.slotState },
    };
  }

  _buildXraySkeletonOverlay() {
    if (!this.vrm) return;
    const group = new THREE.Group();
    group.name = "XRayHumanoidSkeleton3D";
    group.visible = false;

    const positions = new Float32Array(XRAY_BONE_PAIRS.length * 2 * 3);
    const lineGeo = new THREE.BufferGeometry();
    lineGeo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    const lineMat = new THREE.LineBasicMaterial({
      color: 0x38ef7d,
      depthTest: false,
      transparent: true,
      opacity: 0.92,
    });
    const lines = new THREE.LineSegments(lineGeo, lineMat);
    lines.renderOrder = 999;
    group.add(lines);

    const uniqueBones = new Set(XRAY_BONE_PAIRS.flat());
    const jointGeo = new THREE.SphereGeometry(0.015, 10, 10);
    const jointMat = new THREE.MeshBasicMaterial({
      color: 0xff3b7f,
      depthTest: false,
      transparent: true,
      opacity: 0.95,
    });
    this._xrayJointMeshes = [];
    for (const bName of uniqueBones) {
      const node = this.vrm.humanoid?.getNormalizedBoneNode(bName);
      if (!node) continue;
      const jm = new THREE.Mesh(jointGeo, jointMat);
      jm.renderOrder = 1000;
      group.add(jm);
      this._xrayJointMeshes.push({ boneName: bName, node, mesh: jm });
    }

    this.scene.add(group);
    this._xrayGroup = group;
    this._xrayLines = lines;
    this._xrayPositions = positions;
  }

  setXrayEnabled(enabled) {
    this.xrayEnabled = Boolean(enabled);
    if (this._xrayGroup) {
      this._xrayGroup.visible = this.xrayEnabled;
    }
    for (const root of [this.vrm?.scene, this.dressVrm?.scene]) {
      if (!root) continue;
      root.traverse((obj) => {
        if (!obj.isMesh) return;
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (!m) continue;
          if (this.xrayEnabled) {
            if (m.userData._origTransparent === undefined) {
              m.userData._origTransparent = m.transparent;
              m.userData._origOpacity = m.opacity;
            }
            m.transparent = true;
            m.opacity = m.name?.includes("(Outline)") ? 0.08 : 0.42;
          } else if (m.userData._origTransparent !== undefined) {
            m.transparent = m.userData._origTransparent;
            m.opacity = m.userData._origOpacity;
          }
        }
      });
    }
    return this.xrayEnabled;
  }

  _updateXrayOverlay() {
    if (!this.xrayEnabled || !this.vrm || !this._xrayPositions) return;
    const tmpA = new THREE.Vector3();
    const tmpB = new THREE.Vector3();
    let ptr = 0;
    for (const [bA, bB] of XRAY_BONE_PAIRS) {
      const nA = this.vrm.humanoid.getNormalizedBoneNode(bA);
      const nB = this.vrm.humanoid.getNormalizedBoneNode(bB);
      if (nA && nB) {
        nA.getWorldPosition(tmpA);
        nB.getWorldPosition(tmpB);
        this._xrayPositions[ptr++] = tmpA.x;
        this._xrayPositions[ptr++] = tmpA.y;
        this._xrayPositions[ptr++] = tmpA.z;
        this._xrayPositions[ptr++] = tmpB.x;
        this._xrayPositions[ptr++] = tmpB.y;
        this._xrayPositions[ptr++] = tmpB.z;
      } else {
        ptr += 6;
      }
    }
    this._xrayLines.geometry.attributes.position.needsUpdate = true;

    for (const item of this._xrayJointMeshes) {
      item.node.getWorldPosition(tmpA);
      item.mesh.position.copy(tmpA);
    }
  }

  _updateExpressionsAndBlink(dt) {
    const em = this.vrm?.expressionManager;
    if (!em) return;

    // 1. Standard VRM ExpressionManager weights
    const emotionKeys = ["happy", "relaxed", "angry", "sad", "Surprised", "blinkLeft", "blinkRight"];
    const alpha = 1 - Math.exp(-8.5 * dt);
    for (const key of emotionKeys) {
      const goal = this._targetExpr[key] || 0;
      const prev = this._currentExpr[key] || 0;
      const next = prev + (goal - prev) * alpha;
      this._currentExpr[key] = next;
      em.setValue(key, next);
    }

    // 2. Natural automatic blinking (with occasional double-blink for realistic life!)
    const happyWeight = this._currentExpr.happy || 0;
    if (this._lockBlink || happyWeight > 0.55) {
      em.setValue("blink", this._targetExpr.blink || 0);
      this._blinkPhase = -1;
    } else {
      if (this._blinkPhase < 0) {
        this._blinkTimer -= dt;
        if (this._blinkTimer <= 0) {
          this._blinkPhase = 0;
          // 18% chance of quick natural double-blink!
          this._blinkTimer = Math.random() < 0.18 ? 0.26 : 2.4 + Math.random() * 2.8;
        }
        em.setValue("blink", 0);
      } else {
        this._blinkPhase += dt / 0.14;
        if (this._blinkPhase >= 1) {
          this._blinkPhase = -1;
          em.setValue("blink", 0);
        } else {
          em.setValue("blink", Math.sin(this._blinkPhase * Math.PI));
        }
      }
    }

    // 3. Real 3D 5-vowel speech lip-sync (`aa`, `ih`, `ou`, `ee`, `oh`)
    const open = this._speechOpen;
    const form = this._speechForm;
    if (open > 0.02) {
      const aa = open * Math.max(0.25, 0.65 + 0.35 * form);
      const oh = open * Math.max(0, -form * 0.75);
      const ih = open * Math.max(0, form * 0.45) * (1 - open * 0.4);
      em.setValue("aa", Math.min(1, aa));
      em.setValue("oh", Math.min(1, oh));
      em.setValue("ih", Math.min(1, ih));
      em.setValue("ou", Math.min(1, open * 0.18));
    } else {
      em.setValue("aa", 0);
      em.setValue("oh", 0);
      em.setValue("ih", 0);
      em.setValue("ou", 0);
      em.setValue("ee", 0);
    }
  }

  /**
   * Apply 41-Morph Direct Facial Micro-Expressions (`Face.baked`) AFTER `vrm.update(dt)`
   * so fangs (`HA_Fung1`), starry eyes (`EyeExtra_On`), smirk (`MTH_Up`), pout (`MTH_Down`),
   * independent brows (`BRW_*`), and close-up camera shyness layer cleanly!
   */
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
    if (u.smirkPout > 0.02) {
      goals.MTH_Up = Math.max(goals.MTH_Up || 0, u.smirkPout);
    } else if (u.smirkPout < -0.02) {
      goals.MTH_Down = Math.max(goals.MTH_Down || 0, -u.smirkPout);
    }
    if (u.browMood > 0.02) {
      goals.BRW_Fun = Math.max(goals.BRW_Fun || 0, u.browMood);
    } else if (u.browMood < -0.02) {
      goals.BRW_Sorrow = Math.max(goals.BRW_Sorrow || 0, -u.browMood);
    }
    if (u.eyeSmile > 0.01) {
      goals.EYE_Joy_L = Math.max(goals.EYE_Joy_L || 0, u.eyeSmile);
      goals.EYE_Joy_R = Math.max(goals.EYE_Joy_R || 0, u.eyeSmile);
    }

    // Close-up camera shyness reflex (< 0.78m from her face!)
    if (this._closeUpShyActive) {
      goals.BRW_Sorrow = Math.max(goals.BRW_Sorrow || 0, 0.52);
      goals.MTH_Down = Math.max(goals.MTH_Down || 0, 0.28);
    }

    const trackedMorphs = [
      "HA_Fung1", "EyeExtra_On", "EYE_Extra",
      "MTH_Up", "MTH_Down", "MTH_Neutral", "MTH_O",
      "BRW_Fun", "BRW_Sorrow", "BRW_Angry", "BRW_Surprised",
      "EYE_Joy_L", "EYE_Joy_R",
    ];

    for (const mName of trackedMorphs) {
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
    // 1. Organic Eye Micro-Saccades + Camera Proximity Shyness Reflex
    this._saccadeTimer -= dt;
    if (this._saccadeTimer <= 0) {
      this._saccadeTimer = 0.85 + Math.random() * 1.95;
      const amp = this._closeUpShyActive ? 0.14 : 0.045;
      this._saccadeOffset.set(
        (Math.random() - 0.5) * amp,
        (Math.random() - 0.5) * amp * 0.7,
        0
      );
    }

    if (this.vrm) {
      const headNode = this.vrm.humanoid?.getRawBoneNode("head");
      if (headNode) {
        const headWorld = new THREE.Vector3();
        headNode.getWorldPosition(headWorld);
        const camDist = this.camera.position.distanceTo(headWorld);
        this._closeUpShyActive = camDist < 0.80;
        if (this._closeUpCooldown > 0) this._closeUpCooldown -= dt;
        if (this._closeUpShyActive && this._closeUpCooldown <= 0) {
          this._closeUpCooldown = 12.0;
          if (this.possession) this.possession._heartExcitement = Math.min(1, this.possession._heartExcitement + 0.35);
          if (this.onHitZone) {
            this.onHitZone({
              zone: "camera_closeup",
              emotion: "shy_blush",
              clip: this.currentClipId,
              line: "Э-эй... ты пододвинул камеру совсем близко к лицу! Мне же неловко...",
              point: headWorld,
            });
          }
        }
      }
    }

    const goalLook = this._desiredLookAt.clone().add(this._saccadeOffset);
    this.lookAtTarget.position.lerp(goalLook, 1 - Math.exp(-8.0 * dt));

    // 2. Occasional living idle variation (`idle` <-> `look_around`)
    if (
      this.locomotionMode === "idle" &&
      !this._isSpeaking &&
      (!this.possession || !this.possession.hasCustomPose())
    ) {
      this._idleTimer += dt;
      if (this._idleTimer > 11.5) {
        this._idleTimer = 0;
        const nextIdle = this.currentClipId === "idle" ? "look_around" : "idle";
        if (this.clips.has(nextIdle)) {
          this.crossFadeToClip(nextIdle, { loop: true, fadeSec: 0.55 });
        }
      }
    }

    // 3. Advance AnimationMixer BEFORE `possession` & `vrm.update(dt)`
    if (this.mixer) {
      this.mixer.update(dt);
    }

    // 4. Apply Full 3D Body Possession (IK, FK, 30-Finger Gestures, Breathing & Recoil) on Normalized Bones!
    if (this.possession) {
      this.possession.updateNormalizedBeforeVrm(dt, Boolean(this._activeHandleDrag));
    }

    // 5. Update 3D facial morphs, natural auto-blink & lip-sync BEFORE `vrm.update(dt)`
    this._updateExpressionsAndBlink(dt);

    // 6. Step VRM humanoid normalization, LookAt, ExpressionManager & VRMSpringBone physics
    if (this.vrm) {
      this.vrm.update(dt);
    }

    // 7. Apply post-VRM 41-morph micro-expressions, soft-body breast springs, turbulent 3D wind & gizmos!
    this._applyDirect41FaceMorphs(dt);
    if (this.possession) {
      const grabSide =
        this._activeHandleDrag?.entry?.def?.id === "bustLeft"
          ? "left"
          : this._activeHandleDrag?.entry?.def?.id === "bustRight"
            ? "right"
            : null;
      this.possession.updateAfterVrm(dt, this.camera, grabSide);
    }

    // 8. Synchronize & step companion 3D Gothic Corset Dress + Cross-Strap Heels VRM!
    this._syncCompanionDressVrm(dt);

    // 9. Camera preset smooth glide or 360° auto-turntable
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

    if (this.xrayEnabled) {
      this._updateXrayOverlay();
    }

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

  getDiagnostics() {
    const boneCount = this.vrm?.humanoid ? Object.keys(this.vrm.humanoid.humanBones).length : 0;
    const exprCount = this.vrm?.expressionManager
      ? Object.keys(this.vrm.expressionManager.expressionMap).length
      : 0;
    return {
      mode: "vrm3d_v10",
      title: this.vrm?.meta?.title || "Аи (3D VRM)",
      humanoidBones: boneCount,
      springJoints: this.vrm?.springBoneManager?.joints?.size || 0,
      dressSpringJoints: this.dressVrm?.springBoneManager?.joints?.size || 0,
      faceMorphs: Object.keys(this.faceMorphIndex).length,
      expressions: exprCount,
      loadedClips: this.clips.size,
      currentClip: this.currentClipId,
      locomotion: this.locomotionMode,
      possessionEnabled: Boolean(this.possession?.enabled),
      wardrobe: this.getWardrobeState(),
    };
  }

  dispose() {
    this._disposed = true;
    cancelAnimationFrame(this._raf);
    this._resizeObserver?.disconnect();
    this.controls?.dispose();
    this.renderer?.dispose();
  }
}
