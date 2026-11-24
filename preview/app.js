import {
  createAudioLipSyncDetector,
  createCharacterRuntime,
  createClothPhysicsController,
  createInteractionController,
  createLookAtController,
  createWardrobeController,
} from "../runtime-core/src/index.js";

/**
 * Logical framing boxes on the 1500x2500 HiDPI rig canvas (cx = 750.0).
 * Dynamically fitted to any viewport width/height so Full Body, Portrait, and
 * Face Close-Up always frame Ai head-to-toe without clipping crown or boots.
 */
const CAMERA_BOXES = {
  full: { cx: 750, cy: 1215, boxW: 960, boxH: 2290 },
  portrait: { cx: 750, cy: 565, boxW: 680, boxH: 960 },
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
  return Math.max(lo, Math.min(hi, v));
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
  const cctx = c.getContext("2d");
  cctx.imageSmoothingEnabled = true;
  cctx.imageSmoothingQuality = "high";
  return { canvas: c, ctx: cctx };
}

/**
 * Draw a texture sliced into horizontal bands that bend quadratically from pinned root (t=0)
 * to flowing tips (t=1), eliminating rigid cardboard-cutout hair/skirt motion.
 */
function drawCurvedVerticalStrips(ctx, img, x, y, w, h, tipBendX, midWaveX = 0, strips = 12) {
  if (Math.abs(tipBendX) < 0.12 && Math.abs(midWaveX) < 0.08) {
    ctx.drawImage(img, x, y, w, h);
    return;
  }
  const texW = img.naturalWidth || img.width;
  const texH = img.naturalHeight || img.height;
  if (!texW || !texH) return;

  const overlapLog = 0.7;
  for (let i = 0; i < strips; i++) {
    const t0 = i / strips;
    const t1 = (i + 1) / strips;
    const tm = (t0 + t1) * 0.5;

    const sy0 = Math.max(0, Math.floor(t0 * texH - (i > 0 ? 1 : 0)));
    const sy1 = Math.min(texH, Math.ceil(t1 * texH + (i < strips - 1 ? 1 : 0)));
    const sh = sy1 - sy0;
    if (sh <= 0) continue;

    const dy0 = y + (sy0 / texH) * h - (i > 0 ? overlapLog * 0.22 : 0);
    const dh = (sh / texH) * h + (i > 0 ? overlapLog * 0.22 : 0);
    const offsetX = tipBendX * (tm * tm) + midWaveX * Math.sin(tm * Math.PI);

    ctx.drawImage(img, 0, sy0, texW, sh, x + offsetX, dy0, w, dh);
  }
}

/**
 * Articulate a layer across horizontal bands with an arbitrary world-space (dx, dy) curve per row.
 * Shared across BackHair, Body_Neck, Skeletal Arms/Sleeves, and Contrapposto Legs/Stockings
 * so overlapping parts deform as one continuous organic mesh with ZERO ball-joint seams.
 */
function drawArticulatedHorizontalBands(ctx, img, x, y, w, h, shiftFn, bands = 18) {
  const texW = img.naturalWidth || img.width;
  const texH = img.naturalHeight || img.height;
  if (!texW || !texH) return;

  const overlapLog = 0.85;
  for (let i = 0; i < bands; i++) {
    const t0 = i / bands;
    const t1 = (i + 1) / bands;
    const tm = (t0 + t1) * 0.5;

    const sy0 = Math.max(0, Math.floor(t0 * texH - (i > 0 ? 1 : 0)));
    const sy1 = Math.min(texH, Math.ceil(t1 * texH + (i < bands - 1 ? 1 : 0)));
    const sh = sy1 - sy0;
    if (sh <= 0) continue;

    const baseDy0 = y + (sy0 / texH) * h - (i > 0 ? overlapLog * 0.25 : 0);
    const dh = (sh / texH) * h + (i > 0 ? overlapLog * 0.25 : 0);
    const worldMidY = y + tm * h;
    const [dx, dy] = shiftFn(tm, worldMidY);

    ctx.drawImage(img, 0, sy0, texW, sh, x + dx, baseDy0 + dy, w, dh);
  }
}

