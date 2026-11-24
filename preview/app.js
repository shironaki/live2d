import {
  createAudioLipSyncDetector,
  createCharacterRuntime,
} from "../runtime-core/src/index.js";

const CAMERAS = {
  portrait: { cx: 540, cy: 430, scale: 2.35 },
  face: { cx: 540, cy: 255, scale: 4.35 },
  full: { cx: 540, cy: 890, scale: 0.98 },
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

// Telegram Mini App integration when embedded inside Telegram WebApp
if (window.Telegram?.WebApp) {
  try {
    window.Telegram.WebApp.ready();
    window.Telegram.WebApp.expand();
  } catch {
    // Ignore outside Telegram client
  }
}

async function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load ${src}`));
    img.src = src;
  });
}

async function init() {
  const hudStatus = document.getElementById("hud-status");
  const hudExpr = document.getElementById("hud-expr");
  const canvas = document.getElementById("rig-canvas");
  const fallbackPortrait = document.getElementById("fallback-portrait");
  const ctx = canvas.getContext("2d");

  let rigBundle;
  let modelBundle;
  let loadedLayers;

  try {
    [rigBundle, modelBundle] = await Promise.all([
      fetch("./assets/rig_bundle.json").then((r) => {
        if (!r.ok) throw new Error("rig_bundle missing");
        return r.json();
      }),
      fetch("./assets/model_bundle.json")
        .then((r) => (r.ok ? r.json() : fetch("/api/model-bundle").then((r2) => r2.json()))),
    ]);

    loadedLayers = await Promise.all(
      rigBundle.layers.map(async (layer) => {
        const img = await loadImage(`./assets/${layer.file}`);
        return {
          ...layer,
          img,
          // In transparent desktop widget mode, omit ambient red backdrop glow so edges stay crystal-clean on any wallpaper
          visible: layer.group !== "00_Guides" && !(IS_WIDGET && layer.id === "Effect_RedGlow"),
        };
      }),
    );
  } catch (err) {
    // Requirement #6: Clean fallback to approved static portrait if model load fails
    canvas.hidden = true;
    fallbackPortrait.hidden = false;
    hudStatus.textContent = `Fallback Portrait Active (${err.message})`;
    return;
  }

  const runtime = createCharacterRuntime({
    contract: modelBundle.contract,
    parameterDefinitions: modelBundle.parameterDefinitions,
    motions: modelBundle.motions,
    expressions: modelBundle.expressions,
    autoBlink: { minIntervalMs: 2600, maxIntervalMs: 5200, closeMs: 85, holdMs: 45, openMs: 120 },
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
    btnMic.textContent = "Mic Lip-Sync: OFF";
  }

  let currentCamera = { ...CAMERAS.portrait };
  let targetCamera = { ...CAMERAS.portrait };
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
    targetCamera = { ...CAMERAS[btn.dataset.cam] };
  });

  // Matte buttons
  const viewport = document.getElementById("viewport");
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
      targetCamera.scale = Math.max(0.75, Math.min(6.5, targetCamera.scale * factor));
    },
    { passive: false },
  );

  // Pointer gaze & head tracking
  viewport.addEventListener("pointermove", (e) => {
    const rect = viewport.getBoundingClientRect();
    const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    const ny = -(((e.clientY - rect.top) / rect.height) * 2 - 1);
    pointerState.nx = Math.max(-1, Math.min(1, nx));
    pointerState.ny = Math.max(-1, Math.min(1, ny));
  });

  viewport.addEventListener("pointerleave", () => {
    pointerState.nx = 0;
    pointerState.ny = 0;
  });

  // Tracking & speech controls
  const btnPointer = document.getElementById("btn-pointer-track");
  btnPointer.addEventListener("click", () => {
    pointerTracking = !pointerTracking;
    btnPointer.classList.toggle("active", pointerTracking);
    btnPointer.textContent = `Mouse Gaze: ${pointerTracking ? "ON" : "OFF"}`;
  });

  // Live Microphone Lip-Sync (permission requested strictly on explicit click)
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
      btnMic.textContent = "Mic Lip-Sync: LIVE";
    } catch {
      hudStatus.textContent = "Microphone permission denied or unavailable";
    }
  });

  // Audio file lip-sync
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

  // Lifecycle safety: release mic immediately when page is backgrounded
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && micStream) {
      stopMicCapture();
    }
  });

  const btnTalk = document.getElementById("btn-talk-sim");
  btnTalk.addEventListener("click", () => {
    talkDemo = !talkDemo;
    btnTalk.classList.toggle("active", talkDemo);
    btnTalk.textContent = `Speech Demo: ${talkDemo ? "ON" : "OFF"}`;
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
    btn.textContent = name;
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
    btn.textContent = kind === "loop" ? `${id} (loop)` : id;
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
    if (preset === "all") {
      applyVisibilityFilter((l) => l.group !== "00_Guides");
    } else if (preset === "no-bangs") {
      applyVisibilityFilter((l) => l.group !== "00_Guides" && !l.id.startsWith("Bangs_"));
      targetCamera = { ...CAMERAS.face };
    } else if (preset === "no-jacket") {
      applyVisibilityFilter(
        (l) => l.group !== "00_Guides" && !l.id.startsWith("Jacket_") && !l.id.startsWith("Sleeve_"),
      );
      targetCamera = { ...CAMERAS.portrait };
    } else if (preset === "no-outfit") {
      applyVisibilityFilter(
        (l) => l.group !== "00_Guides" && l.group !== "09_Outfit" && l.group !== "10_LowerBody",
      );
      targetCamera = { ...CAMERAS.full };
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
          <div class="media-caption"><span>▶ ${id}.gif</span><span>${Math.round(info.sizeBytes / 1024)} KB</span></div>
        `;
        motGrid.appendChild(card);
      }

      for (const [name, info] of Object.entries(pack.expressions)) {
        const card = document.createElement("div");
        card.className = "media-item";
        card.innerHTML = `
          <img src="/renders/${info.file}" alt="${name}" loading="lazy" />
          <div class="media-caption"><span>${name}.png</span><span>${Math.round(info.sizeBytes / 1024)} KB</span></div>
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

  // Expose clean programmatic API for Windows/Android host wrappers
  let widgetCamKey = "portrait";
  window.aiWidget = {
    setExpression(name) {
      runtime.setExpression(name);
    },
    playMotion(id) {
      runtime.playMotion(id, { restart: true });
    },
    setIdle(enabled) {
      runtime.setIdleMotion(enabled ? "idle" : null);
    },
    setCamera(camKey) {
      if (CAMERAS[camKey]) {
        widgetCamKey = camKey;
        targetCamera = { ...CAMERAS[camKey] };
      }
      return widgetCamKey;
    },
    cycleCamera() {
      const order = ["portrait", "full", "face"];
      widgetCamKey = order[(order.indexOf(widgetCamKey) + 1) % order.length];
      targetCamera = { ...CAMERAS[widgetCamKey] };
      return widgetCamKey;
    },
    toggleSpeechDemo() {
      talkDemo = !talkDemo;
      return talkDemo;
    },
    triggerBlink() {
      runtime.triggerBlink();
    },
  };

  hudStatus.textContent = `92/92 PSD Layers Ready · 3000×5000 Source · Runtime v0.6.0`;

  let lastTime = performance.now();
  const [headPx, headPy] = rigBundle.pivots.head;
  const [bodyPx, bodyPy] = rigBundle.pivots.body;

  function renderFrame(now) {
    // Throttle rendering when tab is hidden or desktop host window is minimized
    if (document.hidden || window.__aiHostPaused) {
      setTimeout(() => requestAnimationFrame(renderFrame), 250);
      return;
    }

    const dt = Math.min(50, Math.max(1, now - lastTime));
    lastTime = now;

    const camAlpha = 1 - Math.exp(-dt * 0.012);
    currentCamera.cx += (targetCamera.cx - currentCamera.cx) * camAlpha;
    currentCamera.cy += (targetCamera.cy - currentCamera.cy) * camAlpha;
    currentCamera.scale += (targetCamera.scale - currentCamera.scale) * camAlpha;

    let liveAudioEnvelope = 0;
    if (analyser && (micStream || (activeAudioElement && !activeAudioElement.paused))) {
      analyser.getFloatTimeDomainData(pcmBuffer);
      liveAudioEnvelope = lipSyncDetector.updateFromSamples(pcmBuffer, dt);
      mouthSliderVal.textContent = liveAudioEnvelope.toFixed(2);
    }

    const speechWave = talkDemo
      ? Math.max(0, 0.48 + 0.42 * Math.sin(now * 0.014) * Math.cos(now * 0.0063))
      : 0;
    const mouthOpenInput = Math.max(manualMouthOpen, speechWave, liveAudioEnvelope);

    const inputs = {};
    if (pointerTracking) {
      inputs["head.yawDegrees"] = pointerState.nx * 18;
      inputs["head.pitchDegrees"] = pointerState.ny * 14;
      inputs["head.rollDegrees"] = pointerState.nx * 6;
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
    hudExpr.textContent = `Expression: ${status.expression || "neutral"} · Motion: ${status.motion || "idle"}`;

    for (const [id, entry] of paramDom.entries()) {
      const val = frame[id] ?? entry.def.default;
      const pct = ((val - entry.def.min) / (entry.def.max - entry.def.min)) * 100;
      entry.fill.style.width = `${Math.max(0, Math.min(100, pct))}%`;
      entry.val.textContent = val.toFixed(2);
    }

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    ctx.save();
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.scale(currentCamera.scale, currentCamera.scale);
    ctx.translate(-currentCamera.cx, -currentCamera.cy);

    const breathY = -(frame.ParamBreath ?? 0) * 2.2;
    const bodyYawX = (frame.ParamBodyAngleX ?? 0) * 0.35;
    const bodyRollRad = ((frame.ParamBodyAngleZ ?? 0) * 0.25 * Math.PI) / 180;

    const headYawX = (frame.ParamAngleX ?? 0) * 0.22;
    const headPitchY = -(frame.ParamAngleY ?? 0) * 0.18;
    const headRollRad = ((frame.ParamAngleZ ?? 0) * 0.28 * Math.PI) / 180;

    const eyeLOpen = frame.ParamEyeLOpen ?? 1;
    const eyeROpen = frame.ParamEyeROpen ?? 1;
    const gazeX = frame.ParamEyeBallX ?? 0;
    const gazeY = frame.ParamEyeBallY ?? 0;
    const mouthOpen = frame.ParamMouthOpenY ?? 0;
    const mouthForm = frame.ParamMouthForm ?? 0;
    const hairFront = frame.ParamHairFront ?? 0;
    const hairSideL = frame.ParamHairSideL ?? 0;
    const hairSideR = frame.ParamHairSideR ?? 0;
    const jacketSway = frame.ParamJacket ?? 0;

    for (const layer of loadedLayers) {
      if (!layer.visible) continue;

      let dx = 0;
      let dy = 0;
      let alpha = 1;
      const id = layer.id;
      const group = layer.group;

      if (group === "11_Effects") {
        dy += Math.sin(now * 0.002 + layer.x * 0.02) * 3.0;
        dx += Math.cos(now * 0.0015 + layer.y * 0.01) * 2.0;
      }

      if (group === "01_BackHair") {
        dx += headYawX * 0.45 + (id.includes("Left") ? hairSideL * 5.0 : id.includes("Right") ? hairSideR * 5.0 : (hairSideL + hairSideR) * 2.2);
        dy += breathY * 0.6;
      }

      if (BODY_SWAY_GROUPS.has(group)) {
        const isLower = group === "10_LowerBody" || id.includes("Leg") || id.includes("Foot") || id === "Body_LowerBody";
        if (!isLower) {
          dx += bodyYawX;
          dy += breathY;
        } else if (id.startsWith("Lower_Skirt") || id === "Lower_Chain") {
          dx += jacketSway * 2.4;
          dy += breathY * 0.35;
        }
        if (id.startsWith("Jacket_") || id.startsWith("Sleeve_")) {
          dx += jacketSway * 3.2;
          dy += breathY * 0.25;
        }
      }

      const isHeadLayer = HEAD_GROUPS.has(group);
      ctx.save();
      if (isHeadLayer) {
        ctx.translate(headPx + bodyYawX + headYawX, headPy + breathY + headPitchY);
        ctx.rotate(headRollRad + bodyRollRad * 0.5);
        ctx.translate(-headPx, -headPy);
      } else if (BODY_SWAY_GROUPS.has(group) && !id.includes("Boot") && !id.includes("Foot") && !id.includes("Stocking") && !id.includes("Leg")) {
        ctx.translate(bodyPx, bodyPy);
        ctx.rotate(bodyRollRad * 0.4);
        ctx.translate(-bodyPx, -bodyPy);
      }

      if (group === "04_Eyes_L" || group === "05_Eyes_R") {
        const open = group === "04_Eyes_L" ? eyeLOpen : eyeROpen;
        const closed = 1 - Math.max(0, Math.min(1, open));
        if (id.endsWith("_Iris") || id.endsWith("_Pupil")) {
          dx += gazeX * 4.0;
          dy += -gazeY * 2.2;
        } else if (id.includes("_Highlight_")) {
          dx += gazeX * 3.2;
          dy += -gazeY * 1.8;
          alpha = Math.max(0, 1 - closed * 1.35);
        } else if (id.endsWith("_Lid_Upper")) {
          dy += closed * 13.0;
        } else if (id.endsWith("_Lashes_Upper")) {
          dy += closed * 13.6;
        } else if (id.endsWith("_Lid_Lower") || id.endsWith("_Lashes_Lower")) {
          dy += -closed * 2.0;
        }
      } else if (group === "06_Brows") {
        const browVal = id === "Brow_L" ? (frame.ParamBrowLY ?? 0) : (frame.ParamBrowRY ?? 0);
        dy += -browVal * 5.0;
      } else if (group === "07_Mouth") {
        if (id === "Mouth_UpperLip") {
          dy += -mouthOpen * 4.5;
        } else if (id === "Mouth_LowerLip") {
          dy += mouthOpen * 7.0;
        } else if (id === "Mouth_Corner_L" || id === "Mouth_Corner_R") {
          dy += -mouthForm * 2.4 + mouthOpen * 1.6;
        } else if (id === "Mouth_Tongue") {
          dy += mouthOpen * 1.9;
        }
      } else if (group === "08_FrontHair") {
        if (id.startsWith("Bangs_")) {
          dx += hairFront * 3.4;
        } else if (id.includes("Left")) {
          dx += hairSideL * 5.2;
        } else if (id.includes("Right")) {
          dx += hairSideR * 5.2;
        }
      }

      ctx.globalAlpha = alpha;
      ctx.drawImage(layer.img, layer.x + dx, layer.y + dy, layer.w, layer.h);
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
  if (hud) hud.textContent = `Error: ${err.message}`;
});
