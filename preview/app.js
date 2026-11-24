import {
  createAudioLipSyncDetector,
  createCharacterRuntime,
} from "../runtime-core/src/index.js";

/**
 * Logical framing boxes on the 1500x2500 HiDPI rig canvas (cx = 750.0).
 * Dynamically fitted to any viewport width/height so Full Body, Portrait, and
 * Face Close-Up always frame Ai cleanly without clipping or tiny margins.
 */
const CAMERA_BOXES = {
  portrait: { cx: 750, cy: 555, boxW: 660, boxH: 940 },
  face: { cx: 750, cy: 382, boxW: 455, boxH: 560 },
  full: { cx: 750, cy: 1248, boxW: 940, boxH: 2330 },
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

const BODY_SWAY_GROUPS = new Set([
  "02_Body",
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

  const overlapLog = 0.65;
  for (let i = 0; i < strips; i++) {
    const t0 = i / strips;
    const t1 = (i + 1) / strips;
    const tm = (t0 + t1) * 0.5;

    const sy0 = Math.max(0, Math.floor(t0 * texH - (i > 0 ? 1 : 0)));
    const sy1 = Math.min(texH, Math.ceil(t1 * texH + (i < strips - 1 ? 1 : 0)));
    const sh = sy1 - sy0;
    if (sh <= 0) continue;

    const dy0 = y + (sy0 / texH) * h - (i > 0 ? overlapLog * 0.2 : 0);
    const dh = (sh / texH) * h + (i > 0 ? overlapLog * 0.2 : 0);
    const offsetX = tipBendX * (tm * tm) + midWaveX * Math.sin(tm * Math.PI);

    ctx.drawImage(img, 0, sy0, texW, sh, x + offsetX, dy0, w, dh);
  }
}

/**
 * Articulate a layer across horizontal bands with an arbitrary world-space (dx, dy) curve per row.
 * Used to lock BackHair's crown to the Head transform while flowing smoothly into torso & tip physics,
 * and to articulate Body_Neck smoothly from chin (72% head follow) to collarbones (0% head follow).
 */
function drawArticulatedHorizontalBands(ctx, img, x, y, w, h, shiftFn, bands = 16) {
  const texW = img.naturalWidth || img.width;
  const texH = img.naturalHeight || img.height;
  if (!texW || !texH) return;

  const overlapLog = 0.75;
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
  const canvas = document.getElementById("rig-canvas");
  const viewport = document.getElementById("viewport");
  const fallbackPortrait = document.getElementById("fallback-portrait");
  const ctx = canvas.getContext("2d", { alpha: true });

  let rigBundle;
  let modelBundle;
  let loadedLayers;

  try {
    const ASSET_VER = "v=4.0";
    [rigBundle, modelBundle] = await Promise.all([
      fetch(`./assets/rig_bundle.json?${ASSET_VER}`).then((r) => {
        if (!r.ok) throw new Error("rig_bundle missing");
        return r.json();
      }),
      fetch(`./assets/model_bundle.json?${ASSET_VER}`)
        .then((r) => (r.ok ? r.json() : fetch("/api/model-bundle").then((r2) => r2.json()))),
    ]);

    loadedLayers = await Promise.all(
      rigBundle.layers.map(async (layer) => {
        const img = await loadImage(`./assets/${layer.file}?${ASSET_VER}`);
        return {
          ...layer,
          img,
          visible: layer.group !== "00_Guides" && !(IS_WIDGET && layer.id === "Effect_RedGlow"),
        };
      }),
    );
  } catch (err) {
    canvas.hidden = true;
    fallbackPortrait.hidden = false;
    hudStatus.textContent = `Статичный портрет (${err.message})`;
    return;
  }

  const layerById = new Map(loadedLayers.map((l) => [l.id, l]));

  // Dedicated 4x supersampled offscreen buffers for artifact-free stencil eyes & anime mouth
  const eyeBufL = createOffscreenBuffer(520, 320);
  const eyeBufR = createOffscreenBuffer(520, 320);
  const mouthBuf = createOffscreenBuffer(480, 320);

  // Full-viewport HiDPI resize observer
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

  let activeCamKey = IS_WIDGET ? "portrait" : "portrait";
  let userZoom = 1.0;

  function computeTargetCamera(camKey, zoom = 1.0) {
    const spec = CAMERA_BOXES[camKey] || CAMERA_BOXES.portrait;
    const padFactor = IS_WIDGET ? 0.94 : 0.90;
    const fitScale = Math.min((viewW * padFactor) / spec.boxW, (viewH * padFactor) / spec.boxH);
    return {
      cx: spec.cx,
      cy: spec.cy,
      scale: fitScale * zoom,
    };
  }

  let currentCamera = computeTargetCamera(activeCamKey, userZoom);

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
    if (audioCtx.state === "suspended") {
      audioCtx.resume();
    }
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

  let pointerTracking = true;
  let talkDemo = false;
  let manualMouthOpen = 0;
  let pointerState = { nx: 0, ny: 0 };

  // Camera buttons
  document.getElementById("camera-chips").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-cam]");
    if (!btn) return;
    for (const b of e.currentTarget.querySelectorAll("button")) b.classList.remove("active");
    btn.classList.add("active");
    activeCamKey = btn.dataset.cam;
    userZoom = 1.0;
  });

  // Matte buttons
  document.getElementById("bg-chips").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-bg]");
    if (!btn) return;
    for (const b of e.currentTarget.querySelectorAll("button")) b.classList.remove("active");
    btn.classList.add("active");
    viewport.classList.remove("bg-dark", "bg-light", "bg-checker");
    viewport.classList.add(btn.dataset.bg);
  });

  // Wheel zoom on viewport
  viewport.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.1 : 0.91;
      userZoom = clamp(userZoom * factor, 0.55, 4.5);
    },
    { passive: false },
  );

  // Pointer gaze & head tracking
  viewport.addEventListener("pointermove", (e) => {
    const rect = viewport.getBoundingClientRect();
    const nx = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
    const ny = -(((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 - 1);
    pointerState.nx = clamp(nx, -1, 1);
    pointerState.ny = clamp(ny, -1, 1);
  });

  viewport.addEventListener("pointerleave", () => {
    pointerState.nx = 0;
    pointerState.ny = 0;
  });

  const btnPointer = document.getElementById("btn-pointer-track");
  btnPointer.addEventListener("click", () => {
    pointerTracking = !pointerTracking;
    btnPointer.classList.toggle("active", pointerTracking);
    btnPointer.textContent = `Взгляд: ${pointerTracking ? "ВКЛ" : "ВЫКЛ"}`;
  });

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
  document.getElementById("btn-audio-file").addEventListener("click", () => {
    audioInput.click();
  });
  audioInput.addEventListener("change", () => {
    const file = audioInput.files?.[0];
    if (!file) return;
    if (activeAudioElement) {
      activeAudioElement.pause();
    }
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
    if (document.hidden && micStream) {
      stopMicCapture();
    }
  });

  const btnTalk = document.getElementById("btn-talk-sim");
  btnTalk.addEventListener("click", () => {
    talkDemo = !talkDemo;
    btnTalk.classList.toggle("active", talkDemo);
    btnTalk.textContent = `Демо речи: ${talkDemo ? "ВКЛ" : "ВЫКЛ"}`;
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
      if (kind === "loop") {
        runtime.setIdleMotion(id);
      } else {
        runtime.playMotion(id, { restart: true });
      }
    });
    motionContainer.appendChild(btn);
  }

  // Parameter telemetry bars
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

  // Build Layer Tree UI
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
    if (groupName === "08_FrontHair" || groupName === "04_Eyes_L") details.open = true;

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

  function syncCameraChipUI(camKey) {
    for (const b of document.querySelectorAll("#camera-chips button[data-cam]")) {
      b.classList.toggle("active", b.dataset.cam === camKey);
    }
  }

  function applyVisibilityFilter(fn) {
    for (const l of loadedLayers) {
      l.visible = fn(l);
      layerCheckboxes.get(l.id).checked = l.visible;
    }
    for (const [gName, gLayers] of groupsMap.entries()) {
      groupCheckboxes.get(gName).checked = gLayers.some((item) => item.visible);
    }
  }

  document.getElementById("overlap-chips").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-preset]");
    if (!btn) return;
    for (const b of e.currentTarget.querySelectorAll("button")) b.classList.remove("active");
    btn.classList.add("active");
    const preset = btn.dataset.preset;
    userZoom = 1.0;
    if (preset === "all") {
      applyVisibilityFilter((l) => l.group !== "00_Guides" && !(IS_WIDGET && l.id === "Effect_RedGlow"));
    } else if (preset === "no-bangs") {
      applyVisibilityFilter(
        (l) => l.group !== "00_Guides" && !l.id.startsWith("Bangs_") && l.id !== "Face_Shadow",
      );
      activeCamKey = "face";
      syncCameraChipUI("face");
    } else if (preset === "no-jacket") {
      applyVisibilityFilter(
        (l) => l.group !== "00_Guides" && !l.id.startsWith("Jacket_") && !l.id.startsWith("Sleeve_"),
      );
      activeCamKey = "portrait";
      syncCameraChipUI("portrait");
    } else if (preset === "no-outfit") {
      applyVisibilityFilter(
        (l) =>
          l.group !== "00_Guides" &&
          l.group !== "09_Outfit" &&
          l.group !== "10_LowerBody" &&
          l.group !== "01_BackHair" &&
          l.group !== "08_FrontHair" &&
          l.group !== "11_Effects",
      );
      activeCamKey = "full";
      syncCameraChipUI("full");
    }
  });

  // Mobile bottom navigation + Telegram Media Pack Gallery Modal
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
  document.getElementById("btn-close-gallery").addEventListener("click", () => {
    galleryModal.classList.remove("open");
  });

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

  // Programmatic API for Windows WPF, Android host, and headless verification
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
      const order = ["portrait", "full", "face"];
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

  hudStatus.textContent = `92/92 слоёв PSD готовы · 3000×5000 HiDPI · Runtime v0.6.0`;

  const [headPx, headPy] = rigBundle.pivots.head;
  const [bodyPx, bodyPy] = rigBundle.pivots.body;
  const [mouthPx, mouthPy] = rigBundle.pivots.mouth || [750.0, 395.5];

  /**
   * Stencil-composited Live2D anime eye renderer:
   * Clips Iris + Pupil + Highlights strictly inside the dynamically-squished Sclera mask
   * and curves Upper/Lower Eyelashes cleanly without sliding any rectangular skin patches!
   */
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

    // Pinned-canthus almond/crescent lid displacement shared 1:1 by Sclera stencil AND Eyelashes!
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
      // 1. Draw column-warped Sclera aperture stencil (corners pinch cleanly, center arches organically!)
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

      // 2. Clip Iris + Pupil + Catchlights strictly inside the live warped Sclera alpha!
      ectx.globalCompositeOperation = "source-atop";
      const gx = gazeX * 5.2;
      const gy = -gazeY * 2.6 + closedT * 2.0 - smile * 0.9;

      if (ir?.visible) {
        ectx.drawImage(ir.img, ir.x + gx, ir.y + gy, ir.w, ir.h);
      }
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
        if (hl2?.visible) {
          ectx.drawImage(hl2.img, hl2.x + gx * 0.82, hl2.y + gy * 0.82, hl2.w, hl2.h);
        }
        if (hl1?.visible) {
          ectx.drawImage(hl1.img, hl1.x + gx * 0.72, hl1.y + gy * 0.72, hl1.w, hl1.h);
        }
        ectx.globalAlpha = 1.0;
      }
      ectx.globalCompositeOperation = "source-over";
    }

    // 3. Column-warped Lower & Upper Eyelashes riding the EXACT same pinned-canthus curve (never crosses iris!)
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

  /**
   * Stencil-composited anime mouth renderer on pure porcelain Face_Base:
   * Zero moving rectangular skin patches; crisp curved anime lip line when closed
   * and smooth clipped cavity + teeth + tongue when open/speaking.
   */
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

      // 1. Smooth organic anime mouth interior mask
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

      // 2. Clip teeth & warm tongue strictly inside the open mouth shape
      mctx.clip();
      if (cav?.visible) {
        mctx.drawImage(cav.img, mouthPx - halfW - 2, topY - 3, (halfW + 2) * 2, openH + 6);
      }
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

      // 3. Delicate upper & lower lip strokes + soft gloss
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

      // Soft lower-lip gloss highlight
      mctx.fillStyle = "rgba(255, 235, 240, 0.52)";
      mctx.beginPath();
      mctx.ellipse(mouthPx, botY + 2.1, 4.6, 1.2, 0, 0, Math.PI * 2);
      mctx.fill();
    } else {
      // Serene closed anime lip line + subtle rose gloss sheen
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

      // Tiny anime corner accents
      mctx.fillStyle = "rgba(110, 28, 48, 0.82)";
      for (const sgn of [-1, 1]) {
        mctx.beginPath();
        mctx.arc(mouthPx + sgn * halfW, mouthPy + cornerLift, 0.95, 0, Math.PI * 2);
        mctx.fill();
      }
    }

    mctx.restore();
    mainCtx.drawImage(
      mouthBuf.canvas,
      originX,
      originY,
      mouthBuf.canvas.width / SS,
      mouthBuf.canvas.height / SS,
    );
  }

  let lastTime = performance.now();

  function renderFrame(now) {
    if (document.hidden || window.__aiHostPaused) {
      setTimeout(() => requestAnimationFrame(renderFrame), 250);
      return;
    }

    const dt = Math.min(50, Math.max(1, now - lastTime));
    lastTime = now;

    const desiredCamera = computeTargetCamera(activeCamKey, userZoom);
    const camAlpha = 1 - Math.exp(-dt * 0.015);
    currentCamera.cx += (desiredCamera.cx - currentCamera.cx) * camAlpha;
    currentCamera.cy += (desiredCamera.cy - currentCamera.cy) * camAlpha;
    currentCamera.scale += (desiredCamera.scale - currentCamera.scale) * camAlpha;

    let liveAudioEnvelope = 0;
    if (analyser && (micStream || (activeAudioElement && !activeAudioElement.paused))) {
      analyser.getFloatTimeDomainData(pcmBuffer);
      liveAudioEnvelope = lipSyncDetector.updateFromSamples(pcmBuffer, dt);
      mouthSliderVal.textContent = liveAudioEnvelope.toFixed(2);
    }

    const speechWave = talkDemo
      ? Math.max(0, 0.46 + 0.42 * Math.sin(now * 0.014) * Math.cos(now * 0.0063))
      : 0;
    const mouthOpenInput = Math.max(manualMouthOpen, speechWave, liveAudioEnvelope);

    const inputs = {};
    if (pointerTracking) {
      inputs["head.yawDegrees"] = pointerState.nx * 18;
      inputs["head.pitchDegrees"] = pointerState.ny * 14;
      inputs["head.rollDegrees"] = pointerState.nx * 5.5;
      inputs["body.yawDegrees"] = pointerState.nx * 5;
      inputs["gaze.x"] = pointerState.nx * 0.88;
      inputs["gaze.y"] = pointerState.ny * 0.78;
    }
    if (mouthOpenInput > 0.005) {
      inputs["speech.mouthOpen"] = mouthOpenInput;
      inputs["audio.mouthOpen"] = mouthOpenInput;
    }

    const frame = runtime.update(inputs, dt);
    const status = runtime.getStatus();
    const exprRu = EXPR_LABELS_RU[status.expression] || status.expression || "Спокойствие";
    const motRu = MOTION_LABELS_RU[status.motion] || status.motion || "idle";
    hudExpr.textContent = `Эмоция: ${exprRu} · Движение: ${motRu}`;

    for (const [id, entry] of paramDom.entries()) {
      const val = frame[id] ?? entry.def.default;
      const pct = ((val - entry.def.min) / (entry.def.max - entry.def.min)) * 100;
      entry.fill.style.width = `${clamp(pct, 0, 100)}%`;
      entry.val.textContent = val.toFixed(2);
    }

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.translate(viewW * 0.5, viewH * 0.5);
    ctx.scale(currentCamera.scale, currentCamera.scale);
    ctx.translate(-currentCamera.cx, -currentCamera.cy);

    const breathVal = frame.ParamBreath ?? 0;
    const breathY = -breathVal * 2.8;
    const bodyYawX = (frame.ParamBodyAngleX ?? 0) * 0.42;
    const bodyRollRad = ((frame.ParamBodyAngleZ ?? 0) * 0.24 * Math.PI) / 180;

    const angleX = frame.ParamAngleX ?? 0;
    const angleY = frame.ParamAngleY ?? 0;
    const angleZ = frame.ParamAngleZ ?? 0;

    const headYawX = angleX * 0.34;
    const headPitchY = -angleY * 0.24;
    const headRollRad = (angleZ * 0.28 * Math.PI) / 180;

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
    const jacketSway = frame.ParamJacket ?? 0;

    const breeze = Math.sin(now * 0.0017) * 2.1;
    const breathPhase = now * 0.0022;

    let drewEyeL = false;
    let drewEyeR = false;
    let drewMouth = false;

    for (const layer of loadedLayers) {
      if (!layer.visible) continue;
      const id = layer.id;
      const group = layer.group;

      // Composite EyeL, EyeR, and Mouth as unified stencil groups at their exact draw-order slot!
      if (group === "04_Eyes_L") {
        if (!drewEyeL) {
          drewEyeL = true;
          ctx.save();
          ctx.translate(headPx + bodyYawX + headYawX, headPy + breathY + headPitchY);
          ctx.rotate(headRollRad + bodyRollRad * 0.45);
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
          ctx.translate(headPx + bodyYawX + headYawX, headPy + breathY + headPitchY);
          ctx.rotate(headRollRad + bodyRollRad * 0.45);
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
          ctx.translate(headPx + bodyYawX + headYawX, headPy + breathY + headPitchY);
          ctx.rotate(headRollRad + bodyRollRad * 0.45);
          ctx.translate(-headPx + angleX * 0.20, -headPy - angleY * 0.13);
          drawClippedMouth(ctx, mouthOpen, mouthForm);
          ctx.restore();
        }
        continue;
      }

      let dx = 0;
      let dy = 0;
      let alpha = 1.0;
      let tipBendX = 0;
      let midWaveX = 0;

      if (group === "11_Effects") {
        if (id === "Effect_Butterflies") {
          dy += Math.sin(now * 0.0023) * 5.5;
          dx += Math.cos(now * 0.0016) * 3.5;
          tipBendX = Math.sin(now * 0.0031) * 3.2;
          alpha = 0.92 + 0.08 * Math.sin(now * 0.004);
        } else if (id === "Effect_Particles") {
          dy += Math.sin(now * 0.0014 + 1.2) * 4.0;
          alpha = 0.78 + 0.22 * Math.sin(now * 0.003);
        }
      }

      // Head-locked crown + flowing back-hair deformer (01_BackHair):
      // Crown behind skull (y <= headPy) moves 100% with Head yaw/pitch/roll; lower curtain flows with torso & spring physics!
      if (group === "01_BackHair") {
        const sideForce = id.includes("Left")
          ? hairSideL * 11.0
          : id.includes("Right")
            ? hairSideR * 11.0
            : (hairSideL + hairSideR) * 5.2;
        const bhTipBendX = sideForce + breeze * 1.35 - angleX * 0.22;
        const bhWaveX = Math.sin(now * 0.0022 + (id.includes("Left") ? 0.8 : -0.8)) * 1.6;
        const totalHeadRot = headRollRad + bodyRollRad * 0.45;
        const cosH = Math.cos(totalHeadRot);
        const sinH = Math.sin(totalHeadRot);
        const layerCx = layer.x + layer.w * 0.5;

        ctx.save();
        ctx.globalAlpha = alpha;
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
            // Exact rigid-head displacement at (layerCx, worldY)
            const rx = layerCx - headPx;
            const ry = worldY - headPy;
            const rotDx = rx * cosH - ry * sinH - rx;
            const rotDy = rx * sinH + ry * cosH - ry;
            const headDx = bodyYawX + headYawX - angleX * 0.06 + rotDx;
            const headDy = breathY + headPitchY + rotDy;

            // Lower hair curtain sway (t=0 at shoulders y=520 -> t=1 at tips y=1400)
            const flowT = clamp((worldY - 500.0) / 880.0, 0.0, 1.0);
            const bodyDx = bodyYawX * 0.72 - angleX * 0.14 + bhTipBendX * (flowT * flowT) + bhWaveX * Math.sin(flowT * Math.PI);
            const bodyDy = breathY * 0.82;

            return [headDx * headW + bodyDx * (1.0 - headW), headDy * headW + bodyDy * (1.0 - headW)];
          },
          18,
        );
        ctx.restore();
        continue;
      }

      // Articulated neck deformer: top behind chin follows 72% Head, mid-neck (choker) 45%, collarbones 0% (welded to Body_Torso!)
      if (id === "Body_Neck") {
        const totalHeadRot = headRollRad + bodyRollRad * 0.45;
        ctx.save();
        ctx.translate(bodyPx, bodyPy);
        ctx.rotate(bodyRollRad * 0.38);
        ctx.translate(-bodyPx, -bodyPy);
        drawArticulatedHorizontalBands(
          ctx,
          layer.img,
          layer.x,
          layer.y,
          layer.w,
          layer.h,
          (tm, worldY) => {
            const neckHeadW = Math.pow(clamp(1.0 - (worldY - 405.0) / 118.0, 0.0, 1.0), 1.15) * 0.72;
            const bendDx = -Math.sin(totalHeadRot) * (worldY - headPy) * neckHeadW;
            return [bodyYawX + headYawX * neckHeadW + bendDx, breathY + headPitchY * neckHeadW * 0.85];
          },
          12,
        );
        ctx.restore();
        continue;
      }

      if (BODY_SWAY_GROUPS.has(group)) {
        const isLowerPinned =
          id.includes("Boot") || id.includes("Foot") || id.includes("Stocking") || id.includes("Leg");
        if (!isLowerPinned) {
          dx += bodyYawX;
          dy += breathY;
        }
        if (id.startsWith("Choker_")) {
          // Choker sits at mid-neck (y~455 -> matches Body_Neck's 45% head-follow weight!)
          dx += headYawX * 0.45 - Math.sin(headRollRad) * 14.0;
          dy += headPitchY * 0.38;
          if (id === "Choker_Ring") {
            tipBendX = hairFront * 2.2 + breeze * 0.25;
          }
        }
        if (id.startsWith("Lower_Skirt") || id === "Lower_Chain") {
          tipBendX = jacketSway * 5.5 + breeze * 0.7;
          dy += breathY * 0.35;
        } else if (id.startsWith("Jacket_") || id.startsWith("Sleeve_")) {
          tipBendX = jacketSway * 4.8 + breeze * 0.5;
          dy += breathY * 0.28;
        }
      }

      const isHeadLayer = HEAD_GROUPS.has(group);
      ctx.save();
      if (isHeadLayer) {
        ctx.translate(headPx + bodyYawX + headYawX, headPy + breathY + headPitchY);
        ctx.rotate(headRollRad + bodyRollRad * 0.45);
        ctx.translate(-headPx, -headPy);

        // 2.5D depth parallax inside the head
        if (id.startsWith("Face_Ear_")) {
          dx += -angleX * 0.24;
          dy += angleY * 0.08;
        } else if (id === "Face_Nose") {
          dx += angleX * 0.24;
          dy += -angleY * 0.15;
        } else if (id.startsWith("Face_Blush_")) {
          dx += angleX * 0.14;
          dy += -angleY * 0.08;
          alpha = clamp(0.62 + cheekBlush * 0.45, 0.35, 1.0);
        } else if (group === "06_Brows") {
          const browVal = id === "Brow_L" ? (frame.ParamBrowLY ?? 0) : (frame.ParamBrowRY ?? 0);
          dx += angleX * 0.18;
          dy += -angleY * 0.12 - browVal * 5.5;
        } else if (group === "08_FrontHair") {
          dx += angleX * 0.20;
          dy += -angleY * 0.11;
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
      } else if (
        BODY_SWAY_GROUPS.has(group) &&
        !id.includes("Boot") &&
        !id.includes("Foot") &&
        !id.includes("Stocking") &&
        !id.includes("Leg")
      ) {
        ctx.translate(bodyPx, bodyPy);
        ctx.rotate(bodyRollRad * 0.38);
        ctx.translate(-bodyPx, -bodyPy);
      }

      ctx.globalAlpha = alpha;
      if (Math.abs(tipBendX) >= 0.12 || Math.abs(midWaveX) >= 0.08) {
        const strips = layer.h > 400 ? 16 : 10;
        drawCurvedVerticalStrips(ctx, layer.img, layer.x + dx, layer.y + dy, layer.w, layer.h, tipBendX, midWaveX, strips);
      } else {
        ctx.drawImage(layer.img, layer.x + dx, layer.y + dy, layer.w, layer.h);
      }
      ctx.restore();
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
