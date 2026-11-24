/**
 * VrmCharacterViewport — True Real-Time 3D WebGL VRM Character Engine for Аи (`Ai`)
 *
 * Powered by Three.js r170 + `@pixiv/three-vrm@3.6.0` + `@pixiv/three-vrm-animation@3.6.0`:
 *   - Sculpted 3D Anime Female Mesh (`Ai_Canonical_3D.vrm`, CC0 base restyled to canonical Аи)
 *   - MToon cel-shading + crisp anime outlines + VRMSpringBone 3D hair & pleated skirt physics
 *   - 18 real motion-captured / keyframed 3D `.vrma` skeletal animations with smooth cross-fades
 *   - 3D cursor eye + head LookAt tracking, 15 facial morph targets, auto-blink & 5-vowel lip-sync
 *   - Modular 3D wardrobe toggling + 5 live MToon outfit presets + 3D X-Ray humanoid skeleton
 *   - Raycast 3D touch interaction zones (`head`, `face`, `shoulders`, `hands`, `torso`, `legs`)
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

const DEFAULT_VRM_URL = "./assets/vrm/Ai_Canonical_3D.vrm";

export const VRMA_CLIPS = {
  idle: "./assets/vrm/animations/idle.vrma",
  look_around: "./assets/vrm/animations/look_around.vrma",
  walk: "./assets/vrm/animations/walk.vrma",
  run: "./assets/vrm/animations/run.vrma",
  greeting: "./assets/vrm/animations/greeting.vrma",
  farewell: "./assets/vrm/animations/farewell.vrma",
  spin_dance: "./assets/vrm/animations/spin_dance.vrma",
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

/** Maps Studio Emotion IDs (`model/expressions.json`) -> VRM 3D morphs + optional body clip. */
export const EMOTION_3D_MAP = {
  neutral: { weights: {}, clip: null },
  smile: { weights: { relaxed: 0.82, happy: 0.20 }, clip: null },
  warm_smile: { weights: { relaxed: 0.82, happy: 0.20 }, clip: null },
  happy: { weights: { happy: 0.95 }, clip: "clapping" },
  laugh: { weights: { happy: 1.0, aa: 0.35 }, clip: "clapping" },
  shy: { weights: { relaxed: 0.65, sad: 0.25 }, clip: "shy" },
  shy_blush: { weights: { relaxed: 0.65, sad: 0.25 }, clip: "shy" },
  curious: { weights: { Surprised: 0.45, relaxed: 0.25 }, clip: "thinking" },
  wink: { weights: { blinkRight: 1.0, relaxed: 0.55 }, clip: "v_sign", lockBlink: true },
  surprised: { weights: { Surprised: 0.95 }, clip: "surprised" },
  angry: { weights: { angry: 0.95 }, clip: "angry" },
  annoyed: { weights: { angry: 0.68 }, clip: "angry" },
  sad: { weights: { sad: 0.92 }, clip: "sad" },
  sleepy: { weights: { blink: 0.68, relaxed: 0.35 }, clip: "sleepy", lockBlink: true },
  proud: { weights: { relaxed: 0.85, happy: 0.30 }, clip: "look_around" },
};

/** Maps Studio Pose IDs (`model/poses.json`) -> looping or one-shot 3D `.vrma` motion clips. */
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
};

