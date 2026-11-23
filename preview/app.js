import { createCharacterRuntime } from "/runtime-core/src/index.js";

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
  const ctx = canvas.getContext("2d");

  const [rigBundle, modelBundle] = await Promise.all([
    fetch("./assets/rig_bundle.json").then((r) => r.json()),
    fetch("/api/model-bundle").then((r) => r.json()),
  ]);

  // Load all 92 layer PNGs concurrently
  const loadedLayers = await Promise.all(
    rigBundle.layers.map(async (layer) => {
      const img = await loadImage(`./assets/${layer.file}`);
      return {
        ...layer,
        img,
        visible: layer.group !== "00_Guides",
      };
    }),
  );

  // Instantiate our actual @ai-living-character/runtime-core@0.5.0 engine!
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

  hudStatus.textContent = `92/92 PSD Layers Ready · 3000×5000 Source · Runtime v0.5.0`;

  // Render & kinematics loop
  let lastTime = performance.now();
  const [headPx, headPy] = rigBundle.pivots.head;
  const [bodyPx, bodyPy] = rigBundle.pivots.body;

  function renderFrame(now) {
    const dt = Math.min(50, Math.max(1, now - lastTime));
    lastTime = now;

    // Smooth camera interpolation
    const camAlpha = 1 - Math.exp(-dt * 0.012);
    currentCamera.cx += (targetCamera.cx - currentCamera.cx) * camAlpha;
    currentCamera.cy += (targetCamera.cy - currentCamera.cy) * camAlpha;
    currentCamera.scale += (targetCamera.scale - currentCamera.scale) * camAlpha;

    const speechWave = talkDemo
      ? Math.max(0, 0.48 + 0.42 * Math.sin(now * 0.014) * Math.cos(now * 0.0063))
      : 0;
    const mouthOpenInput = Math.max(manualMouthOpen, speechWave);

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

    // Update parameter telemetry UI
    for (const [id, entry] of paramDom.entries()) {
      const val = frame[id] ?? entry.def.default;
      const pct = ((val - entry.def.min) / (entry.def.max - entry.def.min)) * 100;
      entry.fill.style.width = `${Math.max(0, Math.min(100, pct))}%`;
      entry.val.textContent = val.toFixed(2);
    }

    // Clear stage
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Apply camera transform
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

      // Ambient effects gentle float
      if (group === "11_Effects") {
        dy += Math.sin(now * 0.002 + layer.x * 0.02) * 3.0;
        dx += Math.cos(now * 0.0015 + layer.y * 0.01) * 2.0;
      }

      // BackHair secondary physics
      if (group === "01_BackHair") {
        dx += headYawX * 0.45 + (id.includes("Left") ? hairSideL * 5.0 : id.includes("Right") ? hairSideR * 5.0 : (hairSideL + hairSideR) * 2.2);
        dy += breathY * 0.6;
      }

      // Body / Outfit / LowerBody sway & breathing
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

      // Head-attached layers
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

      // Per-organ facial rig deformations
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
        dy += -browVal * 3.5;
      } else if (group === "07_Mouth") {
        if (id === "Mouth_UpperLip") {
          dy += -mouthOpen * 3.0;
        } else if (id === "Mouth_LowerLip") {
          dy += mouthOpen * 4.6;
        } else if (id === "Mouth_Corner_L" || id === "Mouth_Corner_R") {
          dy += -mouthForm * 1.7 + mouthOpen * 1.4;
        } else if (id === "Mouth_Tongue") {
          dy += mouthOpen * 1.6;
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