async function init() {
  const hudStatus = document.getElementById("hud-status");
  const hudExpr = document.getElementById("hud-expr");
  const tensionBadge = document.getElementById("cloth-tension-badge");
  const reactionToast = document.getElementById("reaction-toast");
  const reactionZoneEl = document.getElementById("reaction-zone");
  const reactionTextEl = document.getElementById("reaction-text");
  const canvas = document.getElementById("rig-canvas");
  const viewport = document.getElementById("viewport");
  const fallbackPortrait = document.getElementById("fallback-portrait");
  const ctx = canvas.getContext("2d", { alpha: true });

  const ASSET_VER = "v=5.0";
  let rigBundle;
  let modelBundle;
  let wardrobeManifest;
  let loadedLayers;
  const wardrobeAssets = {
    bust: null,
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

    // Load softBodyBust + all modular wardrobe garment parts in parallel!
    const wardrobePromises = [];
    if (wardrobeManifest.softBodyBust) {
      wardrobePromises.push(
        loadImage(`./assets/${wardrobeManifest.softBodyBust.file}?${ASSET_VER}`).then((img) => {
          wardrobeAssets.bust = { ...wardrobeManifest.softBodyBust, img };
        }),
      );
    }
    for (const [slotId, slotItems] of Object.entries(wardrobeManifest.items || {})) {
      wardrobeAssets.items[slotId] = {};
      for (const [itemId, parts] of Object.entries(slotItems)) {
        wardrobeAssets.items[slotId][itemId] = {};
        for (const [partKey, meta] of Object.entries(parts)) {
          wardrobePromises.push(
            loadImage(`./assets/${meta.file}?${ASSET_VER}`).then((img) => {
              wardrobeAssets.items[slotId][itemId][partKey] = { ...meta, img };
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

  // Offscreen supersampled buffers for stencil eyes, anime mouth, and live tearable cloth
  const eyeBufL = createOffscreenBuffer(520, 320);
  const eyeBufR = createOffscreenBuffer(520, 320);
  const mouthBuf = createOffscreenBuffer(480, 320);
  const clothBuf = createOffscreenBuffer(1400, 1800);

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
    autoBlink: { minIntervalMs: 2800, maxIntervalMs: 5400, closeMs: 85, holdMs: 45, openMs: 125 },
    physicsGroups: modelBundle.physicsGroups,
  });
  runtime.setIdleMotion("idle");
  runtime.setExpression("neutral", { fadeMs: 0 });

  const wardrobe = createWardrobeController(modelBundle.wardrobe);
  const clothPhysics = createClothPhysicsController({
    cols: 11,
    rows: 13,
    slots: ["top", "bottom", "outerwear", "legwear", "underwear"],
    tearEnabled: true,
  });
  // Allow base lingerie to stretch and also tear if explicitly pulled hard in cloth mode!
  clothPhysics.configureSlot("underwear", { tearable: true, toughness: 1.15 });

  const lookAt = createLookAtController({ enabled: true });
  const interaction = createInteractionController(modelBundle.hitZones);

  // Smooth full-body Pose state
  const posesSpec = modelBundle.poses || { defaultPose: "natural_idle", poses: [] };
  const poseById = new Map((posesSpec.poses || []).map((p) => [p.id, p]));
  let activePoseId = posesSpec.defaultPose || "natural_idle";
  const currentPoseParams = {};
  let poseRevertTimer = null;

  function setPose(poseId, { temporaryMs = 0 } = {}) {
    if (!poseById.has(poseId)) return activePoseId;
    activePoseId = poseId;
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

  // Toast reaction bubble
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
    if (evt.lineRu) {
      showReactionToast(evt.zoneLabelRu, evt.lineRu);
    }
  });

  clothPhysics.onTear?.((tearEvt) => {
    interaction.notifyClothTear(tearEvt.slotId);
  });

  // Sync garment toughness from wardrobe metadata whenever outfit changes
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
  syncClothSlotMeta();

  // =========================================================================
  // Audio Lip-Sync Setup
  // =========================================================================
  const lipSyncDetector = createAudioLipSyncDetector({
    noiseFloor: 0.016,
    ceiling: 0.22,
    attackMs: 32,
    releaseMs: 115,
  });

  let audioCtx = null;
  let analyser = null;
  let pcmBuffer = null;
  let micStream = null;
  let activeAudioElement = null;

  function ensureAudioAnalyser() {
    if (!audioCtx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      audioCtx = new Ctx();
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 512;
      pcmBuffer = new Float32Array(analyser.fftSize);
    }
    if (audioCtx.state === "suspended") audioCtx.resume();
    return analyser;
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
    showReactionToast(
      activeToolMode === "cloth" ? "Физика ткани" : "Живые реакции",
      activeToolMode === "cloth"
        ? "Зажмите любую одежду и тяните — при сильном рывке ткань порвётся!"
        : "Нажимайте на зоны тела, гладьте по голове или задержите взгляд на Ай",
    );
  });

  document.getElementById("btn-repair-cloth").addEventListener("click", () => {
    clothPhysics.repairAll();
    tensionBadge.textContent = "Натяжение: 0%";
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

  // Wardrobe Presets & Per-Slot Mix-and-Match Selectors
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
    // Sync hairStyle visibility (`long_loose`, `no_bangs`, `body_inspection`)
    const hs = state.equipped.hairStyle;
    const bhGroup = groupsMap?.get("01_BackHair") || [];
    const fhGroup = groupsMap?.get("08_FrontHair") || [];
    for (const l of bhGroup) {
      l.visible = hs !== "body_inspection";
      if (layerCheckboxes?.has(l.id)) layerCheckboxes.get(l.id).checked = l.visible;
    }
    for (const l of fhGroup) {
      if (hs === "body_inspection") l.visible = false;
      else if (hs === "no_bangs") l.visible = !l.id.startsWith("Bangs_");
      else l.visible = true;
      if (layerCheckboxes?.has(l.id)) layerCheckboxes.get(l.id).checked = l.visible;
    }
    const fShadow = layerById.get("Face_Shadow");
    if (fShadow) {
      fShadow.visible = hs === "long_loose";
      if (layerCheckboxes?.has("Face_Shadow")) layerCheckboxes.get("Face_Shadow").checked = fShadow.visible;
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
      clothPhysics.applyImpulse(slot.id, (Math.random() - 0.5) * 45, -35);
      refreshWardrobeSelectors(null);
    });
    row.append(lbl, sel);
    wardrobeSlotsEl.appendChild(row);
    slotSelectMap.set(slot.id, sel);
  }

  // Pose Chips
  const poseChipsEl = document.getElementById("pose-chips");
  for (const pose of posesSpec.poses || []) {
    const btn = document.createElement("button");
    btn.className = `chip${pose.id === activePoseId ? " active" : ""}`;
    btn.dataset.pose = pose.id;
    btn.textContent = pose.labelRu;
    btn.addEventListener("click", () => {
      setPose(pose.id);
      interaction.triggerSoftBodyImpulse((Math.random() - 0.5) * 8, -7.5);
      clothPhysics.applyImpulse("all", (Math.random() - 0.5) * 40, -25);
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
    });
    exprContainer.appendChild(btn);
  }

  // Motions chips
  const motionContainer = document.getElementById("motion-chips");
  for (const { id, kind } of modelBundle.motionsIndex) {
    const btn = document.createElement("button");
    btn.className = `chip${id === "idle" ? " active" : ""}`;
    btn.dataset.motion = id;
    btn.textContent = MOTION_LABELS_RU[id] || (kind === "loop" ? `${id} (цикл)` : id);
    btn.title = id;
    btn.addEventListener("click", () => {
      if (kind === "loop") runtime.setIdleMotion(id);
      else runtime.playMotion(id, { restart: true });
      interaction.triggerSoftBodyImpulse(0, -6.5);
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
      const src = audioCtx.createMediaStreamSource(micStream);
      src.connect(an);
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
    const src = audioCtx.createMediaElementSource(audio);
    src.connect(an);
    an.connect(audioCtx.destination);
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
  });

  document.getElementById("btn-blink-now").addEventListener("click", () => runtime.triggerBlink());

  const mouthSlider = document.getElementById("mouth-slider");
  const mouthSliderVal = document.getElementById("mouth-slider-val");
  mouthSlider.addEventListener("input", () => {
    manualMouthOpen = Number(mouthSlider.value);
    mouthSliderVal.textContent = manualMouthOpen.toFixed(2);
  });

  // =========================================================================
  // 31-Parameter Telemetry & 92-Layer PSD Tree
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

  document.getElementById("overlap-chips").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-preset]");
    if (!btn) return;
    for (const b of e.currentTarget.querySelectorAll("button")) b.classList.remove("active");
    btn.classList.add("active");
    const preset = btn.dataset.preset;
    userZoom = 1.0;
    if (preset === "all") {
      wardrobe.applyPreset("gothic_canon");
      refreshWardrobeSelectors("gothic_canon");
      activeCamKey = "full";
      syncCameraChipUI("full");
    } else if (preset === "no-bangs") {
      wardrobe.equip("hairStyle", "no_bangs");
      refreshWardrobeSelectors(null);
      activeCamKey = "face";
      syncCameraChipUI("face");
    } else if (preset === "no-jacket") {
      wardrobe.equip("outerwear", "none");
      refreshWardrobeSelectors(null);
      activeCamKey = "portrait";
      syncCameraChipUI("portrait");
    } else if (preset === "no-outfit") {
      wardrobe.applyPreset("base_underwear");
      refreshWardrobeSelectors("base_underwear");
      activeCamKey = "full";
      syncCameraChipUI("full");
    }
  });

  // =========================================================================
  // Canvas Coordinate Conversion + Interactive Touch, Stare & Cloth Grab/Tear
  // =========================================================================
  function clientToWorld(clientX, clientY) {
    const rect = viewport.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const worldX = (sx - viewW * 0.5) / currentCamera.scale + currentCamera.cx;
    const worldY = (sy - viewH * 0.5) / currentCamera.scale + currentCamera.cy;
    return { worldX, worldY };
  }

  // Hit-test active modular garments from outermost to innermost for Cloth Grab/Tear!
  function findGarmentAtWorld(worldX, worldY) {
    const eq = wardrobe.getState().equipped;
    const checkOrder = ["outerwear", "top", "bottom", "legwear", "underwear"];
    for (const slotId of checkOrder) {
      const itemId = eq[slotId];
      if (!itemId || itemId === "none") continue;
      const parts = wardrobeAssets.items[slotId]?.[itemId];
      if (!parts) continue;
      for (const meta of Object.values(parts)) {
        if (
          worldX >= meta.x - 16 &&
          worldX <= meta.x + meta.w + 16 &&
          worldY >= meta.y - 16 &&
          worldY <= meta.y + meta.h + 16
        ) {
          const u = clamp((worldX - meta.x) / Math.max(1, meta.w), 0, 1);
          const v = clamp((worldY - meta.y) / Math.max(1, meta.h), 0, 1);
          return { slotId, u, v, w: meta.w, h: meta.h };
        }
      }
    }
    return null;
  }

  let isGrabbingCloth = false;
  let lastWorldPointer = { worldX: 750, worldY: 380, inside: false };
  let latestBoneOffsets = {};

  viewport.addEventListener(
    "wheel",
    (e) => {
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

    // Cloth grab triggers either in explicit `cloth` mode OR with Shift/Right-click!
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
        );
        interaction.triggerSoftBodyImpulse((hitGarment.u - 0.5) * 6, -4);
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
        tensionBadge.classList.toggle("high", pct >= 72);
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
    },
    setPose(poseId) {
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
    tearCloth(slotId, u = 0.5, v = 0.55) {
      return clothPhysics.addTear(slotId, u, v, { intensity: 1.0 });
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
      return talkDemo;
    },
    triggerBlink() {
      runtime.triggerBlink();
    },
  };

  hudStatus.textContent = `92 слоя PSD + модульный гардероб · 31 параметр Live2D · HiDPI`;

  const [headPx, headPy] = rigBundle.pivots.head;
  const [bodyPx, bodyPy] = rigBundle.pivots.body;
  const [mouthPx, mouthPy] = rigBundle.pivots.mouth || [750.0, 395.5];

  // =========================================================================
  // Stencil-Composited Anime Eyes & Approved v4.0 Mouth Renderer
  // =========================================================================
  function drawClippedEye(mainCtx, prefix, isLeft, openRaw, smileRaw, gazeX, gazeY, breathPhase) {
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
      const arch = Math.pow(Math.sin(Math.PI * u), 0.76);
      return closedT * (sc.h * 0.80) * (0.12 + 0.88 * arch) - smile * (1.25 - 0.85 * arch);
    };
    const lowerLiftAt = (xWorld) => {
      const u = clamp((xWorld - sc.x) / Math.max(1, sc.w), 0, 1);
      const arch = Math.pow(Math.sin(Math.PI * u), 0.82);
      return closedT * (sc.h * 0.14) * arch + smile * (sc.h * 0.32) * arch;
    };

    if (openClamped > 0.045) {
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
        const cornerPinch = (1.0 - Math.pow(Math.sin(Math.PI * uMid), 1.8)) * (closedT * 7.2 + smile * 2.8);
        const topDrop = upperDropAt(xMid) + cornerPinch;
        const botLift = lowerLiftAt(xMid) + cornerPinch * 0.45;
        const dh = sc.h - topDrop - botLift;
        if (dh > 0.35) {
          ectx.drawImage(sc.img, sx0, 0, sw, scTexH, dx0, sc.y + topDrop, dw, dh);
        }
      }

      ectx.globalCompositeOperation = "source-atop";
      const gx = gazeX * 5.6;
      const gy = -gazeY * 2.9 + closedT * 2.0 - smile * 0.9;

      if (ir?.visible) ectx.drawImage(ir.img, ir.x + gx, ir.y + gy, ir.w, ir.h);
      if (pu?.visible) {
        const puPulse = 1.0 + Math.sin(breathPhase) * 0.035;
        const pcx = pu.x + gx + pu.w * 0.5;
        const pcy = pu.y + gy + pu.h * 0.5;
        ectx.save();
        ectx.translate(pcx, pcy);
        ectx.scale(puPulse, puPulse);
        ectx.translate(-pcx, -pcy);
        ectx.drawImage(pu.img, pu.x + gx, pu.y + gy, pu.w, pu.h);
        ectx.restore();
      }
      const hlAlpha = clamp((openClamped - 0.12) / 0.35, 0, 1);
      if (hlAlpha > 0.01) {
        ectx.globalAlpha = hlAlpha;
        if (hl2?.visible) ectx.drawImage(hl2.img, hl2.x + gx * 0.82, hl2.y + gy * 0.82, hl2.w, hl2.h);
        if (hl1?.visible) ectx.drawImage(hl1.img, hl1.x + gx * 0.72, hl1.y + gy * 0.72, hl1.w, hl1.h);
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

    const halfW = 14.8 + form * 2.8 + open * 1.6;
    const cornerLift = -form * 2.35 - 0.75;
    const midDip = 1.15 + form * 0.85;

    if (open > 0.035) {
      const openH = 1.4 + open * 18.5;
      const topY = mouthPy - open * 3.8;
      const botY = topY + openH;

      mctx.save();
      mctx.beginPath();
      mctx.moveTo(mouthPx - halfW, mouthPy + cornerLift * 0.65);
      mctx.quadraticCurveTo(mouthPx, topY - 1.2, mouthPx + halfW, mouthPy + cornerLift * 0.65);
      mctx.bezierCurveTo(
        mouthPx + halfW * 0.86,
        botY + 1.2,
        mouthPx - halfW * 0.86,
        botY + 1.2,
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
        mctx.ellipse(mouthPx, botY - openH * 0.16, halfW * 0.76, Math.max(2.5, openH * 0.48), 0, 0, Math.PI * 2);
        mctx.fill();
      }
      if (teeth?.visible && open > 0.12) {
        mctx.fillStyle = "#fdf8fa";
        mctx.beginPath();
        mctx.roundRect(mouthPx - halfW * 0.68, topY - 1.2, halfW * 1.36, Math.min(4.2, openH * 0.28), 1.6);
        mctx.fill();
      }
      mctx.restore();

      mctx.lineCap = "round";
      mctx.lineJoin = "round";
      mctx.strokeStyle = "rgba(110, 28, 48, 0.92)";
      mctx.lineWidth = 1.25;
      mctx.beginPath();
      mctx.moveTo(mouthPx - halfW, mouthPy + cornerLift * 0.65);
      mctx.quadraticCurveTo(mouthPx, topY - 1.2, mouthPx + halfW, mouthPy + cornerLift * 0.65);
      mctx.stroke();

      mctx.strokeStyle = "rgba(132, 42, 62, 0.58)";
      mctx.lineWidth = 0.95;
      mctx.beginPath();
      mctx.moveTo(mouthPx - halfW * 0.82, mouthPy + cornerLift * 0.65 + openH * 0.32);
      mctx.bezierCurveTo(
        mouthPx - halfW * 0.65,
        botY + 0.9,
        mouthPx + halfW * 0.65,
        botY + 0.9,
        mouthPx + halfW * 0.82,
        mouthPy + cornerLift * 0.65 + openH * 0.32,
      );
      mctx.stroke();

      mctx.fillStyle = "rgba(255, 235, 240, 0.52)";
      mctx.beginPath();
      mctx.ellipse(mouthPx, botY + 2.1, 4.6, 1.2, 0, 0, Math.PI * 2);
      mctx.fill();
    } else {
      mctx.fillStyle = "rgba(244, 152, 170, 0.34)";
      mctx.beginPath();
      mctx.ellipse(mouthPx, mouthPy + 3.1, 8.5, 2.3, 0, 0, Math.PI * 2);
      mctx.fill();

      mctx.fillStyle = "rgba(255, 246, 248, 0.58)";
      mctx.beginPath();
      mctx.ellipse(mouthPx, mouthPy + 3.5, 3.2, 0.85, 0, 0, Math.PI * 2);
      mctx.fill();

      mctx.lineCap = "round";
      mctx.strokeStyle = "rgba(116, 32, 52, 0.90)";
      mctx.lineWidth = 1.22;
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

      mctx.fillStyle = "rgba(110, 28, 48, 0.82)";
      for (const sgn of [-1, 1]) {
        mctx.beginPath();
        mctx.arc(mouthPx + sgn * halfW, mouthPy + cornerLift, 0.95, 0, Math.PI * 2);
        mctx.fill();
      }
    }

    mctx.restore();
    mainCtx.drawImage(mouthBuf.canvas, originX, originY, mouthBuf.canvas.width / SS, mouthBuf.canvas.height / SS);
  }

  // =========================================================================
  // Deformable & Tearable 2D Cloth Mesh Renderer
  // =========================================================================
  function buildTearJaggedPolygon(cx, cy, rx, ry, angle, seed) {
    const pts = [];
    const steps = 18;
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);
    for (let i = 0; i < steps; i++) {
      const th = (i / steps) * Math.PI * 2;
      const hash = Math.sin((i + 1) * 91.7 + seed * 413.2) * 0.5 + 0.5;
      const tooth = (i % 2 === 0 ? 1.16 : 0.62) * (0.82 + 0.36 * hash);
      const lx = Math.cos(th) * rx * tooth;
      const ly = Math.sin(th) * ry * tooth * 0.58; // slit-shaped fabric rip along tension axis!
      pts.push([cx + lx * cosA - ly * sinA, cy + lx * sinA + ly * cosA]);
    }
    return pts;
  }

  function drawDeformableGarment(mainCtx, part, slotId, shiftFn) {
    if (!part?.img) return;
    const slotState = clothPhysics.getSlotState(slotId);
    let maxClothDisp = 0;
    if (slotState) {
      for (let i = 0; i < slotState.dx.length; i += 2) {
        const m = Math.abs(slotState.dx[i]) + Math.abs(slotState.dy[i]);
        if (m > maxClothDisp) maxClothDisp = m;
      }
    }
    const hasTears = Boolean(slotState && slotState.tears.length > 0);

    // Fast crisp path when cloth is neither being stretched nor torn!
    if (maxClothDisp < 0.35 && !hasTears) {
      drawArticulatedHorizontalBands(mainCtx, part.img, part.x, part.y, part.w, part.h, shiftFn, 16);
      return;
    }

    // 2D Mesh + Jagged Tear Compositing Path
    const pad = 150;
    const SS = 1.5;
    const reqW = Math.min(1400, Math.ceil((part.w + pad * 2) * SS));
    const reqH = Math.min(1800, Math.ceil((part.h + pad * 2) * SS));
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

    const texW = part.img.naturalWidth || part.img.width;
    const texH = part.img.naturalHeight || part.img.height;
    const gCols = slotState.cols - 1;
    const gRows = slotState.rows - 1;

    // Sample bilinear displacement on the cloth grid + skeletal shiftFn
    const sampleDisp = (u, v) => {
      const gx = clamp(u, 0, 1) * gCols;
      const gy = clamp(v, 0, 1) * gRows;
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
      const [sdx, sdy] = shiftFn(v, part.y + v * part.h);
      return [sdx + cdx, sdy + cdy];
    };

    for (let r = 0; r < gRows; r++) {
      const v0 = r / gRows;
      const v1 = (r + 1) / gRows;
      const sy0 = Math.max(0, Math.floor(v0 * texH - (r > 0 ? 1 : 0)));
      const sy1 = Math.min(texH, Math.ceil(v1 * texH + (r < gRows - 1 ? 1 : 0)));
      const sh = sy1 - sy0;
      if (sh <= 0) continue;

      for (let c = 0; c < gCols; c++) {
        const u0 = c / gCols;
        const u1 = (c + 1) / gCols;
        const sx0 = Math.max(0, Math.floor(u0 * texW - (c > 0 ? 1 : 0)));
        const sx1 = Math.min(texW, Math.ceil(u1 * texW + (c < gCols - 1 ? 1 : 0)));
        const sw = sx1 - sx0;
        if (sw <= 0) continue;

        const [d00x, d00y] = sampleDisp(u0, v0);
        const [d11x, d11y] = sampleDisp(u1, v1);
        const dx0 = part.x + u0 * part.w + d00x - (c > 0 ? 0.45 : 0);
        const dy0 = part.y + v0 * part.h + d00y - (r > 0 ? 0.45 : 0);
        const dw = Math.max(1, part.x + u1 * part.w + d11x - dx0 + (c < gCols - 1 ? 0.45 : 0));
        const dh = Math.max(1, part.y + v1 * part.h + d11y - dy0 + (r < gRows - 1 ? 0.45 : 0));
        cctx.drawImage(part.img, sx0, sy0, sw, sh, dx0, dy0, dw, dh);
      }
    }

    // Carve jagged fabric rips + frayed dark fiber rims!
    if (hasTears) {
      for (const tear of slotState.tears) {
        const [tdx, tdy] = sampleDisp(tear.u, tear.v);
        const tcx = part.x + tear.u * part.w + tdx;
        const tcy = part.y + tear.v * part.h + tdy;
        const trx = Math.max(18, tear.radiusU * part.w * 1.15);
        const tryR = Math.max(16, tear.radiusV * part.h * 0.95);
        const poly = buildTearJaggedPolygon(tcx, tcy, trx, tryR, tear.angle, tear.seed);

        // 1. Frayed dark thread rim strictly inside existing garment alpha
        cctx.globalCompositeOperation = "source-atop";
        cctx.beginPath();
        poly.forEach(([px, py], idx) => (idx === 0 ? cctx.moveTo(px, py) : cctx.lineTo(px, py)));
        cctx.closePath();
        cctx.lineWidth = 4.2;
        cctx.strokeStyle = "rgba(42, 14, 24, 0.85)";
        cctx.stroke();

        // 2. Punch out jagged rip hole revealing lingerie / base skin underneath!
        cctx.globalCompositeOperation = "destination-out";
        cctx.fillStyle = "#000";
        cctx.fill();
      }
      cctx.globalCompositeOperation = "source-over";
    }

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

    // Step 1: Audio Lip-Sync
    let liveAudioEnvelope = 0;
    if (analyser && (micStream || (activeAudioElement && !activeAudioElement.paused))) {
      analyser.getFloatTimeDomainData(pcmBuffer);
      liveAudioEnvelope = lipSyncDetector.updateFromSamples(pcmBuffer, dtMs);
      mouthSliderVal.textContent = liveAudioEnvelope.toFixed(2);
    }
    const speechWave = talkDemo
      ? Math.max(0, 0.46 + 0.42 * Math.sin(now * 0.014) * Math.cos(now * 0.0063))
      : 0;
    const mouthOpenInput = Math.max(manualMouthOpen, speechWave, liveAudioEnvelope);

    // Step 2: 3-Tier Look-At + Hover/Stare + Touch/Soft-Body Spring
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

    // Smoothly blend active full-body Pose into the 31 Live2D parameters!
    const targetPose = poseById.get(activePoseId)?.parameters || {};
    const poseLambda = 1 - Math.exp(-7.5 * dtSec);
    for (const def of modelBundle.parameterDefinitions) {
      const pid = def.id;
      if (
        pid.startsWith("ParamArm") ||
        pid.startsWith("ParamForearm") ||
        pid === "ParamHipSway" ||
        pid === "ParamLegShift"
      ) {
        const tgt = targetPose[pid] ?? def.default;
        currentPoseParams[pid] = (currentPoseParams[pid] ?? def.default) + (tgt - (currentPoseParams[pid] ?? def.default)) * poseLambda;
        frame[pid] = clamp((frame[pid] ?? 0) + currentPoseParams[pid] + (lookStep.extraParameters?.[pid] ?? 0), def.min, def.max);
      } else if (targetPose[pid] !== undefined) {
        currentPoseParams[pid] = (currentPoseParams[pid] ?? 0) + (targetPose[pid] - (currentPoseParams[pid] ?? 0)) * poseLambda;
        frame[pid] = clamp((frame[pid] ?? 0) + currentPoseParams[pid], def.min, def.max);
      } else if (currentPoseParams[pid]) {
        currentPoseParams[pid] *= 1 - poseLambda;
        frame[pid] = clamp((frame[pid] ?? 0) + currentPoseParams[pid], def.min, def.max);
      }
    }

    // Add interactive blush & soft-body chest jiggle
    frame.ParamCheek = clamp((frame.ParamCheek ?? 0) + interStep.blushBoost, 0, 1);
    frame.ParamBustX = clamp((frame.ParamBustX ?? 0) + interStep.bustImpulseX, -1, 1);
    frame.ParamBustY = clamp((frame.ParamBustY ?? 0) + interStep.bustImpulseY, -1, 1);

    const bodyYawX = (frame.ParamBodyAngleX ?? 0) * 0.45;
    const bodyVelX = (bodyYawX - prevBodyYawX) / Math.max(0.008, dtSec);
    prevBodyYawX = bodyYawX;
    clothPhysics.step(dtSec, { vx: bodyVelX * 0.6, vy: 0 });

    const status = runtime.getStatus();
    const exprRu = EXPR_LABELS_RU[status.expression] || status.expression || "Спокойствие";
    const poseRu = poseById.get(activePoseId)?.labelRu || "Стойка";
    hudExpr.textContent = `Эмоция: ${exprRu} · Поза: ${poseRu}`;

    // Update 31-parameter telemetry UI
    for (const [id, entry] of paramDom.entries()) {
      const val = frame[id] ?? entry.def.default;
      const pct = ((val - entry.def.min) / (entry.def.max - entry.def.min)) * 100;
      entry.fill.style.width = `${clamp(pct, 0, 100)}%`;
      entry.val.textContent = val.toFixed(2);
    }

    // =======================================================================
    // Kinematic & Soft-Body Field Evaluators (Continuous — ZERO Joint Seams!)
    // =======================================================================
    const breathVal = frame.ParamBreath ?? 0;
    const breathY = -breathVal * 3.0;
    const bodyPitchY = -(frame.ParamBodyAngleY ?? 0) * 0.35;
    const bodyRollRad = ((frame.ParamBodyAngleZ ?? 0) * 0.24 * Math.PI) / 180;

    const angleX = frame.ParamAngleX ?? 0;
    const angleY = frame.ParamAngleY ?? 0;
    const angleZ = frame.ParamAngleZ ?? 0;
    const headYawX = angleX * 0.34;
    const headPitchY = -angleY * 0.24;
    const headRollRad = (angleZ * 0.28 * Math.PI) / 180;

    const armLDeg = (frame.ParamArmLAngle ?? 0) + Math.sin(now * 0.0018) * 1.1;
    const armRDeg = (frame.ParamArmRAngle ?? 0) - Math.sin(now * 0.0018) * 1.1;
    const foreLDeg = frame.ParamForearmLAngle ?? 0;
    const foreRDeg = frame.ParamForearmRAngle ?? 0;

    const hipSwayPx = (frame.ParamHipSway ?? 0) * 1.15;
    const legShiftPx = (frame.ParamLegShift ?? 0) * 0.85;
    const bustDx = (frame.ParamBustX ?? 0) * 6.5;
    const bustDy = -(frame.ParamBustY ?? 0) * 7.5 + breathY * 0.45;
    const skirtSwayPx = (frame.ParamSkirtSway ?? 0) * 9.5 + (frame.ParamJacket ?? 0) * 4.5;

    const breeze = Math.sin(now * 0.0017) * 2.1;
    const breathPhase = now * 0.0022;

    // Update bone offsets for accurate hit-zone touch & stare detection
    latestBoneOffsets = {
      head: { dx: bodyYawX + headYawX, dy: breathY + headPitchY },
      torso: { dx: bodyYawX, dy: breathY + bodyPitchY },
      pelvis: { dx: bodyYawX * 0.55 + hipSwayPx, dy: breathY * 0.35 },
      legs: { dx: hipSwayPx * 0.45 + legShiftPx * 0.5, dy: 0 },
      armL: { dx: bodyYawX - armLDeg * 0.65, dy: breathY },
      armR: { dx: bodyYawX - armRDeg * 0.65, dy: breathY },
    };

    // Continuous Upper-Torso Shift
    const torsoShiftAt = (_tm, worldY) => {
      const waistW = smoothstep(520, 920, worldY);
      const rotDx = -Math.sin(bodyRollRad) * (worldY - bodyPy) * 0.45;
      return [
        bodyYawX * (1 - 0.35 * waistW) + hipSwayPx * waistW * 0.55 + rotDx,
        (breathY + bodyPitchY) * (1 - 0.55 * waistW),
      ];
    };

    // Continuous Contrapposto Pelvis -> Thigh -> Knee -> Ankle -> Foot Shift (ZERO hip/knee seam!)
    const lowerBodyShiftAt = (_tm, worldY) => {
      const hipBell = Math.sin(clamp((worldY - 820) / 1380, 0, 1) * Math.PI);
      const ankleT = smoothstep(1050, 2240, worldY);
      const dx =
        bodyYawX * (1 - ankleT) * 0.55 +
        hipSwayPx * (0.35 + 0.65 * hipBell) * (1 - ankleT * 0.72) +
        legShiftPx * ankleT;
      const dy = breathY * 0.35 * (1 - ankleT);
      return [dx, dy];
    };

    // Continuous Skeletal Arm + Forearm + Hand Field (shared by skin limbs AND sleeves — ZERO joint circles!)
    const makeArmShiftFn = (isLeft) => {
      const shX = isLeft ? 902.0 : 598.0;
      const shY = 556.0;
      const elX = isLeft ? 948.0 : 552.0;
      const elY = 852.0;
      // Positive ParamArmLAngle swings arm outward/upward naturally
      const uRad = ((isLeft ? -armLDeg : -armRDeg) * 0.42 * Math.PI) / 180;
      const fRad = ((isLeft ? -foreLDeg : -foreRDeg) * 0.42 * Math.PI) / 180;
      const refX = isLeft ? 955.0 : 545.0;

      return (_tm, worldY) => {
        const [baseDx, baseDy] = torsoShiftAt(0, Math.min(worldY, 620));
        const shoulderWeight = smoothstep(508, 595, worldY);
        const elbowWeight = smoothstep(815, 895, worldY);

        const th1 = uRad * shoulderWeight;
        const cos1 = Math.cos(th1);
        const sin1 = Math.sin(th1);

        // Rotate point (refX, worldY) around Shoulder (shX, shY)
        const rx = refX - shX;
        const ry = worldY - shY;
        let px = shX + rx * cos1 - ry * sin1;
        let py = shY + rx * sin1 + ry * cos1;

        // Smoothly add forearm bend around rotated Elbow!
        if (elbowWeight > 0.001 && Math.abs(fRad) > 0.001) {
          const erx = elX - shX;
          const ery = elY - shY;
          const curElX = shX + erx * cos1 - ery * sin1;
          const curElY = shY + erx * sin1 + ery * cos1;
          const th2 = fRad * elbowWeight;
          const cos2 = Math.cos(th2);
          const sin2 = Math.sin(th2);
          const fx = px - curElX;
          const fy = py - curElY;
          px = curElX + fx * cos2 - fy * sin2;
          py = curElY + fx * sin2 + fy * cos2;
        }

        return [baseDx + (px - refX), baseDy + (py - worldY)];
      };
    };

    const armShiftL = makeArmShiftFn(true);
    const armShiftR = makeArmShiftFn(false);

    // Soft-body bust + garment chest shift
    const bustShiftAt = (_tm, worldY) => {
      const [tdx, tdy] = torsoShiftAt(0, worldY);
      const bell = Math.exp(-(((worldY - 655) / 82) ** 2));
      return [tdx + bustDx * bell, tdy + bustDy * bell];
    };

    // Skirt / Shorts sway + contrapposto shift
    const skirtShiftAt = (tm, worldY) => {
      const [ldx, ldy] = lowerBodyShiftAt(tm, worldY);
      const hemT = clamp((worldY - 880) / 360, 0, 1);
      return [ldx + (skirtSwayPx + breeze * 0.65) * hemT * hemT, ldy];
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

    // 1. Background Red Glow (if enabled in `11_Effects` and `effects === 'butterflies'`)
    const redGlow = layerById.get("Effect_RedGlow");
    if (redGlow?.visible && eq.effects !== "none") {
      ctx.save();
      ctx.globalAlpha = 0.85;
      ctx.drawImage(redGlow.img, redGlow.x, redGlow.y, redGlow.w, redGlow.h);
      ctx.restore();
    }

    // 2. Head-locked Crown + Flowing Back Hair (`01_BackHair`)
    const totalHeadRot = headRollRad + bodyRollRad * 0.45;
    const cosH = Math.cos(totalHeadRot);
    const sinH = Math.sin(totalHeadRot);
    for (const layer of groupsMap.get("01_BackHair") || []) {
      if (!layer.visible) continue;
      const sideForce = layer.id.includes("Left")
        ? hairSideL * 11.0
        : layer.id.includes("Right")
          ? hairSideR * 11.0
          : (hairSideL + hairSideR) * 5.2;
      const bhTipBendX = sideForce + breeze * 1.35 - angleX * 0.22;
      const bhWaveX = Math.sin(now * 0.0022 + (layer.id.includes("Left") ? 0.8 : -0.8)) * 1.6;
      const layerCx = layer.x + layer.w * 0.5;

      drawArticulatedHorizontalBands(
        ctx,
        layer.img,
        layer.x,
        layer.y,
        layer.w,
        layer.h,
        (_tm, worldY) => {
          const rawHeadT = clamp(1.0 - (worldY - (headPy - 10)) / 320.0, 0.0, 1.0);
          const headW = rawHeadT * rawHeadT * (3.0 - 2.0 * rawHeadT);
          const rx = layerCx - headPx;
          const ry = worldY - headPy;
          const rotDx = rx * cosH - ry * sinH - rx;
          const rotDy = rx * sinH + ry * cosH - ry;
          const headDx = bodyYawX + headYawX - angleX * 0.06 + rotDx;
          const headDy = breathY + headPitchY + rotDy;

          const flowT = clamp((worldY - 500.0) / 880.0, 0.0, 1.0);
          const bodyDx =
            bodyYawX * 0.72 - angleX * 0.14 + bhTipBendX * (flowT * flowT) + bhWaveX * Math.sin(flowT * Math.PI);
          const bodyDy = breathY * 0.82;
          return [headDx * headW + bodyDx * (1.0 - headW), headDy * headW + bodyDy * (1.0 - headW)];
        },
        18,
      );
    }

    // 3. Articulated Base Body (`02_Body` except Hands, which sit over sleeve cuffs!) + Soft-Body Bust
    for (const layer of groupsMap.get("02_Body") || []) {
      if (!layer.visible || layer.id === "Body_Hand_L" || layer.id === "Body_Hand_R") continue;
      const id = layer.id;

      if (id === "Body_Neck") {
        drawArticulatedHorizontalBands(
          ctx,
          layer.img,
          layer.x,
          layer.y,
          layer.w,
          layer.h,
          (_tm, worldY) => {
            const neckHeadW = Math.pow(clamp(1.0 - (worldY - 405.0) / 122.0, 0.0, 1.0), 1.15) * 0.72;
            const bendDx = -Math.sin(totalHeadRot) * (worldY - headPy) * neckHeadW;
            const [tdx, tdy] = torsoShiftAt(0, 520);
            return [tdx + headYawX * neckHeadW + bendDx, tdy + headPitchY * neckHeadW * 0.85];
          },
          14,
        );
      } else if (id === "Body_Torso") {
        drawArticulatedHorizontalBands(ctx, layer.img, layer.x, layer.y, layer.w, layer.h, torsoShiftAt, 16);
        if (wardrobeAssets.bust) {
          drawArticulatedHorizontalBands(
            ctx,
            wardrobeAssets.bust.img,
            wardrobeAssets.bust.x,
            wardrobeAssets.bust.y,
            wardrobeAssets.bust.w,
            wardrobeAssets.bust.h,
            bustShiftAt,
            12,
          );
        }
      } else if (id.endsWith("_L") && (id.includes("Shoulder") || id.includes("Arm") || id.includes("Forearm"))) {
        drawArticulatedHorizontalBands(ctx, layer.img, layer.x, layer.y, layer.w, layer.h, armShiftL, 16);
      } else if (id.endsWith("_R") && (id.includes("Shoulder") || id.includes("Arm") || id.includes("Forearm"))) {
        drawArticulatedHorizontalBands(ctx, layer.img, layer.x, layer.y, layer.w, layer.h, armShiftR, 16);
      } else {
        // Body_LowerBody, Body_Leg_L/R, Body_Foot_L/R
        drawArticulatedHorizontalBands(ctx, layer.img, layer.x, layer.y, layer.w, layer.h, lowerBodyShiftAt, 18);
      }
    }

    // 4. Modular Mix-and-Match Deformable & Tearable Wardrobe!
    const topState = clothPhysics.getSlotState("top");
    const botState = clothPhysics.getSlotState("bottom");
    const topRevealingUnderwear =
      eq.top === "none" ||
      (topState && (topState.tears.length > 0 || topState.maxTension > 0.22));
    const botRevealingUnderwear =
      eq.bottom === "none" ||
      (botState && (botState.tears.length > 0 || botState.maxTension > 0.22));

    // 4a. Base Lingerie (`underwear`: shown when bare OR when outer garment is stretched/torn!)
    if (eq.underwear && eq.underwear !== "none") {
      const uwParts = wardrobeAssets.items.underwear?.[eq.underwear];
      if (uwParts?.bra && topRevealingUnderwear) {
        drawDeformableGarment(ctx, uwParts.bra, "underwear", bustShiftAt);
      }
      if (uwParts?.panties && botRevealingUnderwear) {
        drawDeformableGarment(ctx, uwParts.panties, "underwear", lowerBodyShiftAt);
      }
    }

    // 4b. Legwear (`sheer_stockings_garter`, `white_kneehighs`, `crimson_ribbon_thighhighs`)
    if (eq.legwear && eq.legwear !== "none") {
      const lwParts = wardrobeAssets.items.legwear?.[eq.legwear];
      if (lwParts) {
        for (const part of Object.values(lwParts)) {
          drawDeformableGarment(ctx, part, "legwear", lowerBodyShiftAt);
        }
      }
    }

    // 4c. Footwear (`gothic_boots`, `strap_heels`)
    if (eq.footwear && eq.footwear !== "none") {
      const fwParts = wardrobeAssets.items.footwear?.[eq.footwear];
      if (fwParts) {
        for (const part of Object.values(fwParts)) {
          drawArticulatedHorizontalBands(ctx, part.img, part.x, part.y, part.w, part.h, lowerBodyShiftAt, 10);
        }
      }
    }

    // 4d. Top & Bottom in realistic tailoring order (`burgundy_offshoulder` tucks INTO skirt; knotted shirt/hoodie sit OVER shorts!)
    const drawSlotItem = (slotId) => {
      const itemId = eq[slotId];
      if (!itemId || itemId === "none") return;
      const parts = wardrobeAssets.items[slotId]?.[itemId];
      if (!parts) return;
      for (const [partKey, part] of Object.entries(parts)) {
        let fn = bustShiftAt;
        if (slotId === "bottom") fn = skirtShiftAt;
        else if (partKey === "armL" || partKey === "sleeve_l") fn = armShiftL;
        else if (partKey === "armR" || partKey === "sleeve_r") fn = armShiftR;
        else if (slotId === "outerwear") fn = torsoShiftAt;
        drawDeformableGarment(ctx, part, slotId, fn);
      }
    };

    if (eq.top === "burgundy_offshoulder") {
      drawSlotItem("top");
      drawSlotItem("bottom");
    } else {
      drawSlotItem("bottom");
      drawSlotItem("top");
    }

    // 4e. Outerwear (`biker_jacket`, `oversized_cardigan`)
    drawSlotItem("outerwear");

    // 5. Articulated Hands cleanly over sleeve cuffs + Neck Choker
    const handL = layerById.get("Body_Hand_L");
    const handR = layerById.get("Body_Hand_R");
    if (handL?.visible) {
      drawArticulatedHorizontalBands(ctx, handL.img, handL.x, handL.y, handL.w, handL.h, armShiftL, 10);
    }
    if (handR?.visible) {
      drawArticulatedHorizontalBands(ctx, handR.img, handR.x, handR.y, handR.w, handR.h, armShiftR, 10);
    }

    if (eq.choker === "ring_choker") {
      for (const cid of ["Choker_Band", "Choker_Ring"]) {
        const cl = layerById.get(cid);
        if (!cl?.visible) continue;
        const [tdx, tdy] = torsoShiftAt(0, 480);
        const cdx = tdx + headYawX * 0.45 - Math.sin(headRollRad) * 13.0;
        const cdy = tdy + headPitchY * 0.38;
        drawCurvedVerticalStrips(
          ctx,
          cl.img,
          cl.x + cdx,
          cl.y + cdy,
          cl.w,
          cl.h,
          cid === "Choker_Ring" ? hairFront * 2.4 + breeze * 0.3 : 0,
          0,
          8,
        );
      }
    }

    // 6. Head, Stencil Eyes, Approved v4.0 Mouth, and Flowing Front Hair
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
        let eTip = 0;
        if (id === "Effect_Butterflies") {
          edy = Math.sin(now * 0.0023) * 5.5;
          edx = Math.cos(now * 0.0016) * 3.5;
          eTip = Math.sin(now * 0.0031) * 3.2;
          ctx.globalAlpha = 0.92 + 0.08 * Math.sin(now * 0.004);
        } else if (id === "Effect_Particles") {
          edy = Math.sin(now * 0.0014 + 1.2) * 4.0;
          ctx.globalAlpha = 0.78 + 0.22 * Math.sin(now * 0.003);
        }
        drawCurvedVerticalStrips(ctx, layer.img, layer.x + edx, layer.y + edy, layer.w, layer.h, eTip, 0, 10);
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
          drawClippedEye(ctx, "EyeL", true, eyeLOpen, eyeLSmile, gazeX, gazeY, breathPhase);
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
          drawClippedEye(ctx, "EyeR", false, eyeROpen, eyeRSmile, gazeX, gazeY, breathPhase);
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

        if (id.startsWith("Face_Ear_")) {
          dx -= angleX * 0.24;
          dy += angleY * 0.08;
        } else if (id === "Face_Nose") {
          dx += angleX * 0.24;
          dy -= angleY * 0.15;
        } else if (id.startsWith("Face_Blush_")) {
          dx += angleX * 0.14;
          dy -= angleY * 0.08;
          alpha = clamp(0.56 + cheekBlush * 0.44, 0.32, 1.0);
        } else if (group === "06_Brows") {
          const browVal = id === "Brow_L" ? (frame.ParamBrowLY ?? 0) : (frame.ParamBrowRY ?? 0);
          dx += angleX * 0.18;
          dy += -angleY * 0.12 - browVal * 5.5;
        } else if (group === "08_FrontHair") {
          dx += angleX * 0.20;
          dy -= angleY * 0.11;
          if (id.startsWith("Bangs_")) {
            tipBendX = hairFront * 7.5 + breeze * 0.55;
          } else if (id.includes("Left")) {
            tipBendX = hairSideL * 11.5 + breeze * 0.95;
            midWaveX = Math.sin(now * 0.0024 + 0.5) * 1.4;
          } else if (id.includes("Right")) {
            tipBendX = hairSideR * 11.5 + breeze * 0.95;
            midWaveX = Math.sin(now * 0.0024 - 0.5) * 1.4;
          }
        }

        ctx.globalAlpha = alpha;
        if (Math.abs(tipBendX) >= 0.12 || Math.abs(midWaveX) >= 0.08) {
          drawCurvedVerticalStrips(
            ctx,
            layer.img,
            layer.x + dx,
            layer.y + dy,
            layer.w,
            layer.h,
            tipBendX,
            midWaveX,
            layer.h > 400 ? 16 : 10,
          );
        } else {
          ctx.drawImage(layer.img, layer.x + dx, layer.y + dy, layer.w, layer.h);
        }
        ctx.restore();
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