/** 5 Live 3D Wardrobe Presets matching `model/wardrobe.json` IDs. */
export const WARDROBE_3D_PRESETS = {
  gothic_canon: {
    label: "Готик-рок (канон)",
    slots: { top: true, choker: true, skirt: true, shoes: true },
    tints: {
      top: { color: "#ffeef4", shade: "#451426" },
      choker: { color: "#f6eef8", shade: "#3d162a" },
      skirt: { color: "#f5f2fa", shade: "#34283e" },
      shoes: { color: "#f4f0f8", shade: "#2c2235" },
    },
  },
  street_casual: {
    label: "Городской стрит",
    slots: { top: true, choker: false, skirt: true, shoes: true },
    tints: {
      top: { color: "#a8b8e8", shade: "#262f52" },
      choker: { color: "#f6eef8", shade: "#3d162a" },
      skirt: { color: "#d8dce8", shade: "#2b3040" },
      shoes: { color: "#e8e8f0", shade: "#252630" },
    },
  },
  cozy_home: {
    label: "Домашний уют",
    slots: { top: true, choker: false, skirt: false, shoes: false },
    tints: {
      top: { color: "#ffd6e4", shade: "#7c3b54" },
      choker: { color: "#f6eef8", shade: "#3d162a" },
      skirt: { color: "#f5f2fa", shade: "#34283e" },
      shoes: { color: "#f4f0f8", shade: "#2c2235" },
    },
  },
  evening_crimson: {
    label: "Вечерний бордо",
    slots: { top: true, choker: true, skirt: true, shoes: true },
    tints: {
      top: { color: "#ff7aa2", shade: "#5e0b28" },
      choker: { color: "#ff88ad", shade: "#520922" },
      skirt: { color: "#e85c86", shade: "#4a0c24" },
      shoes: { color: "#ff9ab8", shade: "#3b0a1d" },
    },
  },
  base_lingerie: {
    label: "Анатомия в белье",
    slots: { top: false, choker: true, skirt: false, shoes: false },
    tints: {
      top: { color: "#ffeef4", shade: "#451426" },
      choker: { color: "#f6eef8", shade: "#3d162a" },
      skirt: { color: "#f5f2fa", shade: "#34283e" },
      shoes: { color: "#f4f0f8", shade: "#2c2235" },
    },
  },
};

/** Humanoid parent-child bone pairs for live 3D X-Ray skeleton overlay. */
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
  ["upperChest", "rightShoulder"],
  ["rightShoulder", "rightUpperArm"],
  ["rightUpperArm", "rightLowerArm"],
  ["rightLowerArm", "rightHand"],
  ["hips", "leftUpperLeg"],
  ["leftUpperLeg", "leftLowerLeg"],
  ["leftLowerLeg", "leftFoot"],
  ["leftFoot", "leftToes"],
  ["hips", "rightUpperLeg"],
  ["rightUpperLeg", "rightLowerLeg"],
  ["rightLowerLeg", "rightFoot"],
  ["rightFoot", "rightToes"],
];

export class VrmCharacterViewport {
  constructor(container, options = {}) {
    this.container = container;
    this.vrmUrl = options.vrmUrl || DEFAULT_VRM_URL;
    this.onProgress = options.onProgress || null;
    this.onHitZone = options.onHitZone || null;
    this.onReady = options.onReady || null;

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
    // MToon cel-shading expects direct sRGB output without filmic desaturation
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

    // 3D LookAt target in front of character (`+Z`)
    this.lookAtTarget = new THREE.Object3D();
    this.lookAtTarget.position.set(0.0, 1.38, 1.8);
    this.scene.add(this.lookAtTarget);
    this._desiredLookAt = new THREE.Vector3(0.0, 1.38, 1.8);

    // Smooth camera transition state
    this._camGoalPos = null;
    this._camGoalTarget = null;
    this._camGoalFov = null;
    this.autoTurntable = false;

    // Cancel camera glide when user grabs OrbitControls manually
    this.controls.addEventListener("start", () => {
      this._camGoalPos = null;
      this._camGoalTarget = null;
      this._camGoalFov = null;
    });

    // Loader with VRMLoaderPlugin + VRMAnimationLoaderPlugin
    this.loader = new GLTFLoader();
    this.loader.register((parser) => new VRMLoaderPlugin(parser));
    this.loader.register((parser) => new VRMAnimationLoaderPlugin(parser));

    this.vrm = null;
    this.mixer = null;
    this.clips = new Map();
    this._clipPromises = new Map();
    this.currentAction = null;
    this.currentClipId = null;
    this.locomotionMode = "idle";
    this._idleTimer = 0;

    // Wardrobe 3D mesh references & state
    this.garmentMeshes = { top: [], choker: [], skirt: [], shoes: [] };
    this.slotState = { top: true, choker: true, skirt: true, shoes: true };
    this.currentPresetId = "gothic_canon";
    this.anatomyMode = false;
    this._savedSlotState = null;

    this.pointerTrackingEnabled = true;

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

    // Raycast click/touch interaction (distinguish click from orbit drag)
    this._raycaster = new THREE.Raycaster();
    this._pointerDownPos = null;
    this._bindPointerInteraction();

    this._clock = new THREE.Clock();
    this._raf = 0;
    this._disposed = false;

    this._resizeObserver = new ResizeObserver(() => this.resize());
    this._resizeObserver.observe(container);
  }

