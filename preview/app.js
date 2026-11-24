import {
  createAudioLipSyncDetector,
  createCharacterRuntime,
  createClothPhysicsController,
  createInteractionController,
  createLookAtController,
  createWardrobeController,
} from "../runtime-core/src/index.js";
import { Character3DViewport } from "./character3d/character-viewport.js";

/**
 * Logical framing boxes on the 1500x2500 HiDPI rig canvas (cx = 750.0).
 * Dynamically fitted to any viewport width/height so Full Body (including raised waving hands!),
 * Portrait, and Face Close-Up always frame Ai cleanly without clipping crown, hands, or boots.
 */
const CAMERA_BOXES = {
  full: { cx: 750, cy: 1185, boxW: 1080, boxH: 2450 },
  portrait: { cx: 750, cy: 565, boxW: 740, boxH: 1010 },
  face: { cx: 750, cy: 382, boxW: 455, boxH: 560 },
};

const EXPR_LABELS_RU = {
  neutral: "Спокойствие",
  smile: "Улыбка",
  happy: "Радость",
  shy: "Смущение",
  curious: "Любопытство",
  laugh: "Смех",
  surprised: "Удивление",
  sad: "Грусть",
  angry: "Злость",
  annoyed: "Недовольство",
  sleepy: "Сонливость",
};

const MOTION_LABELS_RU = {
  idle: "Дыхание (цикл)",
  greeting: "Приветствие",
  blink: "Моргание",
  curious: "Интерес",
  laugh: "Смех",
  farewell: "Прощание",
};

const HEAD_GROUPS = new Set([
  "03_Face",
  "04_Eyes_L",
  "05_Eyes_R",
  "06_Brows",
  "07_Mouth",
  "08_FrontHair",
]);

const STATIC_BAKED_OUTFIT_GROUPS = new Set([
  "09_Outfit",
  "10_LowerBody",
]);

const URL_PARAMS = new URLSearchParams(window.location.search);
const IS_WIDGET = URL_PARAMS.get("widget") === "1";
if (IS_WIDGET) {
  document.documentElement.classList.add("widget-mode");
}

if (window.Telegram?.WebApp) {
  try {
    window.Telegram.WebApp.ready();
    window.Telegram.WebApp.expand();
  } catch {
    // Ignore outside Telegram client
  }
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / Math.max(1e-5, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

async function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = "async";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Не удалось загрузить ${src}`));
    img.src = src;
  });
}

function createOffscreenBuffer(w, h) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const cctx = c.getContext("2d", { willReadFrequently: false });
  cctx.imageSmoothingEnabled = true;
  cctx.imageSmoothingQuality = "high";
  return { canvas: c, ctx: cctx };
}

/**
 * Exact 2D Affine Textured Triangle Renderer (`ctx.clip()` + `ctx.transform()`).
 * Expands the clip polygon outward from its centroid by `seamExpandPx` in world space
 * so shared-edge triangle meshes render as one continuous, seam-free organic surface
 * with ZERO stair-steps, ZERO checkerboard blocks, and ZERO Venetian-blind bars.
 */
function drawTexturedTriangle(
  ctx,
  img,
  u0,
  v0,
  u1,
  v1,
  u2,
  v2,
  x0,
  y0,
  x1,
  y1,
  x2,
  y2,
  seamExpandPx = 0.62,
) {
  const du1 = u1 - u0;
  const dv1 = v1 - v0;
  const du2 = u2 - u0;
  const dv2 = v2 - v0;
  const det = du1 * dv2 - du2 * dv1;
  if (Math.abs(det) < 1e-4) return;

  // Reject inverted or degenerate crushed triangles cleanly
  const area2 = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
  if (Math.abs(area2) < 0.05) return;

  const invDet = 1.0 / det;
  const dx1 = x1 - x0;
  const dy1 = y1 - y0;
  const dx2 = x2 - x0;
  const dy2 = y2 - y0;

  const a = (dx1 * dv2 - dx2 * dv1) * invDet;
  const b = (dy1 * dv2 - dy2 * dv1) * invDet;
  const c = (du1 * dx2 - du2 * dx1) * invDet;
  const d = (du1 * dy2 - du2 * dy1) * invDet;
  const e = x0 - a * u0 - c * v0;
  const f = y0 - b * u0 - d * v0;

  const cx = (x0 + x1 + x2) / 3.0;
  const cy = (y0 + y1 + y2) / 3.0;

  let ex0 = x0;
  let ey0 = y0;
  let ex1 = x1;
  let ey1 = y1;
  let ex2 = x2;
  let ey2 = y2;

  if (seamExpandPx > 0) {
    const l0 = Math.hypot(x0 - cx, y0 - cy) || 1;
    const l1 = Math.hypot(x1 - cx, y1 - cy) || 1;
    const l2 = Math.hypot(x2 - cx, y2 - cy) || 1;
    ex0 += ((x0 - cx) / l0) * seamExpandPx;
    ey0 += ((y0 - cy) / l0) * seamExpandPx;
    ex1 += ((x1 - cx) / l1) * seamExpandPx;
    ey1 += ((y1 - cy) / l1) * seamExpandPx;
    ex2 += ((x2 - cx) / l2) * seamExpandPx;
    ey2 += ((y2 - cy) / l2) * seamExpandPx;
  }

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(ex0, ey0);
  ctx.lineTo(ex1, ey1);
  ctx.lineTo(ex2, ey2);
  ctx.closePath();
  ctx.clip();
  ctx.transform(a, b, c, d, e, f);
  ctx.drawImage(img, 0, 0);
  ctx.restore();
}

/**
 * Seamless horizontal-row shear renderer (ZERO diagonal triangle seams!) for semi-transparent
 * sheer stockings when un-torn and un-grabbed.
 */
function drawShearRows(ctx, img, x, y, w, h, rows, transformPointFn) {
  const texW = img.naturalWidth || img.width;
  const texH = img.naturalHeight || img.height;
  if (!texW || !texH || w <= 0 || h <= 0) return;

  for (let r = 0; r < rows; r++) {
    const sy0 = Math.floor((r * texH) / rows);
    const sy1 = Math.floor(((r + 1) * texH) / rows);
    const sh = sy1 - sy0;
    if (sh <= 0) continue;

    const v0 = sy0 / texH;
    const v1 = sy1 / texH;
    const wy0 = y + v0 * h;
    const wy1 = y + v1 * h;
    const [nx0, ny0] = transformPointFn(x, wy0, 0, v0);
    const [nx1, ny1] = transformPointFn(x, wy1, 0, v1);
    const spanY = Math.max(0.5, ny1 - ny0);
    const shearX = (nx1 - nx0) / spanY;

    ctx.save();
    ctx.transform(1, 0, shearX, 1, nx0 - shearX * ny0, 0);
    ctx.drawImage(img, 0, sy0, texW, sh, 0, ny0, w, spanY);
    ctx.restore();
  }
}

/**
 * Render an arbitrary RGBA texture on a continuous `(cols x rows)` shared-vertex
 * triangle mesh deformed by `pointFn(worldX, worldY, uNorm, vNorm) -> [nx, ny]`,
 * with optional `[vMin, vMax]` sub-range clipping (e.g. hiding bare feet inside boots
 * or drawing a foreground forearm-and-hand pass in front of skirts/tops!).
 */
function drawSkinnedMesh(
  ctx,
  img,
  x,
  y,
  w,
  h,
  cols,
  rows,
  transformPointFn,
  seamExpandPx = 0.62,
  vMin = 0.0,
  vMax = 1.0,
) {
  const texW = img.naturalWidth || img.width;
  const texH = img.naturalHeight || img.height;
  if (!texW || !texH || w <= 0 || h <= 0 || vMax <= vMin) return;

  const stride = cols + 1;
  const totalVerts = stride * (rows + 1);
  const vx = new Float32Array(totalVerts);
  const vy = new Float32Array(totalVerts);
  const uu = new Float32Array(totalVerts);
  const vv = new Float32Array(totalVerts);

  for (let r = 0; r <= rows; r++) {
    const vNorm = vMin + (r / rows) * (vMax - vMin);
    const wy = y + vNorm * h;
    const tv = vNorm * texH;
    for (let c = 0; c <= cols; c++) {
      const uNorm = c / cols;
      const wx = x + uNorm * w;
      const idx = r * stride + c;
      const [nx, ny] = transformPointFn(wx, wy, uNorm, vNorm);
      vx[idx] = nx;
      vy[idx] = ny;
      uu[idx] = uNorm * texW;
      vv[idx] = tv;
    }
  }

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const i00 = r * stride + c;
      const i10 = i00 + 1;
      const i01 = i00 + stride;
      const i11 = i01 + 1;

      if ((r + c) % 2 === 0) {
        drawTexturedTriangle(
          ctx, img,
          uu[i00], vv[i00], uu[i10], vv[i10], uu[i11], vv[i11],
          vx[i00], vy[i00], vx[i10], vy[i10], vx[i11], vy[i11],
          seamExpandPx,
        );
        drawTexturedTriangle(
          ctx, img,
          uu[i00], vv[i00], uu[i11], vv[i11], uu[i01], vv[i01],
          vx[i00], vy[i00], vx[i11], vy[i11], vx[i01], vy[i01],
          seamExpandPx,
        );
      } else {
        drawTexturedTriangle(
          ctx, img,
          uu[i00], vv[i00], uu[i10], vv[i10], uu[i01], vv[i01],
          vx[i00], vy[i00], vx[i10], vy[i10], vx[i01], vy[i01],
          seamExpandPx,
        );
        drawTexturedTriangle(
          ctx, img,
          uu[i10], vv[i10], uu[i11], vv[i11], uu[i01], vv[i01],
          vx[i10], vy[i10], vx[i11], vy[i11], vx[i01], vy[i01],
          seamExpandPx,
        );
      }
    }
  }
}

/**
 * Build an alpha hit-mask (`Uint8Array` at 1/4 resolution) for pixel-exact garment picking
 * so clicking through an open jacket lapel grabs the shirt underneath!
 */
function buildAlphaMask(img) {
  const tw = img.naturalWidth || img.width;
  const th = img.naturalHeight || img.height;
  const mw = Math.max(4, Math.ceil(tw / 4));
  const mh = Math.max(4, Math.ceil(th / 4));
  const c = document.createElement("canvas");
  c.width = mw;
  c.height = mh;
  const cctx = c.getContext("2d", { willReadFrequently: true });
  cctx.drawImage(img, 0, 0, mw, mh);
  const data = cctx.getImageData(0, 0, mw, mh).data;
  const alpha = new Uint8Array(mw * mh);
  for (let i = 0; i < mw * mh; i++) {
    alpha[i] = data[i * 4 + 3];
  }
  return { mw, mh, alpha };
}

function samplePartAlpha(part, u, v) {
  if (!part?.hitMask) return 255;
  if (u < 0 || u > 1 || v < 0 || v > 1) return 0;
  const { mw, mh, alpha } = part.hitMask;
  const ix = clamp(Math.floor(u * mw), 0, mw - 1);
  const iy = clamp(Math.floor(v * mh), 0, mh - 1);
  return alpha[iy * mw + ix];
}

async function init() {
  const hudStatus = document.getElementById("hud-status");
  const hudExpr = document.getElementById("hud-expr");
  const tensionBadge = document.getElementById("cloth-tension-badge");
  const reactionToast = document.getElementById("reaction-toast");
  const reactionZoneEl = document.getElementById("reaction-zone");
  const reactionTextEl = document.getElementById("reaction-text");
  const canvas = document.getElementById("rig-canvas");
  const char3dHost = document.getElementById("character-3d-host");
  const floatingAngleBar = document.getElementById("floating-angle-bar");
  const viewport = document.getElementById("viewport");
  const fallbackPortrait = document.getElementById("fallback-portrait");
  const ctx = canvas.getContext("2d", { alpha: true });

  const ASSET_VER = "v=7.0";
  let activeEngineMode = "character"; // "character" | "skeleton" | "anatomy" | "psd2d"
  let viewport3d = null;
  let rigBundle;
  let modelBundle;
  let wardrobeManifest;
  let loadedLayers;
  const wardrobeAssets = {
    bust: null,
    seamlessBody: {},
    items: {},
  };

  try {
    [rigBundle, modelBundle, wardrobeManifest] = await Promise.all([
      fetch(`./assets/rig_bundle.json?${ASSET_VER}`).then((r) => {
        if (!r.ok) throw new Error("rig_bundle missing");
        return r.json();
      }),
      fetch(`./assets/model_bundle.json?${ASSET_VER}`)
        .then((r) => (r.ok ? r.json() : fetch("/api/model-bundle").then((r2) => r2.json()))),
      fetch(`./assets/wardrobe/manifest.json?${ASSET_VER}`).then((r) => {
        if (!r.ok) throw new Error("wardrobe manifest missing");
        return r.json();
      }),
    ]);

    const layerPromises = rigBundle.layers.map(async (layer) => {
      const img = await loadImage(`./assets/${layer.file}?${ASSET_VER}`);
      return {
        ...layer,
        img,
        visible: layer.group !== "00_Guides" && !(IS_WIDGET && layer.id === "Effect_RedGlow"),
      };
    });

    const wardrobePromises = [];
    if (wardrobeManifest.softBodyBust) {
      wardrobePromises.push(
        loadImage(`./assets/${wardrobeManifest.softBodyBust.file}?${ASSET_VER}`).then((img) => {
          wardrobeAssets.bust = { ...wardrobeManifest.softBodyBust, img };
        }),
      );
    }
    if (wardrobeManifest.seamlessBody) {
      for (const [meshKey, meta] of Object.entries(wardrobeManifest.seamlessBody)) {
        wardrobePromises.push(
          loadImage(`./assets/${meta.file}?${ASSET_VER}`).then((img) => {
            wardrobeAssets.seamlessBody[meshKey] = { ...meta, img };
          }),
        );
      }
    }
    for (const [slotId, slotItems] of Object.entries(wardrobeManifest.items || {})) {
      wardrobeAssets.items[slotId] = {};
      for (const [itemId, parts] of Object.entries(slotItems)) {
        wardrobeAssets.items[slotId][itemId] = {};
        for (const [partKey, meta] of Object.entries(parts)) {
          wardrobePromises.push(
            loadImage(`./assets/${meta.file}?${ASSET_VER}`).then((img) => {
              wardrobeAssets.items[slotId][itemId][partKey] = {
                ...meta,
                img,
                hitMask: slotId === "hairStyle" ? null : buildAlphaMask(img),
              };
            }),
          );
        }
      }
    }

    const [layersResolved] = await Promise.all([
      Promise.all(layerPromises),
      Promise.all(wardrobePromises),
    ]);
    loadedLayers = layersResolved;
  } catch (err) {
    canvas.hidden = true;
    fallbackPortrait.hidden = false;
    hudStatus.textContent = `Статичный портрет (${err.message})`;
    return;
  }

  const layerById = new Map(loadedLayers.map((l) => [l.id, l]));
  const skelPivots = wardrobeManifest.skeletonPivots || {
    neck: [750, 465],
    shoulderL: [886, 520],
    elbowL: [966, 775],
    wristL: [1038, 995],
    shoulderR: [614, 520],
    elbowR: [534, 775],
    wristR: [462, 995],
    bustL: [802, 622],
    bustR: [698, 622],
    waist: [750, 755],
    hipCenter: [750, 935],
    hipL: [826, 965],
    kneeL: [812, 1540],
    ankleL: [798, 2060],
    hipR: [674, 965],
    kneeR: [688, 1540],
    ankleR: [702, 2060],
  };

  // Offscreen supersampled buffers for stencil eyes, anime mouth, and torn cloth compositing
  const eyeBufL = createOffscreenBuffer(520, 320);
  const eyeBufR = createOffscreenBuffer(520, 320);
  const mouthBuf = createOffscreenBuffer(480, 320);
  const clothBuf = createOffscreenBuffer(1500, 1900);

  let viewW = Math.max(320, viewport.clientWidth || 800);
  let viewH = Math.max(320, viewport.clientHeight || 800);
  let dpr = clamp(window.devicePixelRatio || 1, 1, 2.5);

  function syncCanvasResolution() {
    const rect = viewport.getBoundingClientRect();
    viewW = Math.max(120, rect.width || window.innerWidth);
    viewH = Math.max(120, rect.height || window.innerHeight);
    dpr = clamp(window.devicePixelRatio || 1, 1, 2.5);
    const targetW = Math.round(viewW * dpr);
    const targetH = Math.round(viewH * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    if (viewport3d) {
      viewport3d.resize();
    }
  }
  syncCanvasResolution();
  const resizeObs = new ResizeObserver(() => syncCanvasResolution());
  resizeObs.observe(viewport);
  window.addEventListener("resize", syncCanvasResolution);

  let activeCamKey = IS_WIDGET ? "portrait" : "full";
  let userZoom = 1.0;

  function computeTargetCamera(camKey, zoom = 1.0) {
    const spec = CAMERA_BOXES[camKey] || CAMERA_BOXES.full;
    const padFactor = IS_WIDGET ? 0.94 : 0.92;
    const fitScale = Math.min((viewW * padFactor) / spec.boxW, (viewH * padFactor) / spec.boxH);
    return {
      cx: spec.cx,
      cy: spec.cy,
      scale: fitScale * zoom,
    };
  }

  let currentCamera = computeTargetCamera(activeCamKey, userZoom);

  // =========================================================================
  // Core Living-Character Controllers (`runtime-core`)
  // =========================================================================
  const runtime = createCharacterRuntime({
    contract: modelBundle.contract,
    parameterDefinitions: modelBundle.parameterDefinitions,
    motions: modelBundle.motions,
    expressions: modelBundle.expressions,
    autoBlink: { minIntervalMs: 2600, maxIntervalMs: 5200, closeMs: 85, holdMs: 45, openMs: 125 },
    physicsGroups: modelBundle.physicsGroups,
  });
  runtime.setIdleMotion("idle");
  runtime.setExpression("neutral", { fadeMs: 0 });

  const wardrobe = createWardrobeController(modelBundle.wardrobe);
  const clothPhysics = createClothPhysicsController({
    cols: 13,
    rows: 15,
    slots: ["top", "bottom", "outerwear", "legwear", "underwear"],
    tearEnabled: true,
  });
  clothPhysics.configureSlot("underwear", { tearable: true, toughness: 1.15 });

  const lookAt = createLookAtController({ enabled: true });
  const interaction = createInteractionController(modelBundle.hitZones);

  // Dedicated 2D Soft-Body Bust Spring State (reacts to body accel, arm swing, laugh, pose, touch!)
  const bustSpring = {
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    prevAnchorX: 0,
    prevAnchorY: 0,
    prevVelX: 0,
    prevVelY: 0,
  };
  function impulseBust(ix, iy) {
    bustSpring.vx = clamp(bustSpring.vx + ix, -32, 32);
    bustSpring.vy = clamp(bustSpring.vy + iy, -36, 36);
  }

  // Smooth full-body Pose state
  const posesSpec = modelBundle.poses || { defaultPose: "natural_idle", poses: [] };
  const poseById = new Map((posesSpec.poses || []).map((p) => [p.id, p]));
  let activePoseId = posesSpec.defaultPose || "natural_idle";
  const currentPoseParams = {};
  let poseRevertTimer = null;

  function setPose(poseId, { temporaryMs = 0 } = {}) {
    if (!poseById.has(poseId)) return activePoseId;
    activePoseId = poseId;
    if (viewport3d) {
      viewport3d.char.motion.setPose(poseId);
    }
    for (const b of document.querySelectorAll("#pose-chips button[data-pose]")) {
      b.classList.toggle("active", b.dataset.pose === poseId);
    }
    if (poseRevertTimer) {
      clearTimeout(poseRevertTimer);
      poseRevertTimer = null;
    }
    if (temporaryMs > 0) {
      poseRevertTimer = setTimeout(() => {
        setPose("natural_idle");
      }, temporaryMs);
    }
    return activePoseId;
  }

  let toastTimer = null;
  function showReactionToast(zoneLabel, text) {
    if (!text || IS_WIDGET) return;
    reactionZoneEl.textContent = zoneLabel || "Ай";
    reactionTextEl.textContent = text;
    reactionToast.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      reactionToast.hidden = true;
    }, 3400);
  }

  interaction.onReaction((evt) => {
    if (evt.emotion) {
      runtime.setExpression(evt.emotion, { fadeMs: 180 });
      for (const b of document.querySelectorAll("#expression-chips button[data-expr]")) {
        b.classList.toggle("active", b.dataset.expr === evt.emotion);
      }
    }
    if (evt.pose && poseById.has(evt.pose)) {
      setPose(evt.pose, { temporaryMs: 2800 });
    }
    if (evt.blinkReflex) {
      runtime.triggerBlink();
    }
    impulseBust((Math.random() - 0.5) * 10, -9.5);
    if (evt.lineRu) {
      showReactionToast(evt.zoneLabelRu, evt.lineRu);
    }
  });

  clothPhysics.onTear?.((tearEvt) => {
    interaction.notifyClothTear(tearEvt.slotId);
    impulseBust((Math.random() - 0.5) * 14, -13);
    playVoiceCue("gasp");
  });

  function syncClothSlotMeta() {
    const wState = wardrobe.getState();
    for (const [slotId, info] of Object.entries(wState.items)) {
      if (info?.meta) {
        clothPhysics.configureSlot(slotId, {
          tearable: slotId === "underwear" ? true : info.meta.tearable !== false,
          toughness: info.meta.toughness ?? 0.9,
        });
      }
    }
  }

  // =========================================================================
  // Audio Lip-Sync + Melodic WebAudio Formant Anime Voice Synthesizer
  // =========================================================================
  const lipSyncDetector = createAudioLipSyncDetector({
    noiseFloor: 0.014,
    ceiling: 0.20,
    attackMs: 28,
    releaseMs: 110,
  });

  let audioCtx = null;
  let analyser = null;
  let pcmBuffer = null;
  let micStream = null;
  let activeAudioElement = null;
  let demoSynthTimer = null;

  function ensureAudioAnalyser() {
    if (!audioCtx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return null;
      audioCtx = new Ctx();
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 512;
      pcmBuffer = new Float32Array(analyser.fftSize);
    }
    if (audioCtx.state === "suspended") {
      audioCtx.resume().catch(() => {});
    }
    return analyser;
  }

  /**
   * Play a soft, cute formant-filtered anime vocal syllable sequence through `analyser`
   * so "Демо речи" and motion clips ("Приветствие", "Смех", "Прощание") actually speak aloud!
   */
  function playFormantPhrase(notes) {
    const an = ensureAudioAnalyser();
    if (!an || !audioCtx) return;
    const tBase = audioCtx.currentTime + 0.02;

    for (const note of notes) {
      const t0 = tBase + note.at;
      const dur = note.dur;
      const osc = audioCtx.createOscillator();
      const subOsc = audioCtx.createOscillator();
      const vib = audioCtx.createOscillator();
      const vibGain = audioCtx.createGain();
      const f1 = audioCtx.createBiquadFilter();
      const f2 = audioCtx.createBiquadFilter();
      const warmLp = audioCtx.createBiquadFilter();
      const env = audioCtx.createGain();

      osc.type = "triangle";
      osc.frequency.setValueAtTime(note.pitch, t0);
      osc.frequency.exponentialRampToValueAtTime(note.pitchEnd || note.pitch * 1.025, t0 + dur);

      subOsc.type = "sine";
      subOsc.frequency.setValueAtTime(note.pitch * 2.0, t0);
      subOsc.frequency.exponentialRampToValueAtTime((note.pitchEnd || note.pitch * 1.025) * 2.0, t0 + dur);

      // Gentle 5.4 Hz natural female vocal vibrato
      vib.type = "sine";
      vib.frequency.setValueAtTime(5.4, t0);
      vibGain.gain.setValueAtTime(3.2, t0);
      vib.connect(vibGain);
      vibGain.connect(osc.frequency);

      f1.type = "peaking";
      f1.frequency.setValueAtTime(note.f1 || 720, t0);
      f1.gain.setValueAtTime(9.5, t0);
      f1.Q.setValueAtTime(3.2, t0);

      f2.type = "peaking";
      f2.frequency.setValueAtTime(note.f2 || 2250, t0);
      f2.gain.setValueAtTime(6.0, t0);
      f2.Q.setValueAtTime(2.8, t0);

      warmLp.type = "lowpass";
      warmLp.frequency.setValueAtTime(2450, t0);
      warmLp.Q.setValueAtTime(0.8, t0);

      const peakGain = note.gain ?? 0.065;
      env.gain.setValueAtTime(0.0001, t0);
      env.gain.linearRampToValueAtTime(peakGain, t0 + Math.min(0.04, dur * 0.32));
      env.gain.exponentialRampToValueAtTime(0.0008, t0 + dur);

      osc.connect(f1);
      subOsc.connect(f1);
      f1.connect(f2);
      f2.connect(warmLp);
      warmLp.connect(env);
      // Route voice to analyser (lip-sync) AND speakers independently so mic stream never feeds back!
      env.connect(an);
      env.connect(audioCtx.destination);

      osc.start(t0);
      subOsc.start(t0);
      vib.start(t0);
      osc.stop(t0 + dur + 0.02);
      subOsc.stop(t0 + dur + 0.02);
      vib.stop(t0 + dur + 0.02);
    }
  }

  function playVoiceCue(kind) {
    if (IS_WIDGET) return;
    if (kind === "greeting") {
      playFormantPhrase([
        { at: 0.05, dur: 0.16, pitch: 330, pitchEnd: 370, f1: 420, f2: 2450 }, // При-
        { at: 0.24, dur: 0.28, pitch: 392, pitchEnd: 440, f1: 620, f2: 2250 }, // -вет~
        { at: 0.62, dur: 0.22, pitch: 370, pitchEnd: 415, f1: 820, f2: 2050 }, // Я Ай!
      ]);
    } else if (kind === "laugh") {
      playFormantPhrase([
        { at: 0.08, dur: 0.14, pitch: 415, pitchEnd: 440, f1: 780, f2: 2350 },
        { at: 0.30, dur: 0.15, pitch: 440, pitchEnd: 466, f1: 820, f2: 2400 },
        { at: 0.54, dur: 0.16, pitch: 415, pitchEnd: 392, f1: 780, f2: 2300 },
        { at: 0.80, dur: 0.22, pitch: 370, pitchEnd: 349, f1: 740, f2: 2200 },
      ]);
    } else if (kind === "farewell") {
      playFormantPhrase([
        { at: 0.06, dur: 0.20, pitch: 392, pitchEnd: 370, f1: 540, f2: 1950 }, // По-
        { at: 0.30, dur: 0.32, pitch: 349, pitchEnd: 311, f1: 820, f2: 2150 }, // -ка~
      ]);
    } else if (kind === "curious") {
      playFormantPhrase([
        { at: 0.08, dur: 0.28, pitch: 330, pitchEnd: 440, f1: 520, f2: 2300 }, // Мм?
      ]);
    } else if (kind === "gasp") {
      playFormantPhrase([
        { at: 0.01, dur: 0.15, pitch: 466, pitchEnd: 523, f1: 860, f2: 2550, gain: 0.07 }, // Ах!
      ]);
    }
  }

  function startDemoSpeechLoop() {
    stopDemoSpeechLoop();
    const triggerSentence = () => {
      if (!talkDemo) return;
      playFormantPhrase([
        { at: 0.00, dur: 0.16, pitch: 349, pitchEnd: 370, f1: 440, f2: 2400 },
        { at: 0.20, dur: 0.22, pitch: 392, pitchEnd: 415, f1: 780, f2: 2250 },
        { at: 0.48, dur: 0.15, pitch: 370, pitchEnd: 349, f1: 560, f2: 2100 },
        { at: 0.68, dur: 0.26, pitch: 415, pitchEnd: 440, f1: 820, f2: 2350 },
        { at: 1.05, dur: 0.18, pitch: 392, pitchEnd: 370, f1: 620, f2: 2200 },
        { at: 1.28, dur: 0.28, pitch: 349, pitchEnd: 330, f1: 760, f2: 2050 },
      ]);
    };
    triggerSentence();
    demoSynthTimer = setInterval(triggerSentence, 1850);
  }

  function stopDemoSpeechLoop() {
    if (demoSynthTimer) {
      clearInterval(demoSynthTimer);
      demoSynthTimer = null;
    }
  }

  function stopMicCapture() {
    if (micStream) {
      for (const track of micStream.getTracks()) track.stop();
      micStream = null;
    }
    lipSyncDetector.reset();
    const btnMic = document.getElementById("btn-mic-sync");
    btnMic.classList.remove("active");
    btnMic.textContent = "Микрофон: ВЫКЛ";
  }

  // =========================================================================
  // 3D 360° Living Character + 59-Bone Skeleton + Conforming 3D Wardrobe Engine
  // =========================================================================
  const ZONE_TO_CANONICAL_TAP = {
    head: [750, 290],
    bust: [750, 625],
    shoulder: [875, 520],
    hand: [465, 985],
    torso: [750, 760],
    legs: [750, 1380],
  };

  let lastTearReactionAt = 0;
  if (char3dHost) {
    try {
      viewport3d = new Character3DViewport(char3dHost, {
        onHoverGaze: (gx, gy) => {
          if (pointerTracking && activeEngineMode !== "psd2d") {
            lookAt.setTargetFromCanvasPoint(750 + gx * 260, 324 - gy * 220, 750, 324);
          }
        },
        onTapZone: (zone) => {
          const [zx, zy] = ZONE_TO_CANONICAL_TAP[zone] || [750, 625];
          interaction.handleTap(zx, zy);
          playVoiceCue(zone === "head" ? "curious" : zone === "bust" ? "gasp" : "greeting");
        },
        onClothTear: (res) => {
          const pct = Math.min(100, Math.round((res?.damage || 0) * 100));
          tensionBadge.textContent = `Разрыв 3D: ${pct}%`;
          tensionBadge.classList.toggle("high", pct >= 25);
          const nowMs = performance.now();
          if (nowMs - lastTearReactionAt > 950) {
            lastTearReactionAt = nowMs;
            interaction.notifyClothTear(res?.slot || "top");
            playVoiceCue("gasp");
          }
        },
      });
      viewport3d.syncWardrobe(wardrobe.getState().equipped);
      viewport3d.char.motion.setPose(activePoseId);
    } catch (err3d) {
      console.warn("WebGL 3D fallback to 2D PSD mode:", err3d);
      activeEngineMode = "psd2d";
      char3dHost.hidden = true;
      canvas.hidden = false;
      if (floatingAngleBar) floatingAngleBar.hidden = true;
    }
  }

  function applyEngineMode(mode) {
    if (!viewport3d && mode !== "psd2d") mode = "psd2d";
    activeEngineMode = mode;
    for (const b of document.querySelectorAll("#engine-mode-chips button[data-emode]")) {
      b.classList.toggle("active", b.dataset.emode === mode);
    }
    const quickSkelBtn = document.getElementById("btn-quick-skeleton");
    if (quickSkelBtn) {
      quickSkelBtn.classList.toggle("active", mode === "skeleton");
    }
    const cam3dContainer = document.getElementById("camera-3d-chips");
    const cam2dContainer = document.getElementById("camera-chips");
    if (mode === "psd2d") {
      if (char3dHost) char3dHost.hidden = true;
      canvas.hidden = false;
      if (floatingAngleBar) floatingAngleBar.hidden = true;
      if (cam3dContainer) cam3dContainer.hidden = true;
      if (cam2dContainer) cam2dContainer.hidden = false;
      hudStatus.textContent = "v7.0 · 2D Инспектор 92 слоёв PSD · 31 параметр";
    } else {
      if (char3dHost) char3dHost.hidden = false;
      canvas.hidden = true;
      if (floatingAngleBar) floatingAngleBar.hidden = false;
      if (cam3dContainer) cam3dContainer.hidden = false;
      if (cam2dContainer) cam2dContainer.hidden = true;
      viewport3d.setViewMode(mode);
      viewport3d.resize();
      const modeLabels = {
        character: "3D 360° Живой персонаж · 59 костей · Прилегающий 3D-гардероб",
        skeleton: "🦴 Скелетная копия X-Ray (59 костей, запястья, 20 фаланг пальцев, физика)",
        anatomy: "🏛️ Скульптурная 3D-анатомия · Обзор 360° со всех сторон",
      };
      hudStatus.textContent = `v7.0 · ${modeLabels[mode] || modeLabels.character}`;
    }
  }

  function sync3DCameraUI(presetKey) {
    const isTurntable = viewport3d?.turntable || false;
    for (const b of document.querySelectorAll("#camera-3d-chips button[data-cam3d]")) {
      if (b.dataset.cam3d === "turntable") {
        b.classList.toggle("active", isTurntable);
      } else if (presetKey) {
        b.classList.toggle("active", b.dataset.cam3d === presetKey);
      }
    }
    for (const b of document.querySelectorAll("#floating-angle-bar button[data-qcam]")) {
      if (b.dataset.qcam === "turntable") {
        b.classList.toggle("active", isTurntable);
      } else if (b.dataset.qcam === "skeleton_toggle") {
        b.classList.toggle("active", activeEngineMode === "skeleton");
      } else if (presetKey) {
        b.classList.toggle("active", b.dataset.qcam === presetKey);
      }
    }
  }

  function select3DCamera(camKey) {
    if (!viewport3d) return;
    if (activeEngineMode === "psd2d") {
      applyEngineMode("character");
    }
    if (camKey === "turntable") {
      const next = !viewport3d.turntable;
      viewport3d.setTurntable(next);
      sync3DCameraUI(null);
      return;
    }
    if (camKey === "skeleton_toggle") {
      applyEngineMode(activeEngineMode === "skeleton" ? "character" : "skeleton");
      return;
    }
    viewport3d.setCameraPreset(camKey);
    sync3DCameraUI(camKey);
  }

  document.getElementById("engine-mode-chips")?.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-emode]");
    if (!btn) return;
    applyEngineMode(btn.dataset.emode);
  });

  document.getElementById("camera-3d-chips")?.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-cam3d]");
    if (!btn) return;
    select3DCamera(btn.dataset.cam3d);
  });

  floatingAngleBar?.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-qcam]");
    if (!btn) return;
    select3DCamera(btn.dataset.qcam);
  });

  document.getElementById("locomotion-chips")?.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-loco]");
    if (!btn || !viewport3d) return;
    const loco = btn.dataset.loco;
    for (const b of e.currentTarget.querySelectorAll("button")) {
      b.classList.toggle("active", b === btn);
    }
    viewport3d.char.motion.playAction3D(loco);
    if (loco === "greeting") playVoiceCue("greeting");
    else if (loco === "jump" || loco === "spin_dance") playVoiceCue("laugh");
  });

  document.getElementById("hand-gesture-chips")?.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-hgest]");
    if (!btn || !viewport3d) return;
    for (const b of e.currentTarget.querySelectorAll("button")) {
      b.classList.toggle("active", b === btn);
    }
    viewport3d.char.motion.setHandGesture(btn.dataset.hgest);
  });

  // =========================================================================
  // Studio Controls: Camera, Background, Tool Mode, Wardrobe, Poses, Motions
  // =========================================================================
  let activeToolMode = "interact"; // "interact" | "cloth"
  let pointerTracking = true;
  let talkDemo = false;
  let manualMouthOpen = 0;

  function syncCameraChipUI(camKey) {
    for (const b of document.querySelectorAll("#camera-chips button[data-cam]")) {
      b.classList.toggle("active", b.dataset.cam === camKey);
    }
  }
  syncCameraChipUI(activeCamKey);

  document.getElementById("camera-chips").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-cam]");
    if (!btn) return;
    activeCamKey = btn.dataset.cam;
    userZoom = 1.0;
    syncCameraChipUI(activeCamKey);
  });

  document.getElementById("bg-chips").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-bg]");
    if (!btn) return;
    for (const b of e.currentTarget.querySelectorAll("button")) b.classList.remove("active");
    btn.classList.add("active");
    viewport.classList.remove("bg-dark", "bg-light", "bg-checker");
    viewport.classList.add(btn.dataset.bg);
  });

  document.getElementById("tool-mode-chips").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-tool]");
    if (!btn) return;
    for (const b of e.currentTarget.querySelectorAll("button")) b.classList.remove("active");
    btn.classList.add("active");
    activeToolMode = btn.dataset.tool;
    canvas.style.cursor = activeToolMode === "cloth" ? "grab" : "crosshair";
    if (viewport3d) {
      viewport3d.setInteractionTool(activeToolMode === "cloth" ? "tear" : "touch");
    }
    showReactionToast(
      activeToolMode === "cloth" ? "3D Физика ткани" : "Вращение 360° и касания",
      activeToolMode === "cloth"
        ? "Зажмите ЛКМ на любой 3D-одежде и ведите — ткань натянется в 3D и надорвётся с изгибом краёв!"
        : "Вращайте камеру 360° мышью со всех сторон или нажимайте на зоны тела Ай",
    );
  });

  document.getElementById("btn-repair-cloth").addEventListener("click", () => {
    clothPhysics.repairAll();
    if (viewport3d) {
      viewport3d.char.wardrobe.repairAll();
    }
    tensionBadge.textContent = "Ткань: целая";
    tensionBadge.classList.remove("high");
    showReactionToast("Гардероб", "Фух… Вся одежда снова целая и аккуратная!");
    runtime.setExpression("smile", { fadeMs: 220 });
  });

  const btnPointer = document.getElementById("btn-pointer-track");
  btnPointer.addEventListener("click", () => {
    pointerTracking = !pointerTracking;
    lookAt.setEnabled(pointerTracking);
    btnPointer.classList.toggle("active", pointerTracking);
    btnPointer.textContent = `👁 Взгляд за курсором: ${pointerTracking ? "ВКЛ" : "ВЫКЛ"}`;
  });

  // =========================================================================
  // 31-Parameter Telemetry & 92-Layer PSD Tree (initialized BEFORE wardrobe sync!)
  // =========================================================================
  const paramListEl = document.getElementById("param-list");
  const paramDom = new Map();
  for (const def of modelBundle.parameterDefinitions) {
    const row = document.createElement("div");
    row.className = "param-row";
    row.innerHTML = `
      <span class="param-name" title="${def.id}">${def.id.replace(/^Param/, "")}</span>
      <div class="param-bar-track"><div class="param-bar-fill"></div></div>
      <span class="param-val">${def.default.toFixed(2)}</span>
    `;
    paramListEl.appendChild(row);
    paramDom.set(def.id, {
      def,
      fill: row.querySelector(".param-bar-fill"),
      val: row.querySelector(".param-val"),
    });
  }

  const groupTreeEl = document.getElementById("group-tree");
  const groupsMap = new Map();
  for (const layer of loadedLayers) {
    if (!groupsMap.has(layer.group)) groupsMap.set(layer.group, []);
    groupsMap.get(layer.group).push(layer);
  }

  const layerCheckboxes = new Map();
  const groupCheckboxes = new Map();

  for (const [groupName, groupLayers] of groupsMap.entries()) {
    const details = document.createElement("details");
    details.className = "group-node";
    if (groupName === "02_Body" || groupName === "08_FrontHair") details.open = true;

    const summary = document.createElement("summary");
    const leftSpan = document.createElement("span");
    const groupCb = document.createElement("input");
    groupCb.type = "checkbox";
    groupCb.checked = groupLayers.some((l) => l.visible);
    groupCb.addEventListener("click", (e) => e.stopPropagation());
    groupCb.addEventListener("change", () => {
      for (const l of groupLayers) {
        l.visible = groupCb.checked;
        layerCheckboxes.get(l.id).checked = groupCb.checked;
      }
    });
    leftSpan.append(groupCb, ` ${groupName}`);
    const countSpan = document.createElement("span");
    countSpan.style.color = "var(--muted)";
    countSpan.style.fontSize = "10.5px";
    countSpan.textContent = `${groupLayers.length}`;
    summary.append(leftSpan, countSpan);
    details.appendChild(summary);

    const itemsWrap = document.createElement("div");
    itemsWrap.className = "layer-items";
    for (const l of groupLayers) {
      const lbl = document.createElement("label");
      lbl.className = "layer-item";
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = l.visible;
      cb.addEventListener("change", () => {
        l.visible = cb.checked;
        groupCb.checked = groupLayers.some((item) => item.visible);
      });
      lbl.append(cb, l.id);
      itemsWrap.appendChild(lbl);
      layerCheckboxes.set(l.id, cb);
    }
    details.appendChild(itemsWrap);
    groupTreeEl.appendChild(details);
    groupCheckboxes.set(groupName, groupCb);
  }

  // Wardrobe Presets & Per-Slot Mix-and-Match Selectors (synced with canonical IDs!)
  const wardrobePresetsEl = document.getElementById("wardrobe-presets");
  const wardrobeSlotsEl = document.getElementById("wardrobe-slots");
  const slotSelectMap = new Map();

  function refreshWardrobeSelectors(activePresetId = null) {
    const state = wardrobe.getState();
    for (const [slotId, selectEl] of slotSelectMap.entries()) {
      if (state.equipped[slotId] !== undefined) {
        selectEl.value = state.equipped[slotId];
      }
    }
    for (const b of wardrobePresetsEl.querySelectorAll("button[data-wpreset]")) {
      b.classList.toggle("active", b.dataset.wpreset === activePresetId);
    }

    // Sync canonical hairStyle IDs: `full_bangs`, `open_forehead`, `short_bob`
    const hs = state.equipped.hairStyle || "full_bangs";
    const bhGroup = groupsMap.get("01_BackHair") || [];
    const fhGroup = groupsMap.get("08_FrontHair") || [];

    for (const l of bhGroup) {
      l.visible = hs !== "short_bob" && hs !== "none";
      if (layerCheckboxes.has(l.id)) layerCheckboxes.get(l.id).checked = l.visible;
    }
    if (groupCheckboxes.has("01_BackHair")) {
      groupCheckboxes.get("01_BackHair").checked = bhGroup.some((l) => l.visible);
    }

    for (const l of fhGroup) {
      if (hs === "short_bob" || hs === "none") l.visible = false;
      else if (hs === "open_forehead") l.visible = !l.id.startsWith("Bangs_");
      else l.visible = true;
      if (layerCheckboxes.has(l.id)) layerCheckboxes.get(l.id).checked = l.visible;
    }
    if (groupCheckboxes.has("08_FrontHair")) {
      groupCheckboxes.get("08_FrontHair").checked = fhGroup.some((l) => l.visible);
    }

    const fShadow = layerById.get("Face_Shadow");
    if (fShadow) {
      fShadow.visible = hs !== "open_forehead";
      if (layerCheckboxes.has("Face_Shadow")) layerCheckboxes.get("Face_Shadow").checked = fShadow.visible;
    }
    if (viewport3d) {
      viewport3d.syncWardrobe(state.equipped);
    }
    syncClothSlotMeta();
  }

  for (const preset of wardrobe.presets) {
    const btn = document.createElement("button");
    btn.className = `chip${preset.id === modelBundle.wardrobe.defaultPreset ? " active" : ""}`;
    btn.dataset.wpreset = preset.id;
    btn.textContent = preset.labelRu;
    btn.addEventListener("click", () => {
      wardrobe.applyPreset(preset.id);
      clothPhysics.repairAll();
      impulseBust((Math.random() - 0.5) * 10, -8);
      refreshWardrobeSelectors(preset.id);
    });
    wardrobePresetsEl.appendChild(btn);
  }

  for (const slot of wardrobe.slots) {
    const row = document.createElement("div");
    row.className = "slot-row";
    const lbl = document.createElement("span");
    lbl.className = "slot-label";
    lbl.textContent = slot.labelRu;
    const sel = document.createElement("select");
    sel.className = "slot-select";
    for (const item of slot.items) {
      const opt = document.createElement("option");
      opt.value = item.id;
      opt.textContent = item.labelRu;
      sel.appendChild(opt);
    }
    sel.value = wardrobe.getState().equipped[slot.id];
    sel.addEventListener("change", () => {
      wardrobe.equip(slot.id, sel.value);
      clothPhysics.repairSlot(slot.id);
      clothPhysics.applyImpulse(slot.id, (Math.random() - 0.5) * 42, -32);
      impulseBust((Math.random() - 0.5) * 8, -7);
      refreshWardrobeSelectors(null);
    });
    row.append(lbl, sel);
    wardrobeSlotsEl.appendChild(row);
    slotSelectMap.set(slot.id, sel);
  }
  refreshWardrobeSelectors(modelBundle.wardrobe.defaultPreset);

  // Pose Chips
  const poseChipsEl = document.getElementById("pose-chips");
  for (const pose of posesSpec.poses || []) {
    const btn = document.createElement("button");
    btn.className = `chip${pose.id === activePoseId ? " active" : ""}`;
    btn.dataset.pose = pose.id;
    btn.textContent = pose.labelRu;
    btn.addEventListener("click", () => {
      setPose(pose.id);
      impulseBust((Math.random() - 0.5) * 14, -12);
      clothPhysics.applyImpulse("all", (Math.random() - 0.5) * 38, -24);
    });
    poseChipsEl.appendChild(btn);
  }

  // Expressions chips
  const exprContainer = document.getElementById("expression-chips");
  for (const { name } of modelBundle.expressionsIndex) {
    const btn = document.createElement("button");
    btn.className = `chip${name === "neutral" ? " active" : ""}`;
    btn.dataset.expr = name;
    btn.textContent = EXPR_LABELS_RU[name] || name;
    btn.title = name;
    btn.addEventListener("click", () => {
      for (const b of exprContainer.querySelectorAll("button")) b.classList.remove("active");
      btn.classList.add("active");
      runtime.setExpression(name);
      impulseBust((Math.random() - 0.5) * 7, -6);
    });
    exprContainer.appendChild(btn);
  }

  // Motions chips (with synchronized voice cues & bust/cloth impulses!)
  const motionContainer = document.getElementById("motion-chips");
  for (const { id, kind } of modelBundle.motionsIndex) {
    const btn = document.createElement("button");
    btn.className = `chip${id === "idle" ? " active" : ""}`;
    btn.dataset.motion = id;
    btn.textContent = MOTION_LABELS_RU[id] || (kind === "loop" ? `${id} (цикл)` : id);
    btn.title = id;
    btn.addEventListener("click", () => {
      for (const b of motionContainer.querySelectorAll("button")) {
        if (b.dataset.motion !== "idle") b.classList.remove("active");
      }
      btn.classList.add("active");
      if (kind === "loop") {
        runtime.setIdleMotion(id);
        if (viewport3d) viewport3d.char.motion.playAction3D("idle");
      } else {
        runtime.playMotion(id, { restart: true });
        if (viewport3d) viewport3d.char.motion.playAction3D(id);
        playVoiceCue(id);
        setTimeout(() => btn.classList.remove("active"), 2300);
      }
      impulseBust((Math.random() - 0.5) * 14, -13);
      clothPhysics.applyImpulse("all", (Math.random() - 0.5) * 35, -22);
    });
    motionContainer.appendChild(btn);
  }

  // Audio / Voice controls
  const btnMic = document.getElementById("btn-mic-sync");
  btnMic.addEventListener("click", async () => {
    if (micStream) {
      stopMicCapture();
      return;
    }
    try {
      micStream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
        video: false,
      });
      const an = ensureAudioAnalyser();
      if (an) {
        const src = audioCtx.createMediaStreamSource(micStream);
        src.connect(an);
      }
      btnMic.classList.add("active");
      btnMic.textContent = "Микрофон: В ЭФИРЕ";
    } catch {
      hudStatus.textContent = "Доступ к микрофону отклонён или недоступен";
    }
  });

  const audioInput = document.getElementById("audio-file-input");
  document.getElementById("btn-audio-file").addEventListener("click", () => audioInput.click());
  audioInput.addEventListener("change", () => {
    const file = audioInput.files?.[0];
    if (!file) return;
    if (activeAudioElement) activeAudioElement.pause();
    const url = URL.createObjectURL(file);
    const audio = new Audio(url);
    const an = ensureAudioAnalyser();
    if (an) {
      const src = audioCtx.createMediaElementSource(audio);
      src.connect(an);
      an.connect(audioCtx.destination);
    }
    activeAudioElement = audio;
    audio.play();
  });

  document.addEventListener("visibilitychange", () => {
    if (document.hidden && micStream) stopMicCapture();
  });

  const btnTalk = document.getElementById("btn-talk-sim");
  btnTalk.addEventListener("click", () => {
    talkDemo = !talkDemo;
    btnTalk.classList.toggle("active", talkDemo);
    btnTalk.textContent = `Демо речи: ${talkDemo ? "ВКЛ" : "ВЫКЛ"}`;
    if (talkDemo) {
      startDemoSpeechLoop();
      showReactionToast("Голос Ай", "Привет! Я рада тебя видеть~ Давай поболтаем!");
    } else {
      stopDemoSpeechLoop();
    }
  });

  document.getElementById("btn-blink-now").addEventListener("click", () => {
    runtime.triggerBlink();
  });

  const mouthSlider = document.getElementById("mouth-slider");
  const mouthSliderVal = document.getElementById("mouth-slider-val");
  mouthSlider.addEventListener("input", () => {
    manualMouthOpen = Number(mouthSlider.value);
    mouthSliderVal.textContent = manualMouthOpen.toFixed(2);
  });

  // Quick Layer / Hair / Wardrobe Filter Chips (`#overlap-chips`)
  document.getElementById("overlap-chips").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-preset]");
    if (!btn) return;
    for (const b of e.currentTarget.querySelectorAll("button")) b.classList.remove("active");
    btn.classList.add("active");
    const preset = btn.dataset.preset;
    userZoom = 1.0;
    if (preset === "all") {
      wardrobe.applyPreset("gothic_canon");
      clothPhysics.repairAll();
      refreshWardrobeSelectors("gothic_canon");
      activeCamKey = "full";
      syncCameraChipUI("full");
    } else if (preset === "short-bob") {
      wardrobe.equip("hairStyle", "short_bob");
      refreshWardrobeSelectors(null);
      activeCamKey = "portrait";
      syncCameraChipUI("portrait");
    } else if (preset === "no-bangs") {
      wardrobe.equip("hairStyle", "open_forehead");
      refreshWardrobeSelectors(null);
      activeCamKey = "face";
      syncCameraChipUI("face");
    } else if (preset === "no-jacket") {
      wardrobe.equip("outerwear", "none");
      refreshWardrobeSelectors(null);
      activeCamKey = "portrait";
      syncCameraChipUI("portrait");
    } else if (preset === "no-outfit") {
      wardrobe.applyPreset("base_lingerie");
      clothPhysics.repairAll();
      refreshWardrobeSelectors("base_lingerie");
      activeCamKey = "full";
      syncCameraChipUI("full");
    }
    impulseBust((Math.random() - 0.5) * 9, -8);
  });

  // =========================================================================
  // Canvas Coordinate Conversion + Pixel-Exact Cloth Grab / Tear & Touch
  // =========================================================================
  function clientToWorld(clientX, clientY) {
    const rect = viewport.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const worldX = (sx - viewW * 0.5) / currentCamera.scale + currentCamera.cx;
    const worldY = (sy - viewH * 0.5) / currentCamera.scale + currentCamera.cy;
    return { worldX, worldY };
  }

  let latestBoneOffsets = {};
  let latestPartInverseApprox = new Map(); // `"slot:partKey"` -> `[dx, dy]`

  /**
   * Pixel-accurate topmost garment picker: ignores transparent gaps (like open biker jacket front)
   * so clicking on the white shirt between open jacket lapels grabs the shirt cleanly!
   */
  function findGarmentAtWorld(worldX, worldY) {
    const eq = wardrobe.getState().equipped;
    const checkOrder = ["outerwear", "top", "bottom", "legwear", "underwear"];
    for (const slotId of checkOrder) {
      const itemId = eq[slotId];
      if (!itemId || itemId === "none") continue;
      const parts = wardrobeAssets.items[slotId]?.[itemId];
      if (!parts) continue;
      for (const [partKey, meta] of Object.entries(parts)) {
        if (slotId === "underwear" && partKey === "bra" && eq.top !== "none") {
          const ts = clothPhysics.getSlotState("top");
          if (!ts || ts.tears.length === 0) continue;
        }
        if (slotId === "underwear" && partKey === "panties" && eq.bottom !== "none") {
          const bs = clothPhysics.getSlotState("bottom");
          if (!bs || bs.tears.length === 0) continue;
        }
        const [offX, offY] = latestPartInverseApprox.get(`${slotId}:${partKey}`) || [0, 0];
        const localX = worldX - offX;
        const localY = worldY - offY;
        if (
          localX >= meta.x - 8 &&
          localX <= meta.x + meta.w + 8 &&
          localY >= meta.y - 8 &&
          localY <= meta.y + meta.h + 8
        ) {
          const u = clamp((localX - meta.x) / Math.max(1, meta.w), 0, 1);
          const v = clamp((localY - meta.y) / Math.max(1, meta.h), 0, 1);
          if (samplePartAlpha(meta, u, v) >= 24) {
            return { slotId, partKey, u, v, w: meta.w, h: meta.h };
          }
        }
      }
    }
    return null;
  }

  let isGrabbingCloth = false;
  let lastWorldPointer = { worldX: 750, worldY: 380, inside: false };

  viewport.addEventListener(
    "wheel",
    (e) => {
      if (activeEngineMode !== "psd2d") return;
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.1 : 0.91;
      userZoom = clamp(userZoom * factor, 0.55, 4.5);
    },
    { passive: false },
  );

  canvas.addEventListener("pointerdown", (e) => {
    canvas.setPointerCapture?.(e.pointerId);
    const { worldX, worldY } = clientToWorld(e.clientX, e.clientY);
    lastWorldPointer = { worldX, worldY, inside: true };
    if (pointerTracking) {
      lookAt.setTargetFromCanvasPoint(worldX, worldY, 750, 324);
    }

    if (activeToolMode === "cloth" || e.shiftKey || e.button === 2) {
      const hitGarment = findGarmentAtWorld(worldX, worldY);
      if (hitGarment) {
        isGrabbingCloth = true;
        canvas.style.cursor = "grabbing";
        clothPhysics.startGrab(
          hitGarment.slotId,
          hitGarment.u,
          hitGarment.v,
          worldX,
          worldY,
          hitGarment.w,
          hitGarment.h,
          hitGarment.partKey,
        );
        if (hitGarment.slotId === "top" || hitGarment.slotId === "underwear") {
          impulseBust((hitGarment.u - 0.5) * 11, -7.5);
        }
        return;
      }
    }

    interaction.handlePointerDown(worldX, worldY, latestBoneOffsets);
  });

  canvas.addEventListener("pointermove", (e) => {
    const { worldX, worldY } = clientToWorld(e.clientX, e.clientY);
    lastWorldPointer = { worldX, worldY, inside: true };

    if (pointerTracking) {
      lookAt.setTargetFromCanvasPoint(worldX, worldY, 750, 324);
    }

    if (isGrabbingCloth) {
      const res = clothPhysics.updateGrab(worldX, worldY);
      if (res) {
        const pct = Math.round(clamp(res.tension, 0, 1.25) * 100);
        tensionBadge.textContent = `Натяжение: ${pct}%`;
        tensionBadge.classList.toggle("high", pct >= 70);
      }
    }
  });

  function finishPointer() {
    if (isGrabbingCloth) {
      isGrabbingCloth = false;
      clothPhysics.endGrab();
      canvas.style.cursor = activeToolMode === "cloth" ? "grab" : "crosshair";
      tensionBadge.textContent = "Натяжение: 0%";
      tensionBadge.classList.remove("high");
      impulseBust((Math.random() - 0.5) * 9, -8);
    }
    interaction.handlePointerUp();
  }

  canvas.addEventListener("pointerup", finishPointer);
  canvas.addEventListener("pointercancel", finishPointer);
  canvas.addEventListener("contextmenu", (e) => e.preventDefault());
  viewport.addEventListener("pointerleave", () => {
    lastWorldPointer.inside = false;
    lookAt.clearTarget();
  });

  // =========================================================================
  // Mobile Navigation & Telegram Media Pack Modal
  // =========================================================================
  const leftDrawer = document.getElementById("left-drawer");
  const rightDrawer = document.getElementById("right-drawer");
  const galleryModal = document.getElementById("gallery-modal");
  let galleryLoaded = false;

  async function openGalleryModal() {
    galleryModal.classList.add("open");
    if (galleryLoaded) return;
    try {
      const pack = await fetch("/renders/manifest.json").then((r) => r.json());
      const motGrid = document.getElementById("gallery-motions");
      const expGrid = document.getElementById("gallery-expressions");

      for (const [id, info] of Object.entries(pack.motions)) {
        const card = document.createElement("div");
        card.className = "media-item";
        card.innerHTML = `
          <img src="/renders/${info.file}" alt="${id}" loading="lazy" />
          <div class="media-caption"><span>▶ ${id}.gif</span><span>${Math.round(info.sizeBytes / 1024)} КБ</span></div>
        `;
        motGrid.appendChild(card);
      }

      for (const [name, info] of Object.entries(pack.expressions)) {
        const card = document.createElement("div");
        card.className = "media-item";
        card.innerHTML = `
          <img src="/renders/${info.file}" alt="${name}" loading="lazy" />
          <div class="media-caption"><span>${name}.png</span><span>${Math.round(info.sizeBytes / 1024)} КБ</span></div>
        `;
        expGrid.appendChild(card);
      }
      galleryLoaded = true;
    } catch {
      // Ignore if renders not built
    }
  }

  document.getElementById("btn-open-gallery").addEventListener("click", openGalleryModal);
  document.getElementById("btn-close-gallery").addEventListener("click", () => galleryModal.classList.remove("open"));

  document.getElementById("mobile-nav").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-mview]");
    if (!btn) return;
    for (const b of e.currentTarget.querySelectorAll("button")) b.classList.remove("active");
    btn.classList.add("active");
    const view = btn.dataset.mview;
    leftDrawer.classList.toggle("mobile-open", view === "controls");
    rightDrawer.classList.toggle("mobile-open", view === "layers");
    if (view === "gallery") openGalleryModal();
    else galleryModal.classList.remove("open");
  });

  // =========================================================================
  // Host Integration Bridge (Games, Telegram Mini Apps, Windows WPF, Android)
  // =========================================================================
  window.aiWidget = {
    setExpression(name) {
      runtime.setExpression(name);
      for (const b of exprContainer.querySelectorAll("button[data-expr]")) {
        b.classList.toggle("active", b.dataset.expr === name);
      }
    },
    playMotion(id) {
      runtime.playMotion(id, { restart: true });
      playVoiceCue(id);
      impulseBust((Math.random() - 0.5) * 12, -11);
    },
    setPose(poseId) {
      impulseBust((Math.random() - 0.5) * 12, -10);
      return setPose(poseId);
    },
    equipWardrobe(slotId, itemId) {
      const st = wardrobe.equip(slotId, itemId);
      refreshWardrobeSelectors(null);
      return st;
    },
    applyWardrobePreset(presetId) {
      const st = wardrobe.applyPreset(presetId);
      clothPhysics.repairAll();
      refreshWardrobeSelectors(presetId);
      return st;
    },
    setLookAtTarget(nx, ny) {
      lookAt.setTarget(nx, ny, 1.0);
    },
    tearCloth(slotId, u = 0.5, v = 0.55, pullAngle = 0.35, partKey = null) {
      const defaultPart =
        partKey ||
        (slotId === "top"
          ? "torso"
          : slotId === "bottom"
            ? "pelvis"
            : slotId === "outerwear"
              ? "lapelL"
              : slotId === "legwear"
                ? "legL"
                : "bra");
      return clothPhysics.addTear(slotId, u, v, { pullAngle, intensity: 1.0, partKey: defaultPart });
    },
    repairCloth() {
      clothPhysics.repairAll();
    },
    setIdle(enabled) {
      runtime.setIdleMotion(enabled ? "idle" : null);
    },
    setCamera(camKey) {
      if (CAMERA_BOXES[camKey]) {
        activeCamKey = camKey;
        userZoom = 1.0;
        syncCameraChipUI(camKey);
      }
      return activeCamKey;
    },
    cycleCamera() {
      const order = ["full", "portrait", "face"];
      activeCamKey = order[(order.indexOf(activeCamKey) + 1) % order.length];
      userZoom = 1.0;
      syncCameraChipUI(activeCamKey);
      return activeCamKey;
    },
    toggleSpeechDemo() {
      talkDemo = !talkDemo;
      btnTalk.classList.toggle("active", talkDemo);
      btnTalk.textContent = `Демо речи: ${talkDemo ? "ВКЛ" : "ВЫКЛ"}`;
      if (talkDemo) startDemoSpeechLoop();
      else stopDemoSpeechLoop();
      return talkDemo;
    },
    triggerBlink() {
      runtime.triggerBlink();
    },
    setEngineMode: (m) => applyEngineMode(m),
    setCamera3D: (c) => select3DCamera(c),
    viewport3d,
  };

  applyEngineMode(activeEngineMode);

  const [headPx, headPy] = rigBundle.pivots.head;
  const [bodyPx, bodyPy] = rigBundle.pivots.body;
  const [mouthPx, mouthPy] = rigBundle.pivots.mouth || [750.0, 395.5];

  // =========================================================================
  // Stencil-Composited Anime Eyes & Expressive Jaw-Synced Mouth Renderer
  // =========================================================================
  function drawClippedEye(mainCtx, prefix, isLeft, openRaw, smileRaw, gazeX, gazeY, breathPhase, exprName = "neutral") {
    const sc = layerById.get(`${prefix}_Sclera`);
    const ir = layerById.get(`${prefix}_Iris`);
    const pu = layerById.get(`${prefix}_Pupil`);
    const hl1 = layerById.get(`${prefix}_Highlight_Main`);
    const hl2 = layerById.get(`${prefix}_Highlight_Secondary`);
    const lashUp = layerById.get(`${prefix}_Lashes_Upper`);
    const lashLo = layerById.get(`${prefix}_Lashes_Lower`);
    if (!sc || !sc.visible) return;

    const open = clamp(openRaw, 0, 1.15);
    const smile = clamp(smileRaw || 0, 0, 1);
    const isAngry = exprName === "angry" || exprName === "annoyed";
    const isSad = exprName === "sad";
    const isSurprised = exprName === "surprised";
    const buf = isLeft ? eyeBufL : eyeBufR;
    const SS = 4.0;
    const originX = sc.x - 28;
    const originY = sc.y - 26;
    const ectx = buf.ctx;

    ectx.setTransform(1, 0, 0, 1, 0, 0);
    ectx.clearRect(0, 0, buf.canvas.width, buf.canvas.height);
    ectx.save();
    ectx.scale(SS, SS);
    ectx.translate(-originX, -originY);

    const openClamped = clamp(open, 0, 1.08);
    const closedT = 1.0 - Math.min(1.0, openClamped);

    const upperDropAt = (xWorld) => {
      const u = clamp((xWorld - sc.x) / Math.max(1, sc.w), 0, 1);
      // Inner-corner coordinate (`0` at nose bridge, `1` at outer temple):
      // EyeL sits at viewer-right (`x > 750`, inner corner is `u = 0`), EyeR sits at viewer-left (`x < 750`, inner corner is `u = 1`).
      const innerT = isLeft ? 1 - u : u;
      const angrySlant = isAngry ? (innerT - 0.35) * 6.8 : 0;
      const sadSlant = isSad ? (0.65 - innerT) * 4.5 : 0;
      const arch = Math.pow(Math.sin(Math.PI * u), 0.76);
      const happyCrescent = smile * closedT * (sc.h * 0.34) * arch;
      return (
        closedT * (sc.h * 0.80) * (0.12 + 0.88 * arch) -
        smile * (1.5 - 0.85 * arch) -
        happyCrescent +
        angrySlant +
        sadSlant
      );
    };
    const lowerLiftAt = (xWorld) => {
      const u = clamp((xWorld - sc.x) / Math.max(1, sc.w), 0, 1);
      const arch = Math.pow(Math.sin(Math.PI * u), 0.82);
      return closedT * (sc.h * 0.14) * arch + smile * (sc.h * 0.38) * arch;
    };

    if (openClamped > 0.055) {
      const scTexW = sc.img.naturalWidth || sc.img.width;
      const scTexH = sc.img.naturalHeight || sc.img.height;
      const scCols = 22;
      for (let c = 0; c < scCols; c++) {
        const t0 = c / scCols;
        const t1 = (c + 1) / scCols;
        const sx0 = Math.max(0, Math.floor(t0 * scTexW - (c > 0 ? 1 : 0)));
        const sx1 = Math.min(scTexW, Math.ceil(t1 * scTexW + (c < scCols - 1 ? 1 : 0)));
        const sw = sx1 - sx0;
        if (sw <= 0) continue;

        const dx0 = sc.x + (sx0 / scTexW) * sc.w - (c > 0 ? 0.18 : 0);
        const dw = (sw / scTexW) * sc.w + (c > 0 ? 0.18 : 0);
        const uMid = (t0 + t1) * 0.5;
        const xMid = sc.x + uMid * sc.w;
        const cornerPinch = (1.0 - Math.pow(Math.sin(Math.PI * uMid), 1.8)) * (closedT * 7.2 + smile * 3.0);
        const topDrop = upperDropAt(xMid) + cornerPinch;
        const botLift = lowerLiftAt(xMid) + cornerPinch * 0.45;
        const dh = sc.h - topDrop - botLift;
        if (dh > 0.35) {
          ectx.drawImage(sc.img, sx0, 0, sw, scTexH, dx0, sc.y + topDrop, dw, dh);
        }
      }

      ectx.globalCompositeOperation = "source-atop";
      const gx = gazeX * 6.2;
      const gy = -gazeY * 3.3 + closedT * 2.0 - smile * 1.0;

      if (ir?.visible) {
        const irScale = isSurprised ? 0.90 : 1.0;
        const icx = ir.x + gx + ir.w * 0.5;
        const icy = ir.y + gy + ir.h * 0.5;
        ectx.save();
        ectx.translate(icx, icy);
        ectx.scale(irScale, irScale);
        ectx.translate(-icx, -icy);
        ectx.drawImage(ir.img, ir.x + gx, ir.y + gy, ir.w, ir.h);
        ectx.restore();
      }
      if (pu?.visible) {
        const puPulse = (isSurprised ? 0.76 : 1.0) + Math.sin(breathPhase) * 0.04;
        const pcx = pu.x + gx + pu.w * 0.5;
        const pcy = pu.y + gy + pu.h * 0.5;
        ectx.save();
        ectx.translate(pcx, pcy);
        ectx.scale(puPulse, puPulse);
        ectx.translate(-pcx, -pcy);
        ectx.drawImage(pu.img, pu.x + gx, pu.y + gy, pu.w, pu.h);
        ectx.restore();
      }
      const hlAlpha = clamp((openClamped - 0.10) / 0.32, 0, 1);
      if (hlAlpha > 0.01) {
        ectx.globalAlpha = hlAlpha;
        if (hl2?.visible) ectx.drawImage(hl2.img, hl2.x + gx * 0.82, hl2.y + gy * 0.82, hl2.w, hl2.h);
        if (hl1?.visible) ectx.drawImage(hl1.img, hl1.x + gx * 0.72, hl1.y + gy * 0.72, hl1.w, hl1.h);
        // Glistening lower-lid tear shimmer on `sad`!
        if (isSad) {
          ectx.fillStyle = "rgba(255, 250, 255, 0.82)";
          ectx.beginPath();
          ectx.ellipse(sc.x + sc.w * 0.5, sc.y + sc.h * 0.78, sc.w * 0.24, 2.0, 0, 0, Math.PI * 2);
          ectx.fill();
        }
        ectx.globalAlpha = 1.0;
      }
      ectx.globalCompositeOperation = "source-over";
    }

    if (lashLo?.visible && openClamped > 0.08) {
      const loTexW = lashLo.img.naturalWidth || lashLo.img.width;
      const loTexH = lashLo.img.naturalHeight || lashLo.img.height;
      const loCols = 14;
      ectx.globalAlpha = clamp(openClamped * 1.15, 0, 1);
      for (let c = 0; c < loCols; c++) {
        const t0 = c / loCols;
        const t1 = (c + 1) / loCols;
        const sx0 = Math.max(0, Math.floor(t0 * loTexW - (c > 0 ? 1 : 0)));
        const sx1 = Math.min(loTexW, Math.ceil(t1 * loTexW + (c < loCols - 1 ? 1 : 0)));
        const sw = sx1 - sx0;
        if (sw <= 0) continue;
        const dx0 = lashLo.x + (sx0 / loTexW) * lashLo.w - (c > 0 ? 0.16 : 0);
        const dw = (sw / loTexW) * lashLo.w + (c > 0 ? 0.16 : 0);
        const xMid = lashLo.x + ((t0 + t1) * 0.5) * lashLo.w;
        ectx.drawImage(lashLo.img, sx0, 0, sw, loTexH, dx0, lashLo.y - lowerLiftAt(xMid), dw, lashLo.h);
      }
      ectx.globalAlpha = 1.0;
    }

    if (lashUp?.visible) {
      const upTexW = lashUp.img.naturalWidth || lashUp.img.width;
      const upTexH = lashUp.img.naturalHeight || lashUp.img.height;
      const upCols = 24;
      const squashH = lashUp.h * (1.0 - closedT * 0.18);
      const squashPadY = lashUp.h - squashH;
      for (let c = 0; c < upCols; c++) {
        const t0 = c / upCols;
        const t1 = (c + 1) / upCols;
        const sx0 = Math.max(0, Math.floor(t0 * upTexW - (c > 0 ? 1 : 0)));
        const sx1 = Math.min(upTexW, Math.ceil(t1 * upTexW + (c < upCols - 1 ? 1 : 0)));
        const sw = sx1 - sx0;
        if (sw <= 0) continue;
        const dx0 = lashUp.x + (sx0 / upTexW) * lashUp.w - (c > 0 ? 0.18 : 0);
        const dw = (sw / upTexW) * lashUp.w + (c > 0 ? 0.18 : 0);
        const xMid = lashUp.x + ((t0 + t1) * 0.5) * lashUp.w;
        const dyCol = upperDropAt(xMid);
        ectx.drawImage(lashUp.img, sx0, 0, sw, upTexH, dx0, lashUp.y + squashPadY * 0.65 + dyCol, dw, squashH);
      }
    }

    ectx.restore();
    mainCtx.drawImage(buf.canvas, originX, originY, buf.canvas.width / SS, buf.canvas.height / SS);
  }

  function drawClippedMouth(mainCtx, openRaw, formRaw) {
    const cav = layerById.get("Mouth_Cavity");
    const teeth = layerById.get("Mouth_Teeth");
    const tongue = layerById.get("Mouth_Tongue");
    const ulip = layerById.get("Mouth_UpperLip");
    if (!ulip?.visible && !cav?.visible) return;

    const open = clamp(openRaw || 0, 0, 1);
    const form = clamp(formRaw || 0, -1, 1);
    const SS = 4.0;
    const originX = mouthPx - 60;
    const originY = mouthPy - 40;
    const mctx = mouthBuf.ctx;

    mctx.setTransform(1, 0, 0, 1, 0, 0);
    mctx.clearRect(0, 0, mouthBuf.canvas.width, mouthBuf.canvas.height);
    mctx.save();
    mctx.scale(SS, SS);
    mctx.translate(-originX, -originY);

    const halfW = 15.2 + form * 4.2 + open * 2.0;
    const cornerLift = -form * 3.85 - 0.75;
    const midDip = 1.25 + form * 1.45;

    if (open > 0.035) {
      const openH = 1.8 + open * 21.5;
      const topY = mouthPy - open * 4.2;
      const botY = topY + openH;

      mctx.save();
      mctx.beginPath();
      mctx.moveTo(mouthPx - halfW, mouthPy + cornerLift * 0.65);
      mctx.quadraticCurveTo(mouthPx, topY - 1.2, mouthPx + halfW, mouthPy + cornerLift * 0.65);
      mctx.bezierCurveTo(
        mouthPx + halfW * 0.86,
        botY + 1.4,
        mouthPx - halfW * 0.86,
        botY + 1.4,
        mouthPx - halfW,
        mouthPy + cornerLift * 0.65,
      );
      mctx.closePath();
      mctx.fillStyle = "#5c1125";
      mctx.fill();

      mctx.clip();
      if (cav?.visible) mctx.drawImage(cav.img, mouthPx - halfW - 2, topY - 3, (halfW + 2) * 2, openH + 6);
      if (tongue?.visible) {
        mctx.fillStyle = "#e25d77";
        mctx.beginPath();
        mctx.ellipse(mouthPx, botY - openH * 0.16, halfW * 0.76, Math.max(2.6, openH * 0.48), 0, 0, Math.PI * 2);
        mctx.fill();
      }
      if (teeth?.visible && open > 0.10) {
        mctx.fillStyle = "#fdf8fa";
        mctx.beginPath();
        mctx.roundRect(mouthPx - halfW * 0.68, topY - 1.2, halfW * 1.36, Math.min(4.6, openH * 0.28), 1.6);
        mctx.fill();
      }
      mctx.restore();

      mctx.lineCap = "round";
      mctx.lineJoin = "round";
      mctx.strokeStyle = "rgba(104, 24, 44, 0.94)";
      mctx.lineWidth = 1.35;
      mctx.beginPath();
      mctx.moveTo(mouthPx - halfW, mouthPy + cornerLift * 0.65);
      mctx.quadraticCurveTo(mouthPx, topY - 1.2, mouthPx + halfW, mouthPy + cornerLift * 0.65);
      mctx.stroke();

      mctx.strokeStyle = "rgba(132, 42, 62, 0.65)";
      mctx.lineWidth = 1.05;
      mctx.beginPath();
      mctx.moveTo(mouthPx - halfW * 0.82, mouthPy + cornerLift * 0.65 + openH * 0.32);
      mctx.bezierCurveTo(
        mouthPx - halfW * 0.65,
        botY + 1.0,
        mouthPx + halfW * 0.65,
        botY + 1.0,
        mouthPx + halfW * 0.82,
        mouthPy + cornerLift * 0.65 + openH * 0.32,
      );
      mctx.stroke();

      mctx.fillStyle = "rgba(255, 235, 240, 0.55)";
      mctx.beginPath();
      mctx.ellipse(mouthPx, botY + 2.2, 4.8, 1.3, 0, 0, Math.PI * 2);
      mctx.fill();
    } else {
      mctx.fillStyle = "rgba(244, 152, 170, 0.36)";
      mctx.beginPath();
      mctx.ellipse(mouthPx, mouthPy + 3.1, 8.8, 2.4, 0, 0, Math.PI * 2);
      mctx.fill();

      mctx.fillStyle = "rgba(255, 246, 248, 0.60)";
      mctx.beginPath();
      mctx.ellipse(mouthPx, mouthPy + 3.5, 3.3, 0.9, 0, 0, Math.PI * 2);
      mctx.fill();

      mctx.lineCap = "round";
      mctx.strokeStyle = "rgba(110, 28, 48, 0.94)";
      mctx.lineWidth = 1.38;
      mctx.beginPath();
      mctx.moveTo(mouthPx - halfW, mouthPy + cornerLift);
      mctx.bezierCurveTo(
        mouthPx - halfW * 0.45,
        mouthPy + midDip,
        mouthPx + halfW * 0.45,
        mouthPy + midDip,
        mouthPx + halfW,
        mouthPy + cornerLift,
      );
      mctx.stroke();

      mctx.fillStyle = "rgba(104, 24, 44, 0.88)";
      for (const sgn of [-1, 1]) {
        mctx.beginPath();
        mctx.arc(mouthPx + sgn * halfW, mouthPy + cornerLift, 1.05, 0, Math.PI * 2);
        mctx.fill();
      }
    }

    mctx.restore();
    mainCtx.drawImage(mouthBuf.canvas, originX, originY, mouthBuf.canvas.width / SS, mouthBuf.canvas.height / SS);
  }

  // =========================================================================
  // Realistic Fibrous Slit Tear Polygon & Continuous Triangle Cloth Renderer
  // =========================================================================
  function buildFibrousSlitPolygon(cx, cy, halfLen, halfGap, angle, seed) {
    const pts = [];
    const segs = 14;
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);

    // Upper ragged lip of the fabric slit (-halfLen -> +halfLen)
    for (let i = 0; i <= segs; i++) {
      const s = (i / segs) * 2 - 1; // -1..1
      const env = Math.pow(Math.max(0, 1 - s * s), 0.65); // sharp tapered rip tips!
      const fiber = Math.sin(i * 19.7 + seed * 313.1) * 0.34 + Math.cos(i * 43.3 + seed * 97.7) * 0.18;
      const lx = s * halfLen;
      const ly = -halfGap * env * (1 + fiber);
      pts.push([cx + lx * cosA - ly * sinA, cy + lx * sinA + ly * cosA]);
    }
    // Lower ragged lip (+halfLen -> -halfLen)
    for (let i = segs - 1; i >= 1; i--) {
      const s = (i / segs) * 2 - 1;
      const env = Math.pow(Math.max(0, 1 - s * s), 0.65);
      const fiber = Math.sin(i * 23.1 + seed * 179.9) * 0.34 + Math.cos(i * 37.9 + seed * 53.3) * 0.18;
      const lx = s * halfLen;
      const ly = halfGap * env * (1 + fiber);
      pts.push([cx + lx * cosA - ly * sinA, cy + lx * sinA + ly * cosA]);
    }
    return pts;
  }

  function drawDeformableGarment(
    mainCtx,
    part,
    slotId,
    partKey,
    pointTransformFn,
    meshCols = 10,
    meshRows = 12,
    seamWorldPx = 1.0,
  ) {
    if (!part?.img) return;
    const slotState = clothPhysics.getSlotState(slotId);
    const isPrimaryPart =
      partKey === "torso" || partKey === "pelvis" || partKey === "lapelL" || partKey === "legL" || partKey === "bra";
    const partTears = slotState
      ? slotState.tears.filter((t) => (t.partKey ? t.partKey === partKey : isPrimaryPart))
      : [];
    const hasTears = partTears.length > 0;

    // Bilinear cloth displacement + anatomical skeletal skinning at any point!
    const gCols = slotState ? slotState.cols - 1 : 1;
    const gRows = slotState ? slotState.rows - 1 : 1;

    const evalDeformedPoint = (wx, wy, uNorm, vNorm) => {
      const [sx, sy] = pointTransformFn(wx, wy, uNorm, vNorm);
      if (!slotState) return [sx, sy];
      const gx = clamp(uNorm, 0, 1) * gCols;
      const gy = clamp(vNorm, 0, 1) * gRows;
      const c0 = Math.min(gCols - 1, Math.floor(gx));
      const r0 = Math.min(gRows - 1, Math.floor(gy));
      const tx = gx - c0;
      const ty = gy - r0;
      const i00 = r0 * slotState.cols + c0;
      const i10 = i00 + 1;
      const i01 = i00 + slotState.cols;
      const i11 = i01 + 1;
      const cdx =
        (slotState.dx[i00] * (1 - tx) + slotState.dx[i10] * tx) * (1 - ty) +
        (slotState.dx[i01] * (1 - tx) + slotState.dx[i11] * tx) * ty;
      const cdy =
        (slotState.dy[i00] * (1 - tx) + slotState.dy[i10] * tx) * (1 - ty) +
        (slotState.dy[i01] * (1 - tx) + slotState.dy[i11] * tx) * ty;
      return [sx + cdx, sy + cdy];
    };

    // Untorn cloth renders directly via continuous shared-vertex 2D affine triangles!
    if (!hasTears) {
      drawSkinnedMesh(mainCtx, part.img, part.x, part.y, part.w, part.h, meshCols, meshRows, evalDeformedPoint, seamWorldPx);
      return;
    }

    // Torn cloth composites onto high-DPI offscreen buffer so fibrous slit tears
    // cleanly reveal underlying satin lingerie or porcelain skin + cast subtle rim shadow!
    const pad = 180;
    const SS = 1.75;
    const reqW = Math.min(1500, Math.ceil((part.w + pad * 2) * SS));
    const reqH = Math.min(1900, Math.ceil((part.h + pad * 2) * SS));
    if (clothBuf.canvas.width < reqW || clothBuf.canvas.height < reqH) {
      clothBuf.canvas.width = Math.max(clothBuf.canvas.width, reqW);
      clothBuf.canvas.height = Math.max(clothBuf.canvas.height, reqH);
    }

    const cctx = clothBuf.ctx;
    const originX = part.x - pad;
    const originY = part.y - pad;
    cctx.setTransform(1, 0, 0, 1, 0, 0);
    cctx.clearRect(0, 0, reqW, reqH);
    cctx.save();
    cctx.scale(SS, SS);
    cctx.translate(-originX, -originY);

    drawSkinnedMesh(cctx, part.img, part.x, part.y, part.w, part.h, meshCols + 2, meshRows + 2, evalDeformedPoint, 0.72);

    // Carve realistic directional fibrous fabric slits + frayed yarn threads!
    for (const tear of partTears) {
      const restX = part.x + tear.u * part.w;
      const restY = part.y + tear.v * part.h;
      const [tcx, tcy] = evalDeformedPoint(restX, restY, tear.u, tear.v);
      const halfLen = Math.max(20, tear.radiusU * Math.max(part.w, 220) * 1.25);
      const halfGap = Math.max(5.5, tear.radiusV * Math.max(part.h, 220) * 1.05);
      const poly = buildFibrousSlitPolygon(tcx, tcy, halfLen, halfGap, tear.angle, tear.seed);

      // 1. Dark frayed edge + pale stretched yarn threads strictly inside existing fabric alpha
      cctx.globalCompositeOperation = "source-atop";
      cctx.beginPath();
      poly.forEach(([px, py], idx) => (idx === 0 ? cctx.moveTo(px, py) : cctx.lineTo(px, py)));
      cctx.closePath();
      cctx.lineJoin = "round";
      cctx.lineWidth = 4.6;
      cctx.strokeStyle = "rgba(28, 12, 20, 0.82)";
      cctx.stroke();

      cctx.lineWidth = 1.9;
      cctx.strokeStyle = "rgba(235, 224, 230, 0.42)";
      cctx.stroke();

      // 2. Carve out the slit opening to expose satin underwear / porcelain skin underneath!
      cctx.globalCompositeOperation = "destination-out";
      cctx.fillStyle = "#000";
      cctx.fill();

      // 3. Draw delicate frayed cross-threads spanning partway across narrow parts of the rip!
      cctx.globalCompositeOperation = "source-over";
      const cosA = Math.cos(tear.angle);
      const sinA = Math.sin(tear.angle);
      cctx.strokeStyle = "rgba(220, 210, 218, 0.36)";
      cctx.lineWidth = 0.85;
      for (let f = -2; f <= 2; f++) {
        if (f === 0) continue;
        const s = f * 0.34;
        const env = Math.pow(Math.max(0, 1 - s * s), 0.65) * 0.82;
        const lx = s * halfLen;
        const ly0 = -halfGap * env;
        const ly1 = halfGap * env;
        cctx.beginPath();
        cctx.moveTo(tcx + lx * cosA - ly0 * sinA, tcy + lx * sinA + ly0 * cosA);
        cctx.lineTo(tcx + lx * cosA - ly1 * sinA, tcy + lx * sinA + ly1 * cosA);
        cctx.stroke();
      }
    }
    cctx.globalCompositeOperation = "source-over";
    cctx.restore();

    mainCtx.drawImage(clothBuf.canvas, 0, 0, reqW, reqH, originX, originY, reqW / SS, reqH / SS);
  }

  // =========================================================================
  // Main 60-FPS Living Character Loop
  // =========================================================================
  let lastTime = performance.now();
  let prevBodyYawX = 0;

  function renderFrame(now) {
    if (document.hidden || window.__aiHostPaused) {
      setTimeout(() => requestAnimationFrame(renderFrame), 250);
      return;
    }

    const dtMs = Math.min(50, Math.max(1, now - lastTime));
    const dtSec = dtMs / 1000;
    lastTime = now;

    // Smooth camera framing + zoom
    const desiredCamera = computeTargetCamera(activeCamKey, userZoom);
    const camAlpha = 1 - Math.exp(-dtMs * 0.015);
    currentCamera.cx += (desiredCamera.cx - currentCamera.cx) * camAlpha;
    currentCamera.cy += (desiredCamera.cy - currentCamera.cy) * camAlpha;
    currentCamera.scale += (desiredCamera.scale - currentCamera.scale) * camAlpha;

    // Step 1: Audio Lip-Sync (Mic, Audio File, or Formant Voice Synth!)
    let liveAudioEnvelope = 0;
    if (analyser && (micStream || talkDemo || (activeAudioElement && !activeAudioElement.paused))) {
      analyser.getFloatTimeDomainData(pcmBuffer);
      liveAudioEnvelope = lipSyncDetector.updateFromSamples(pcmBuffer, dtMs);
      if (micStream || activeAudioElement) {
        mouthSliderVal.textContent = liveAudioEnvelope.toFixed(2);
      }
    }
    const fallbackSpeechWave = talkDemo
      ? Math.max(0, 0.42 + 0.45 * Math.sin(now * 0.015) * Math.cos(now * 0.0068))
      : 0;
    const mouthOpenInput = Math.max(manualMouthOpen, fallbackSpeechWave, liveAudioEnvelope);

    // Step 2: 3-Tier Look-At + Hover/Stare + Touch Reactions
    const lookStep = lookAt.step(dtSec);
    if (lastWorldPointer.inside && !isGrabbingCloth) {
      interaction.handleHover(lastWorldPointer.worldX, lastWorldPointer.worldY, dtSec, latestBoneOffsets);
    }
    const interStep = interaction.step(dtSec);

    const inputs = { ...(pointerTracking ? lookStep.trackingInputs : {}) };
    if (mouthOpenInput > 0.005) {
      inputs["speech.mouthOpen"] = mouthOpenInput;
      inputs["audio.mouthOpen"] = mouthOpenInput;
    }

    const frame = runtime.update(inputs, dtMs);

    // Compose active Full-Body Pose ADDITIVELY on top of Motion & Look-At (attenuated when a foreground arm motion plays!)
    const status = runtime.getStatus();
    const isOneShotMotion = Boolean(status.motion && status.motion !== "idle" && status.motionPlaying);
    const poseArmScale = isOneShotMotion ? Math.max(0, 1 - (status.motionWeight || 0)) : 1.0;

    const targetPose = poseById.get(activePoseId)?.parameters || {};
    const poseLambda = 1 - Math.exp(-7.5 * dtSec);
    for (const def of modelBundle.parameterDefinitions) {
      const pid = def.id;
      const isLimb =
        pid.startsWith("ParamArm") ||
        pid.startsWith("ParamForearm") ||
        pid === "ParamHipSway" ||
        pid === "ParamLegShift";
      if (isLimb) {
        const tgt = (targetPose[pid] ?? def.default) * poseArmScale;
        currentPoseParams[pid] =
          (currentPoseParams[pid] ?? def.default) + (tgt - (currentPoseParams[pid] ?? def.default)) * poseLambda;
        frame[pid] = clamp(
          (frame[pid] ?? 0) + currentPoseParams[pid] + (lookStep.extraParameters?.[pid] ?? 0),
          def.min,
          def.max,
        );
      } else if (targetPose[pid] !== undefined) {
        const tgt = targetPose[pid] * poseArmScale;
        currentPoseParams[pid] = (currentPoseParams[pid] ?? 0) + (tgt - (currentPoseParams[pid] ?? 0)) * poseLambda;
        frame[pid] = clamp((frame[pid] ?? 0) + currentPoseParams[pid], def.min, def.max);
      } else if (currentPoseParams[pid]) {
        currentPoseParams[pid] *= 1 - poseLambda;
        frame[pid] = clamp((frame[pid] ?? 0) + currentPoseParams[pid], def.min, def.max);
      }
    }

    // Add speech cadence head/brow liveliness when speaking!
    if (mouthOpenInput > 0.08) {
      frame.ParamAngleY = clamp((frame.ParamAngleY ?? 0) + Math.sin(now * 0.009) * 2.8 * mouthOpenInput, -30, 30);
      frame.ParamAngleZ = clamp((frame.ParamAngleZ ?? 0) + Math.cos(now * 0.006) * 2.2 * mouthOpenInput, -30, 30);
    }

    // Step 3: 2D Dual-Spring Soft-Body Bust Solver (inertia + breath + arm swing + touch!)
    const breathVal = frame.ParamBreath ?? 0;
    const breathY = -breathVal * 4.2;
    const bodyYawX = (frame.ParamBodyAngleX ?? 0) * 0.52;
    const bodyPitchY = -(frame.ParamBodyAngleY ?? 0) * 0.45;
    const bodyRollRad = ((frame.ParamBodyAngleZ ?? 0) * 0.28 * Math.PI) / 180;

    const armLDeg = (frame.ParamArmLAngle ?? 0) + Math.sin(now * 0.0018) * 1.2;
    const armRDeg = (frame.ParamArmRAngle ?? 0) - Math.sin(now * 0.0018) * 1.2;
    const foreLDeg = frame.ParamForearmLAngle ?? 0;
    const foreRDeg = frame.ParamForearmRAngle ?? 0;
    const hipSwayPx = (frame.ParamHipSway ?? 0) * 1.35;
    const legShiftPx = (frame.ParamLegShift ?? 0) * 0.95;

    // World anchor of ribcage driving inertial bust acceleration
    const chestAnchorX = bodyYawX + hipSwayPx * 0.22 + (armLDeg + armRDeg) * 0.14;
    const chestAnchorY = breathY + bodyPitchY - Math.abs(armLDeg - armRDeg) * 0.06;
    const velAnchorX = (chestAnchorX - bustSpring.prevAnchorX) / Math.max(0.008, dtSec);
    const velAnchorY = (chestAnchorY - bustSpring.prevAnchorY) / Math.max(0.008, dtSec);
    const accAnchorX = clamp((velAnchorX - bustSpring.prevVelX) / Math.max(0.008, dtSec), -450, 450);
    const accAnchorY = clamp((velAnchorY - bustSpring.prevVelY) / Math.max(0.008, dtSec), -550, 550);
    bustSpring.prevAnchorX = chestAnchorX;
    bustSpring.prevAnchorY = chestAnchorY;
    bustSpring.prevVelX = velAnchorX;
    bustSpring.prevVelY = velAnchorY;

    // Underdamped soft-body spring (natural ~2.6 Hz anime bounce with clean settle)
    const kBustX = 185.0;
    const dBustX = 9.2;
    const kBustY = 215.0;
    const dBustY = 8.6;
    bustSpring.vx += (-kBustX * bustSpring.x - dBustX * bustSpring.vx - accAnchorX * 0.045) * dtSec;
    bustSpring.vy += (-kBustY * bustSpring.y - dBustY * bustSpring.vy - accAnchorY * 0.055) * dtSec;
    bustSpring.x = clamp(bustSpring.x + bustSpring.vx * dtSec, -1.25, 1.25);
    bustSpring.y = clamp(bustSpring.y + bustSpring.vy * dtSec, -1.35, 1.35);

    frame.ParamCheek = clamp((frame.ParamCheek ?? 0) + interStep.blushBoost, 0, 1);
    frame.ParamBustX = clamp((frame.ParamBustX ?? 0) * 0.35 + bustSpring.x + interStep.bustImpulseX, -1, 1);
    frame.ParamBustY = clamp((frame.ParamBustY ?? 0) * 0.35 - bustSpring.y + interStep.bustImpulseY, -1, 1);

    const bodyVelX = (bodyYawX - prevBodyYawX) / Math.max(0.008, dtSec);
    prevBodyYawX = bodyYawX;
    clothPhysics.step(dtSec, { vx: bodyVelX * 0.65, vy: velAnchorY * 0.35 });

    const exprRu = EXPR_LABELS_RU[status.expression] || status.expression || "Спокойствие";
    const poseRu = poseById.get(activePoseId)?.labelRu || "Стойка";
    hudExpr.textContent = `Эмоция: ${exprRu} · Поза: ${poseRu}`;

    for (const [id, entry] of paramDom.entries()) {
      const val = frame[id] ?? entry.def.default;
      const pct = ((val - entry.def.min) / (entry.def.max - entry.def.min)) * 100;
      entry.fill.style.width = `${clamp(pct, 0, 100)}%`;
      entry.val.textContent = val.toFixed(2);
    }

    // =======================================================================
    // Primary 3D 360° WebGL Render Path (59-bone skeleton + 3D wardrobe + physics)
    // =======================================================================
    if (viewport3d && activeEngineMode !== "psd2d") {
      frame._expression = status.expression || "neutral";
      viewport3d.renderFrame(dtSec, frame);
      requestAnimationFrame(renderFrame);
      return;
    }

    // =======================================================================
    // Secondary 2D 92-Layer PSD Inspector Path
    // =======================================================================
    const angleX = frame.ParamAngleX ?? 0;
    const angleY = frame.ParamAngleY ?? 0;
    const angleZ = frame.ParamAngleZ ?? 0;
    const headYawX = angleX * 0.38;
    const headPitchY = -angleY * 0.28;
    const headRollRad = (angleZ * 0.32 * Math.PI) / 180;
    const totalHeadRot = headRollRad + bodyRollRad * 0.45;
    const cosH = Math.cos(totalHeadRot);
    const sinH = Math.sin(totalHeadRot);

    const bustDispX = (frame.ParamBustX ?? 0) * 11.5;
    const bustDispY = -(frame.ParamBustY ?? 0) * 13.5 + breathVal * 2.2;
    const skirtSwayPx = (frame.ParamSkirtSway ?? 0) * 12.0 + (frame.ParamJacket ?? 0) * 5.5;
    const breeze = Math.sin(now * 0.0017) * 2.2;
    const breathPhase = now * 0.0022;

    // 1. Continuous Spine + Neck + Ribcage + Pelvis Point Transform
    const transformSpineBase = (wx, wy) => {
      // Smooth head-neck coupling above collarbones (y < 512)
      const neckW = (1 - smoothstep(415, 515, wy)) * 0.72;
      const waistW = smoothstep(520, 935, wy);
      const ribBreathScale = 1 + breathVal * 0.014 * Math.exp(-(((wy - 615) / 110) ** 2));

      const rxBody = (wx - bodyPx) * ribBreathScale;
      const ryBody = wy - bodyPy;
      const cosB = Math.cos(bodyRollRad * (1 - waistW * 0.65));
      const sinB = Math.sin(bodyRollRad * (1 - waistW * 0.65));

      let nx = bodyPx + rxBody * cosB - ryBody * sinB;
      let ny = bodyPy + rxBody * sinB + ryBody * cosB;

      nx += bodyYawX * (1 - 0.38 * waistW) + hipSwayPx * waistW;
      ny += (breathY + bodyPitchY) * (1 - 0.62 * waistW);

      if (neckW > 0.001) {
        const neckBendX = -Math.sin(totalHeadRot) * (wy - headPy) * 0.55;
        nx += (headYawX + neckBendX) * neckW;
        ny += headPitchY * 0.85 * neckW;
      }
      return [nx, ny];
    };

    // 2. Torso + Volumetric 2D Soft-Body Bust Field (squash & stretch + bounce!)
    const transformTorsoBustPoint = (wx, wy) => {
      const [bx, by] = transformSpineBase(wx, wy);
      const radialY = (wy - 624.0) / 86.0;
      const radialX = (Math.abs(wx - 750.0) - 52.0) / 88.0;
      const bustWeight =
        Math.exp(-(radialY * radialY)) *
        Math.exp(-Math.max(0, radialX) * Math.max(0, radialX)) *
        smoothstep(525, 575, wy) *
        (1 - smoothstep(690, 755, wy));
      if (bustWeight < 0.002) return [bx, by];

      // Subtle volumetric squash-and-stretch when bouncing vertically!
      const stretchScaleX = 1 - clamp(bustDispY / 95.0, -0.06, 0.06) * bustWeight;
      const sx = 750.0 + (bx - 750.0) * stretchScaleX + bustDispX * bustWeight;
      const sy = by + bustDispY * bustWeight;
      return [sx, sy];
    };

    // 3. True 2-Bone Rotational Linear Blend Skinning for Arms & Sleeves (ZERO Stair-Steps!)
    const makeArmPointTransform = (isLeft) => {
      const [shX, shY] = isLeft ? skelPivots.shoulderL : skelPivots.shoulderR;
      const [elX, elY] = isLeft ? skelPivots.elbowL : skelPivots.elbowR;
      const degUpper = isLeft ? armLDeg : armRDeg;
      const degFore = isLeft ? foreLDeg : foreRDeg;

      // Exact verified screen-space angles (`armL < 0` = outward right; `armR > 0` = outward left)
      const thUpper = (degUpper * 1.38 * Math.PI) / 180;
      const thFore = (degFore * 1.48 * Math.PI) / 180;

      const [shWorldX, shWorldY] = transformSpineBase(shX, shY);
      const shShiftX = shWorldX - shX;
      const shShiftY = shWorldY - shY;

      const cosU = Math.cos(thUpper);
      const sinU = Math.sin(thUpper);
      const rotElX = shX + (elX - shX) * cosU - (elY - shY) * sinU;
      const rotElY = shY + (elX - shX) * sinU + (elY - shY) * cosU;

      // Natural 3D forearm foreshortening when folding arms forward across chest (`protective_cover`)
      const bothInward = isLeft ? degUpper > 6 && degFore > 24 : degUpper < -6 && degFore < -24;
      const foreShorten = bothInward ? 1.0 - 0.42 * clamp((Math.abs(degFore) - 24) / 42, 0, 1) : 1.0;

      return (wx, wy) => {
        const wShoulder = smoothstep(shY - 34, shY + 42, wy);
        const wElbow = smoothstep(elY - 54, elY + 54, wy);

        // Smoothly interpolate joint angle along shoulder & elbow skinning envelopes
        const a1 = thUpper * wShoulder;
        const c1 = Math.cos(a1);
        const s1 = Math.sin(a1);

        let px = shX + (wx - shX) * c1 - (wy - shY) * s1;
        let py = shY + (wx - shX) * s1 + (wy - shY) * c1;

        if (wElbow > 0.001 && Math.abs(thFore) > 0.001) {
          const curElX = shX + (elX - shX) * c1 - (elY - shY) * s1;
          const curElY = shY + (elX - shX) * s1 + (elY - shY) * c1;
          const a2 = thFore * wElbow;
          const c2 = Math.cos(a2);
          const s2 = Math.sin(a2);
          const scaleFore = 1.0 - (1.0 - foreShorten) * wElbow;
          const fx = (px - curElX) * scaleFore;
          const fy = (py - curElY) * scaleFore;
          px = curElX + fx * c2 - fy * s2;
          py = curElY + fx * s2 + fy * c2;
        }

        return [px + shShiftX, py + shShiftY];
      };
    };

    const transformArmL = makeArmPointTransform(true);
    const transformArmR = makeArmPointTransform(false);

    // Record approximate wrist/elbow world offsets for interactive hit-zones & cloth picking
    const [elWorldLX, elWorldLY] = transformArmL(skelPivots.elbowL[0], skelPivots.elbowL[1]);
    const [elWorldRX, elWorldRY] = transformArmR(skelPivots.elbowR[0], skelPivots.elbowR[1]);

    // 4. Continuous 2-Bone Contrapposto Leg, Stocking & Boot Point Transform
    const transformLegPoint = (wx, wy) => {
      const hipBell = Math.sin(clamp((wy - 860) / 1360, 0, 1) * Math.PI);
      const ankleT = smoothstep(980, 2180, wy);
      const kneeBendX = Math.sin(clamp((wy - 980) / 1120, 0, 1) * Math.PI) * (legShiftPx * 0.28);
      const dx =
        bodyYawX * (1 - ankleT) * 0.55 +
        hipSwayPx * (0.42 + 0.58 * hipBell) * (1 - ankleT * 0.78) +
        legShiftPx * ankleT +
        kneeBendX;
      const dy = (breathY + bodyPitchY) * 0.38 * (1 - ankleT);
      return [wx + dx, wy + dy];
    };

    // 5. Skirt / Shorts Sway + Contrapposto Field
    const transformSkirtPoint = (wx, wy) => {
      const [lx, ly] = transformLegPoint(wx, wy);
      const hemT = clamp((wy - 880) / 340, 0, 1);
      const flareScale = 1 + Math.abs(skirtSwayPx) * 0.004 * hemT;
      const sx = 750 + (lx - 750) * flareScale + (skirtSwayPx + breeze * 0.65) * hemT * hemT;
      return [sx, ly];
    };

    // 6. Head-Rotated + Tip-Swaying Hair Transform (`01_BackHair`, `short_bob`, `open_forehead`)
    const transformHeadPoint = (wx, wy, tipSwayX = 0, swayStartY = 360, swaySpan = 340) => {
      const rx = wx - headPx;
      const ry = wy - headPy;
      const rotX = headPx + rx * cosH - ry * sinH + bodyYawX + headYawX;
      const rotY = headPy + rx * sinH + ry * cosH + breathY + bodyPitchY + headPitchY;
      const t = clamp((wy - swayStartY) / swaySpan, 0, 1);
      return [rotX + tipSwayX * t * t, rotY];
    };

    latestBoneOffsets = {
      head: { dx: bodyYawX + headYawX, dy: breathY + bodyPitchY + headPitchY },
      torso: { dx: bodyYawX, dy: breathY + bodyPitchY },
      pelvis: { dx: bodyYawX * 0.55 + hipSwayPx, dy: breathY * 0.35 },
      legs: { dx: hipSwayPx * 0.45 + legShiftPx * 0.5, dy: 0 },
      armL: { dx: elWorldLX - skelPivots.elbowL[0], dy: elWorldLY - skelPivots.elbowL[1] },
      armR: { dx: elWorldRX - skelPivots.elbowR[0], dy: elWorldRY - skelPivots.elbowR[1] },
    };

    // Cache part center offsets so `findGarmentAtWorld` tracks posed arms/hips accurately!
    latestPartInverseApprox.clear();
    const recordApprox = (slotId, partKey, part, fn) => {
      if (!part) return;
      const cx = part.x + part.w * 0.5;
      const cy = part.y + part.h * 0.5;
      const [nx, ny] = fn(cx, cy, 0.5, 0.5);
      latestPartInverseApprox.set(`${slotId}:${partKey}`, [nx - cx, ny - cy]);
    };

    // =======================================================================
    // Composite Frame to Main HiDPI Canvas
    // =======================================================================
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.translate(viewW * 0.5, viewH * 0.5);
    ctx.scale(currentCamera.scale, currentCamera.scale);
    ctx.translate(-currentCamera.cx, -currentCamera.cy);

    const eyeLOpen = frame.ParamEyeLOpen ?? 1;
    const eyeROpen = frame.ParamEyeROpen ?? 1;
    const eyeLSmile = frame.ParamEyeLSmile ?? 0;
    const eyeRSmile = frame.ParamEyeRSmile ?? 0;
    const gazeX = frame.ParamEyeBallX ?? 0;
    const gazeY = frame.ParamEyeBallY ?? 0;
    const mouthOpen = frame.ParamMouthOpenY ?? 0;
    const mouthForm = frame.ParamMouthForm ?? 0;
    const cheekBlush = frame.ParamCheek ?? 0;
    const hairFront = frame.ParamHairFront ?? 0;
    const hairSideL = frame.ParamHairSideL ?? 0;
    const hairSideR = frame.ParamHairSideR ?? 0;

    const eq = wardrobe.getState().equipped;
    const hs = eq.hairStyle || "full_bangs";
    const devScale = Math.max(0.28, currentCamera.scale * dpr);
    const seamOpaquePx = 1.18 / devScale;
    const seamSheerPx = 0.44 / devScale;

    // 1. Optional Background Red Glow (`11_Effects`)
    const redGlow = layerById.get("Effect_RedGlow");
    if (redGlow?.visible && eq.effects !== "none") {
      ctx.save();
      ctx.globalAlpha = 0.82;
      ctx.drawImage(redGlow.img, redGlow.x, redGlow.y, redGlow.w, redGlow.h);
      ctx.restore();
    }

    // 2. Back Hair (`short_bob.bobBack` OR flowing `01_BackHair` triangle meshes)
    if (hs === "short_bob") {
      const bobBack = wardrobeAssets.items.hairStyle?.short_bob?.bobBack;
      if (bobBack?.img) {
        const bobSway = (hairSideL + hairSideR) * 5.5 + breeze * 0.75;
        drawSkinnedMesh(
          ctx,
          bobBack.img,
          bobBack.x,
          bobBack.y,
          bobBack.w,
          bobBack.h,
          6,
          8,
          (wx, wy) => transformHeadPoint(wx, wy, bobSway, 280, 240),
          seamOpaquePx,
        );
      }
    } else if (hs !== "none") {
      for (const layer of groupsMap.get("01_BackHair") || []) {
        if (!layer.visible) continue;
        const sideForce = layer.id.includes("Left")
          ? hairSideL * 13.0
          : layer.id.includes("Right")
            ? hairSideR * 13.0
            : (hairSideL + hairSideR) * 6.5;
        const bhTipBendX = sideForce + breeze * 1.4 - angleX * 0.24;
        const bhWaveX = Math.sin(now * 0.0022 + (layer.id.includes("Left") ? 0.8 : -0.8)) * 1.8;

        drawSkinnedMesh(
          ctx,
          layer.img,
          layer.x,
          layer.y,
          layer.w,
          layer.h,
          5,
          14,
          (wx, wy) => {
            const headW = 1 - smoothstep(headPy - 10, headPy + 310, wy);
            const [hx, hy] = transformHeadPoint(wx, wy, 0);
            const flowT = clamp((wy - 500.0) / 880.0, 0.0, 1.0);
            const bx = wx + bodyYawX * 0.72 - angleX * 0.14 + bhTipBendX * flowT * flowT + bhWaveX * Math.sin(flowT * Math.PI);
            const by = wy + breathY * 0.82;
            return [hx * headW + bx * (1 - headW), hy * headW + by * (1 - headW)];
          },
          seamOpaquePx,
        );
      }
    }

    // 3. Seamless Volumetric Base Body (`seamlessBody.{legL, legR, torso, armL, armR}` + Soft-Body Bust)
    const bodyGroup = groupsMap.get("02_Body") || [];
    const anyBodyVisible = bodyGroup.some((l) => l.visible);
    const sb = wardrobeAssets.seamlessBody;
    // Hide bare feet inside boots/shoes (`vMax = 0.795`, `y <= 1985`) so zero bare skin peeks past footwear!
    const legVMax = eq.footwear && eq.footwear !== "none" ? 0.795 : 1.0;

    if (anyBodyVisible && sb.torso) {
      if (layerById.get("Body_Leg_L")?.visible !== false && sb.legL) {
        drawSkinnedMesh(ctx, sb.legL.img, sb.legL.x, sb.legL.y, sb.legL.w, sb.legL.h, 2, 14, transformLegPoint, seamOpaquePx, 0, legVMax);
      }
      if (layerById.get("Body_Leg_R")?.visible !== false && sb.legR) {
        drawSkinnedMesh(ctx, sb.legR.img, sb.legR.x, sb.legR.y, sb.legR.w, sb.legR.h, 2, 14, transformLegPoint, seamOpaquePx, 0, legVMax);
      }
      if (layerById.get("Body_Torso")?.visible !== false) {
        drawSkinnedMesh(ctx, sb.torso.img, sb.torso.x, sb.torso.y, sb.torso.w, sb.torso.h, 7, 14, transformTorsoBustPoint, seamOpaquePx);
        if (wardrobeAssets.bust) {
          drawSkinnedMesh(
            ctx,
            wardrobeAssets.bust.img,
            wardrobeAssets.bust.x,
            wardrobeAssets.bust.y,
            wardrobeAssets.bust.w,
            wardrobeAssets.bust.h,
            6,
            6,
            transformTorsoBustPoint,
            seamOpaquePx,
          );
        }
      }
      if (layerById.get("Body_UpperArm_L")?.visible !== false && sb.armL) {
        drawSkinnedMesh(ctx, sb.armL.img, sb.armL.x, sb.armL.y, sb.armL.w, sb.armL.h, 4, 14, transformArmL, seamOpaquePx);
      }
      if (layerById.get("Body_UpperArm_R")?.visible !== false && sb.armR) {
        drawSkinnedMesh(ctx, sb.armR.img, sb.armR.x, sb.armR.y, sb.armR.w, sb.armR.h, 4, 14, transformArmR, seamOpaquePx);
      }
    }

    // 4. Modular Mix-and-Match Deformable & Tearable Wardrobe!
    const topState = clothPhysics.getSlotState("top");
    const botState = clothPhysics.getSlotState("bottom");
    const lwState = clothPhysics.getSlotState("legwear");
    const topRevealingUnderwear =
      eq.top === "none" ||
      (topState && (topState.tears.length > 0 || topState.maxTension > 0.25));
    const botRevealingUnderwear =
      eq.bottom === "none" ||
      (botState && (botState.tears.length > 0 || botState.maxTension > 0.25));

    // 4a. Sculpted Satin Lingerie (`underwear`: shown when bare OR underneath stretched/torn garments!)
    if (eq.underwear && eq.underwear !== "none") {
      const uwParts = wardrobeAssets.items.underwear?.[eq.underwear];
      if (uwParts?.bra && topRevealingUnderwear) {
        recordApprox("underwear", "bra", uwParts.bra, transformTorsoBustPoint);
        drawDeformableGarment(ctx, uwParts.bra, "underwear", "bra", transformTorsoBustPoint, 9, 8, seamOpaquePx);
      }
      if (uwParts?.panties && botRevealingUnderwear) {
        recordApprox("underwear", "panties", uwParts.panties, transformLegPoint);
        drawDeformableGarment(ctx, uwParts.panties, "underwear", "panties", transformLegPoint, 9, 7, seamOpaquePx);
      }
    }

    // 4b. Legwear (`sheer_stockings_garter`, `white_kneehighs`, `crimson_ribbon_thighhighs`)
    if (eq.legwear && eq.legwear !== "none") {
      const lwParts = wardrobeAssets.items.legwear?.[eq.legwear];
      const lwActiveDeform = Boolean(lwState && (lwState.tears.length > 0 || lwState.maxTension > 0.02));
      if (lwParts) {
        for (const [pk, part] of Object.entries(lwParts)) {
          recordApprox("legwear", pk, part, transformLegPoint);
          if (eq.legwear === "sheer_stockings_garter" && !lwActiveDeform) {
            // Single continuous affine shear (`rows = 1`, ONE `drawImage` call = 0.000% internal lines!)
            drawShearRows(ctx, part.img, part.x, part.y, part.w, part.h, 1, transformLegPoint);
          } else {
            const lwSeam = eq.legwear === "sheer_stockings_garter" ? seamSheerPx : seamOpaquePx;
            drawDeformableGarment(ctx, part, "legwear", pk, transformLegPoint, 4, 14, lwSeam);
          }
        }
      }
    }

    // 4c. Footwear (`gothic_boots`, `strap_heels`)
    if (eq.footwear && eq.footwear !== "none") {
      const fwParts = wardrobeAssets.items.footwear?.[eq.footwear];
      if (fwParts) {
        for (const part of Object.values(fwParts)) {
          drawSkinnedMesh(ctx, part.img, part.x, part.y, part.w, part.h, 2, 8, transformLegPoint, seamOpaquePx);
        }
      }
    }

    // 4d. Tops, Sleeves, Bottoms & Open-Front Outerwear on Continuous Triangle Meshes!
    const drawSlotItem = (slotId) => {
      const itemId = eq[slotId];
      if (!itemId || itemId === "none") return;
      const parts = wardrobeAssets.items[slotId]?.[itemId];
      if (!parts) return;
      for (const [partKey, part] of Object.entries(parts)) {
        let fn = transformTorsoBustPoint;
        let mCols = 10;
        let mRows = 12;
        if (slotId === "bottom") {
          fn = transformSkirtPoint;
          mCols = 11;
          mRows = 11;
        } else if (partKey === "armL") {
          fn = transformArmL;
          mCols = 5;
          mRows = 13;
        } else if (partKey === "armR") {
          fn = transformArmR;
          mCols = 5;
          mRows = 13;
        } else if (slotId === "outerwear") {
          fn = (wx, wy) => {
            const [tx, ty] = transformTorsoBustPoint(wx, wy);
            const lapelT = clamp((wy - 560) / 380, 0, 1);
            return [tx + (frame.ParamJacket ?? 0) * 6.5 * lapelT * lapelT, ty];
          };
          mCols = 7;
          mRows = 12;
        }
        recordApprox(slotId, partKey, part, fn);
        drawDeformableGarment(ctx, part, slotId, partKey, fn, mCols, mRows, seamOpaquePx);
      }
    };

    if (eq.top === "burgundy_offshoulder" || eq.top === "silk_camisole") {
      drawSlotItem("top");
      drawSlotItem("bottom");
    } else {
      drawSlotItem("bottom");
      drawSlotItem("top");
    }

    // 4e. Open-Front Outerwear (`biker_jacket`, `oversized_cardigan`)
    drawSlotItem("outerwear");

    // 4f. Foreground Forearm & Hand Pass when arms fold across hips/waist/chest
    //     (`hand_on_hip`, `shy_demure`, `protective_cover`, `confident_open`, `curious`, `laugh`)
    //     so her hands rest CLEANLY IN FRONT OF skirts, shorts, tops, and jacket lapels!
    const armLInFront = armLDeg + foreLDeg > 12;
    const armRInFront = armRDeg + foreRDeg < -12;
    // Start foreground arm pass high under the shoulder sleeve (`vMin = 0.16`, or `0.30` for sleeveless camisole/lingerie)
    const fgArmVMin = eq.top === "none" || eq.top === "silk_camisole" ? 0.28 : 0.16;
    if (anyBodyVisible && armLInFront && layerById.get("Body_UpperArm_L")?.visible !== false && sb.armL) {
      drawSkinnedMesh(ctx, sb.armL.img, sb.armL.x, sb.armL.y, sb.armL.w, sb.armL.h, 4, 11, transformArmL, seamOpaquePx, fgArmVMin, 1.0);
      const topArmL = eq.top !== "none" ? wardrobeAssets.items.top?.[eq.top]?.armL : null;
      if (topArmL) {
        drawSkinnedMesh(ctx, topArmL.img, topArmL.x, topArmL.y, topArmL.w, topArmL.h, 4, 9, transformArmL, seamOpaquePx, 0.0, 1.0);
      }
      const outArmL = eq.outerwear !== "none" ? wardrobeAssets.items.outerwear?.[eq.outerwear]?.armL : null;
      if (outArmL) {
        drawSkinnedMesh(ctx, outArmL.img, outArmL.x, outArmL.y, outArmL.w, outArmL.h, 4, 9, transformArmL, seamOpaquePx, 0.15, 1.0);
      }
    }
    if (anyBodyVisible && armRInFront && layerById.get("Body_UpperArm_R")?.visible !== false && sb.armR) {
      drawSkinnedMesh(ctx, sb.armR.img, sb.armR.x, sb.armR.y, sb.armR.w, sb.armR.h, 4, 11, transformArmR, seamOpaquePx, fgArmVMin, 1.0);
      const topArmR = eq.top !== "none" ? wardrobeAssets.items.top?.[eq.top]?.armR : null;
      if (topArmR) {
        drawSkinnedMesh(ctx, topArmR.img, topArmR.x, topArmR.y, topArmR.w, topArmR.h, 4, 9, transformArmR, seamOpaquePx, 0.0, 1.0);
      }
      const outArmR = eq.outerwear !== "none" ? wardrobeAssets.items.outerwear?.[eq.outerwear]?.armR : null;
      if (outArmR) {
        drawSkinnedMesh(ctx, outArmR.img, outArmR.x, outArmR.y, outArmR.w, outArmR.h, 4, 9, transformArmR, seamOpaquePx, 0.15, 1.0);
      }
    }

    // 5. Neck Choker (hands are already seamlessly rendered in `seamlessBody.armL/R` below sleeve cuffs!)
    if (eq.choker === "ring_choker") {
      for (const cid of ["Choker_Band", "Choker_Ring"]) {
        const cl = layerById.get(cid);
        if (!cl?.visible) continue;
        const ringSway = cid === "Choker_Ring" ? hairFront * 3.0 + breeze * 0.35 : 0;
        drawSkinnedMesh(
          ctx,
          cl.img,
          cl.x,
          cl.y,
          cl.w,
          cl.h,
          4,
          3,
          (wx, wy) => {
            const [tx, ty] = transformSpineBase(wx, wy);
            const t = clamp((wy - cl.y) / Math.max(1, cl.h), 0, 1);
            return [tx + ringSway * t, ty];
          },
          seamOpaquePx,
        );
      }
    }

    // 6. Head, Expressive Blush, Stencil Eyes, Jaw-Coupled Mouth & Hairstyles
    let drewEyeL = false;
    let drewEyeR = false;
    let drewMouth = false;

    for (const layer of loadedLayers) {
      if (!layer.visible) continue;
      const { id, group } = layer;
      if (
        group === "01_BackHair" ||
        group === "02_Body" ||
        STATIC_BAKED_OUTFIT_GROUPS.has(group) ||
        id === "Effect_RedGlow"
      ) {
        continue;
      }

      if (group === "11_Effects") {
        if (eq.effects === "none") continue;
        ctx.save();
        let edx = 0;
        let edy = 0;
        if (id === "Effect_Butterflies") {
          edy = Math.sin(now * 0.0023) * 5.5;
          edx = Math.cos(now * 0.0016) * 3.5;
          ctx.globalAlpha = 0.92 + 0.08 * Math.sin(now * 0.004);
        } else if (id === "Effect_Particles") {
          edy = Math.sin(now * 0.0014 + 1.2) * 4.0;
          ctx.globalAlpha = 0.78 + 0.22 * Math.sin(now * 0.003);
        }
        ctx.drawImage(layer.img, layer.x + edx, layer.y + edy, layer.w, layer.h);
        ctx.restore();
        continue;
      }

      if (group === "04_Eyes_L") {
        if (!drewEyeL) {
          drewEyeL = true;
          ctx.save();
          ctx.translate(headPx + bodyYawX + headYawX, headPy + breathY + bodyPitchY + headPitchY);
          ctx.rotate(totalHeadRot);
          ctx.translate(-headPx + angleX * 0.16, -headPy - angleY * 0.10);
          drawClippedEye(ctx, "EyeL", true, eyeLOpen, eyeLSmile, gazeX, gazeY, breathPhase, status.expression || "neutral");
          ctx.restore();
        }
        continue;
      }

      if (group === "05_Eyes_R") {
        if (!drewEyeR) {
          drewEyeR = true;
          ctx.save();
          ctx.translate(headPx + bodyYawX + headYawX, headPy + breathY + bodyPitchY + headPitchY);
          ctx.rotate(totalHeadRot);
          ctx.translate(-headPx + angleX * 0.16, -headPy - angleY * 0.10);
          drawClippedEye(ctx, "EyeR", false, eyeROpen, eyeRSmile, gazeX, gazeY, breathPhase, status.expression || "neutral");
          ctx.restore();
        }
        continue;
      }

      if (group === "07_Mouth") {
        if (!drewMouth) {
          drewMouth = true;
          ctx.save();
          ctx.translate(headPx + bodyYawX + headYawX, headPy + breathY + bodyPitchY + headPitchY);
          ctx.rotate(totalHeadRot);
          ctx.translate(-headPx + angleX * 0.20, -headPy - angleY * 0.13);
          drawClippedMouth(ctx, mouthOpen, mouthForm);
          ctx.restore();
        }
        continue;
      }

      if (HEAD_GROUPS.has(group)) {
        let dx = 0;
        let dy = 0;
        let alpha = 1.0;
        let tipBendX = 0;
        let midWaveX = 0;

        ctx.save();
        ctx.translate(headPx + bodyYawX + headYawX, headPy + breathY + bodyPitchY + headPitchY);
        ctx.rotate(totalHeadRot);
        ctx.translate(-headPx, -headPy);

        if (id === "Face_Base" && mouthOpen > 0.04) {
          // Subtle jaw drop elongation when speaking / laughing!
          ctx.translate(750, 355);
          ctx.scale(1.0, 1.0 + mouthOpen * 0.028);
          ctx.translate(-750, -355);
        }

        if (id.startsWith("Face_Ear_")) {
          dx -= angleX * 0.24;
          dy += angleY * 0.08;
        } else if (id === "Face_Nose") {
          dx += angleX * 0.24;
          dy -= angleY * 0.15;
        } else if (id.startsWith("Face_Blush_")) {
          dx += angleX * 0.14;
          dy -= angleY * 0.08;
          // Subtle warm porcelain glow at 0, vivid rosy bloom on shy/happy/laugh/touch!
          alpha = clamp(0.24 + cheekBlush * 0.76, 0.18, 1.0);
        } else if (group === "06_Brows") {
          const isBrowL = id === "Brow_L"; // viewer-right (`x > 750`)
          const browVal = isBrowL ? (frame.ParamBrowLY ?? 0) : (frame.ParamBrowRY ?? 0);
          dx += angleX * 0.18;
          dy += -angleY * 0.12 - browVal * 8.5;

          // Expressive anime brow tilt (`\ /` fierce angry vs `/ \` worried sad/shy)
          const exprCur = status.expression || "neutral";
          let browTiltDeg = 0;
          if (exprCur === "angry" || exprCur === "annoyed") {
            browTiltDeg = isBrowL ? -17.0 : 17.0; // inner tips plunge sharply downward `\ /`
            dx += isBrowL ? -3.2 : 3.2; // furrow inner brows closer together!
          } else if (exprCur === "sad" || exprCur === "shy") {
            browTiltDeg = isBrowL ? 15.0 : -15.0; // inner tips lift pleadingly upward `/ \`
            dy -= 3.5;
          } else if (exprCur === "curious") {
            browTiltDeg = isBrowL ? 8.0 : -4.0;
          }
          if (Math.abs(browTiltDeg) > 0.1) {
            const bcx = layer.x + dx + layer.w * 0.5;
            const bcy = layer.y + dy + layer.h * 0.5;
            ctx.translate(bcx, bcy);
            ctx.rotate((browTiltDeg * Math.PI) / 180);
            ctx.translate(-bcx, -bcy);
          }
        } else if (group === "08_FrontHair") {
          dx += angleX * 0.20;
          dy -= angleY * 0.11;
          if (id.startsWith("Bangs_")) {
            tipBendX = hairFront * 9.5 + breeze * 0.65;
          } else if (id.includes("Left")) {
            tipBendX = hairSideL * 13.5 + breeze * 1.05;
            midWaveX = Math.sin(now * 0.0024 + 0.5) * 1.5;
          } else if (id.includes("Right")) {
            tipBendX = hairSideR * 13.5 + breeze * 1.05;
            midWaveX = Math.sin(now * 0.0024 - 0.5) * 1.5;
          }
        }

        ctx.globalAlpha = alpha;
        if (Math.abs(tipBendX) >= 0.12 || Math.abs(midWaveX) >= 0.08) {
          drawSkinnedMesh(
            ctx,
            layer.img,
            layer.x + dx,
            layer.y + dy,
            layer.w,
            layer.h,
            3,
            layer.h > 400 ? 12 : 7,
            (wx, wy, _u, vNorm) => [
              wx + tipBendX * vNorm * vNorm + midWaveX * Math.sin(vNorm * Math.PI),
              wy,
            ],
          );
        } else {
          ctx.drawImage(layer.img, layer.x + dx, layer.y + dy, layer.w, layer.h);
        }

        // Extra anime blush slash marks when deeply flustered (`cheekBlush > 0.52`)
        if (id === "Face_Blush_R" && cheekBlush > 0.52) {
          const slashAlpha = clamp((cheekBlush - 0.52) / 0.42, 0, 0.72);
          ctx.globalAlpha = slashAlpha;
          ctx.strokeStyle = "rgba(236, 78, 112, 0.85)";
          ctx.lineWidth = 1.4;
          ctx.lineCap = "round";
          for (const [bx, by] of [
            [698, 368],
            [705, 370],
            [712, 368],
            [788, 368],
            [795, 370],
            [802, 368],
          ]) {
            ctx.beginPath();
            ctx.moveTo(bx + dx - 2.2, by + dy + 3.2);
            ctx.lineTo(bx + dx + 2.2, by + dy - 3.2);
            ctx.stroke();
          }
        }

        ctx.restore();
      }
    }

    // 7. Modular Front Hairstyle Overlays (`short_bob.bobFront` & `open_forehead.hairlineFront`)
    if (hs === "short_bob") {
      const bobFront = wardrobeAssets.items.hairStyle?.short_bob?.bobFront;
      if (bobFront?.img) {
        const bobTipSway = hairFront * 8.5 + (hairSideL + hairSideR) * 4.5 + breeze * 0.75;
        drawSkinnedMesh(
          ctx,
          bobFront.img,
          bobFront.x,
          bobFront.y,
          bobFront.w,
          bobFront.h,
          7,
          10,
          (wx, wy) => transformHeadPoint(wx + angleX * 0.16, wy - angleY * 0.09, bobTipSway, 260, 250),
          seamOpaquePx,
        );
      }
    } else if (hs === "open_forehead") {
      const hlFront = wardrobeAssets.items.hairStyle?.open_forehead?.hairlineFront;
      if (hlFront?.img) {
        drawSkinnedMesh(
          ctx,
          hlFront.img,
          hlFront.x,
          hlFront.y,
          hlFront.w,
          hlFront.h,
          5,
          6,
          (wx, wy) => transformHeadPoint(wx + angleX * 0.18, wy - angleY * 0.10, hairFront * 3.5, 220, 120),
          seamOpaquePx,
        );
      }
    }

    ctx.restore();
    requestAnimationFrame(renderFrame);
  }

  requestAnimationFrame(renderFrame);
}

init().catch((err) => {
  console.error(err);
  const hud = document.getElementById("hud-status");
  if (hud) hud.textContent = `Ошибка: ${err.message}`;
});