  _buildStageAndLighting() {
    // Balanced MToon studio three-point lighting (Three.js r170 physical units)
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

    // Subtle gothic crimson-rose rim light from behind-left for 3D depth separation
    const rimLight = new THREE.DirectionalLight(0xff5c8a, Math.PI * 0.22);
    rimLight.position.set(-1.6, 1.75, -2.1);
    this.scene.add(rimLight);

    // Subtle studio stage pedestal at y = 0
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

  _bindPointerInteraction() {
    const dom = this.renderer.domElement;
    dom.addEventListener("pointerdown", (ev) => {
      this._pointerDownPos = { x: ev.clientX, y: ev.clientY, time: performance.now() };
    });

    dom.addEventListener("pointermove", (ev) => {
      if (!this.pointerTrackingEnabled) return;
      const rect = dom.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const nx = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
      const ny = -(((ev.clientY - rect.top) / rect.height) * 2 - 1);
      // Update 3D LookAt target in camera-relative horizontal/vertical arc
      this._desiredLookAt.set(nx * 0.72, 1.36 + ny * 0.42, 1.75);
    });

    dom.addEventListener("pointerup", (ev) => {
      if (!this._pointerDownPos || !this.vrm) return;
      const dx = ev.clientX - this._pointerDownPos.x;
      const dy = ev.clientY - this._pointerDownPos.y;
      const dt = performance.now() - this._pointerDownPos.time;
      this._pointerDownPos = null;
      // Only treat short, non-dragging clicks (< 6px movement, < 400ms) as character touch
      if (Math.hypot(dx, dy) > 6 || dt > 420) return;

      const rect = dom.getBoundingClientRect();
      const ndc = new THREE.Vector2(
        ((ev.clientX - rect.left) / rect.width) * 2 - 1,
        -(((ev.clientY - rect.top) / rect.height) * 2 - 1)
      );
      this._raycaster.setFromCamera(ndc, this.camera);
      const hits = this._raycaster.intersectObject(this.vrm.scene, true);
      const meshHit = hits.find((h) => h.object && h.object.isMesh && h.object.visible);
      if (meshHit) {
        this._handle3DCharacterTouch(meshHit.point);
      }
    });
  }

  _handle3DCharacterTouch(worldPoint) {
    const y = worldPoint.y;
    const absX = Math.abs(worldPoint.x);
    let zone = "torso";
    let emotion = "warm_smile";
    let clip = "shy";
    let line = "Мм? Ты рассматриваешь меня в 3D со всех сторон~";

    if (y >= 1.43) {
      zone = "head_pat";
      emotion = "happy";
      clip = "clapping";
      line = "Хе-хе, осторожнее с причёской... но поглаживания я люблю!";
    } else if (y >= 1.27) {
      zone = "face_cheek";
      emotion = "shy_blush";
      clip = "shy";
      line = "Эй! Щёки щекотно же... не смотри так близко!";
    } else if (absX >= 0.17 && y >= 0.74 && y <= 1.26) {
      zone = "hand_touch";
      emotion = "warm_smile";
      clip = "greeting";
      line = "Привет! Хочешь покрутить камеру или прогуляться?";
    } else if (y >= 1.04) {
      zone = "shoulders_chest";
      emotion = "surprised";
      clip = "surprised";
      line = "Ай! Неожиданно... предупреждай же!";
    } else if (y < 0.78) {
      zone = "skirt_legs";
      emotion = "annoyed";
      clip = "angry";
      line = "Эй-эй, полегче с ракурсами и юбкой!";
    }

    this.setEmotion(emotion);
    this.playOneShotClip(clip);
    if (this.onHitZone) {
      this.onHitZone({ zone, emotion, clip, line, point: worldPoint.clone() });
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

    // Optimize vertex buffers & skeletons for smooth 60 FPS WebGL skinning
    VRMUtils.removeUnnecessaryVertices(gltf.scene);
    VRMUtils.combineSkeletons(gltf.scene);
    VRMUtils.rotateVRM0(vrm);

    // Attach VRMLookAtQuaternionProxy so `.vrma` clips and live cursor lookAt coexist cleanly
    if (vrm.lookAt) {
      vrm.lookAt.target = this.lookAtTarget;
      const lookAtProxy = new VRMLookAtQuaternionProxy(vrm.lookAt);
      lookAtProxy.name = "lookAtQuaternionProxy";
      vrm.scene.add(lookAtProxy);
    }

    // Classify 3D garment meshes & enable soft shadow casting without frustum-cull popping
    vrm.scene.traverse((obj) => {
      if (obj.isMesh) {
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
        }
      }
    });

    this.vrm = vrm;
    this.scene.add(vrm.scene);
    this.mixer = new THREE.AnimationMixer(vrm.scene);
    this.mixer.addEventListener("finished", (ev) => {
      if (ev.action === this.currentAction) {
        this._playLoopingLocomotion(this.locomotionMode);
      }
    });

    this._buildXraySkeletonOverlay();
    this.applyWardrobePreset("gothic_canon");

    // Load primary `idle.vrma` immediately so she moves in real 3D from the very first second
    await this.ensureClipLoaded("idle");
    this._playLoopingLocomotion("idle");

    // Preload remaining `.vrma` motion clips asynchronously in background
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
      "walk",
      "greeting",
      "spin_dance",
      "run",
      "jump",
      "look_around",
      "shy",
      "v_sign",
      "stretch",
      "thinking",
      "clapping",
      "talking",
      "surprised",
      "angry",
      "sad",
      "sleepy",
      "farewell",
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
    if (mode === "spin" || mode === "dance" || mode === "spin_dance") {
      return this.crossFadeToClip("spin_dance", { loop: true, fadeSec: 0.30, timeScale: 0.92 });
    }
    return this.crossFadeToClip("idle", { loop: true, fadeSec: 0.38, timeScale: 1.0 });
  }

  setLocomotion(mode) {
    if (mode === "jump") {
      this.playOneShotClip("jump");
      return;
    }
    if (mode === "wave" || mode === "greeting") {
      this.playOneShotClip("greeting");
      return;
    }
    this.locomotionMode = mode || "idle";
    this._idleTimer = 0;
    this._playLoopingLocomotion(this.locomotionMode);
  }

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
    const oneShotPoses = new Set(["greeting", "stretch"]);
    if (oneShotPoses.has(clipId)) {
      this.playOneShotClip(clipId);
    } else {
      this.locomotionMode = "idle";
      this.crossFadeToClip(clipId, { loop: true, fadeSec: 0.36 });
    }
  }

  setEmotion(emotionId, { withBodyClip = false } = {}) {
    const def = EMOTION_3D_MAP[emotionId] || EMOTION_3D_MAP.neutral;
    this.emotionId = emotionId;
    this._targetExpr = { ...def.weights };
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

  applyWardrobePreset(presetId) {
    const preset = WARDROBE_3D_PRESETS[presetId] || WARDROBE_3D_PRESETS.gothic_canon;
    this.currentPresetId = presetId in WARDROBE_3D_PRESETS ? presetId : "gothic_canon";
    this.anatomyMode = this.currentPresetId === "base_lingerie";

    for (const [slot, vis] of Object.entries(preset.slots)) {
      this.slotState[slot] = Boolean(vis);
      for (const mesh of this.garmentMeshes[slot] || []) {
        mesh.visible = Boolean(vis);
      }
    }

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
    return this.getWardrobeState();
  }

  setGarmentSlotVisible(slot, visible) {
    if (!(slot in this.garmentMeshes)) return;
    this.slotState[slot] = Boolean(visible);
    for (const mesh of this.garmentMeshes[slot]) {
      mesh.visible = Boolean(visible);
    }
  }

  toggleAnatomyMode(force) {
    const next = typeof force === "boolean" ? force : !this.anatomyMode;
    if (next) {
      this._savedSlotState = { ...this.slotState, presetId: this.currentPresetId };
      this.applyWardrobePreset("base_lingerie");
    } else if (this._savedSlotState) {
      const prevPreset = this._savedSlotState.presetId === "base_lingerie" ? "gothic_canon" : this._savedSlotState.presetId;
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
    const jointGeo = new THREE.SphereGeometry(0.016, 10, 10);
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
    if (this.vrm) {
      this.vrm.scene.traverse((obj) => {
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

    // 1. Smoothly interpolate emotion morph weights
    const emotionKeys = ["happy", "relaxed", "angry", "sad", "Surprised", "blinkLeft", "blinkRight"];
    const alpha = 1 - Math.exp(-8.5 * dt);
    for (const key of emotionKeys) {
      const goal = this._targetExpr[key] || 0;
      const prev = this._currentExpr[key] || 0;
      const next = prev + (goal - prev) * alpha;
      this._currentExpr[key] = next;
      em.setValue(key, next);
    }

    // 2. Natural automatic blinking (suppressed when happy/wink/sleepy already closes eyes)
    const happyWeight = this._currentExpr.happy || 0;
    if (this._lockBlink || happyWeight > 0.55) {
      em.setValue("blink", this._targetExpr.blink || 0);
      this._blinkPhase = -1;
    } else {
      if (this._blinkPhase < 0) {
        this._blinkTimer -= dt;
        if (this._blinkTimer <= 0) {
          this._blinkPhase = 0;
          this._blinkTimer = 2.6 + Math.random() * 2.8;
        }
        em.setValue("blink", 0);
      } else {
        this._blinkPhase += dt / 0.15;
        if (this._blinkPhase >= 1) {
          this._blinkPhase = -1;
          em.setValue("blink", 0);
        } else {
          const blinkVal = Math.sin(this._blinkPhase * Math.PI);
          em.setValue("blink", blinkVal);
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

  update(dt) {
    // 1. Smoothly move 3D LookAt target
    this.lookAtTarget.position.lerp(this._desiredLookAt, 1 - Math.exp(-7.0 * dt));

    // 2. Occasional living idle variation (`idle` <-> `look_around`)
    if (this.locomotionMode === "idle" && !this._isSpeaking) {
      this._idleTimer += dt;
      if (this._idleTimer > 11.5) {
        this._idleTimer = 0;
        const nextIdle = this.currentClipId === "idle" ? "look_around" : "idle";
        if (this.clips.has(nextIdle)) {
          this.crossFadeToClip(nextIdle, { loop: true, fadeSec: 0.55 });
        }
      }
    }

    // 3. Advance AnimationMixer BEFORE `vrm.update(dt)` so normalized humanoid bones transfer + VRMSpringBone physics step!
    if (this.mixer) {
      this.mixer.update(dt);
    }

    // 4. Update 3D facial morphs, natural auto-blink & lip-sync BEFORE `vrm.update(dt)`
    this._updateExpressionsAndBlink(dt);

    // 5. Step VRM humanoid normalization, LookAt, ExpressionManager & VRMSpringBone hair/skirt 3D physics
    if (this.vrm) {
      this.vrm.update(dt);
    }

    // 6. Camera preset smooth glide or 360° auto-turntable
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
      mode: "vrm3d",
      title: this.vrm?.meta?.title || "Аи (3D VRM)",
      humanoidBones: boneCount,
      expressions: exprCount,
      loadedClips: this.clips.size,
      currentClip: this.currentClipId,
      locomotion: this.locomotionMode,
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
