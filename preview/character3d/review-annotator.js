/**
 * ReviewAnnotator — Interactive 3D Bone-Anchored Pinning & 2D Freehand Marker Studio (`📌 Пометки`).
 *
 * Lets the user point directly at any 3D mesh, garment, seam, face feature, or pose spot in `preview`,
 * drop numbered 3D-anchored pins (`#1`, `#2`...) or draw freehand marker circles/arrows, write what
 * belongs where or what needs fixing, and auto-persist everything + a composite PNG screenshot to
 * `preview/annotations/review_notes.json` via `/api/annotations`.
 */

import * as THREE from "../vendor/three.module.min.js";

/**
 * Context inferred for legacy pins recorded before `contactPose` was persisted. Lets clicking a pin
 * re-engage the contact pose it was marked in instead of
 * showing a neutral idle pose that doesn't match the note.
 */
const LEGACY_PIN_CONTEXT = {
  1: { contactPose: "handshake" },
  2: { contactPose: "touch_cheek" },
  3: { contactPose: "fix_hair" },
  // Pins #4–7 were saved in bra_panties even though their notes target the choker,
  // jacket cuffs, and skirt. Restore the closest matching review outfit without
  // rewriting the user's original pin data.
  4: { contactPose: "fix_choker", outfitPreset: "street_casual" },
  5: { contactPose: "fix_sleeve", outfitPreset: "gothic_canon" },
  6: { contactPose: "fix_sleeve", outfitPreset: "gothic_canon" },
  7: { contactPose: "fix_skirt", outfitPreset: "street_casual" },
};

export const REVIEW_CATEGORIES = [
  { id: "garment", labelRu: "👗 Одежда / шов", color: "#ff477e", hex: 0xff477e },
  { id: "appearance", labelRu: "💖 Внешность Аи", color: "#c084fc", hex: 0xc084fc },
  { id: "anatomy_pose", labelRu: "🦴 Анатомия / поза", color: "#38bdf8", hex: 0x38bdf8 },
  { id: "interaction", labelRu: "✨ Интерактив", color: "#fbbf24", hex: 0xfbbf24 },
];

export class ReviewAnnotator {
  constructor(arg1, arg2 = {}) {
    const isElementArg =
      arg1 && typeof arg1 === "object" && typeof arg1.appendChild === "function";
    const opts = isElementArg ? arg2 || {} : arg1 || {};

    this.viewportWrap = isElementArg ? arg1 : opts.viewportWrap || null;
    this._attachedVp = opts.viewport || null;
    this._getVpFn = typeof opts.getVrmViewport === "function" ? opts.getVrmViewport : null;
    this.options = opts;
    this.getVp = () => this._attachedVp || (this._getVpFn ? this._getVpFn() : null);

    this.onCountChanged = opts.onCountChanged || opts.onCountChange || null;
    this.onToast = opts.onToast || null;

    this.mode = "off"; // 'off' | 'pin3d' | 'draw2d' | 'orbit'
    this.pinsVisible = true;
    this.brushColor = "#ff3870";
    this.pins = [];     // { id, num, category, text, meshName, matName, garmentRu, boneName, localPos:[x,y,z], worldPos:[x,y,z], camera:{pos,target,fov}, outfit, pose, createdAt }
    this.strokes = [];  // { color, width, points: [[nx, ny], ...] } normalized [0..1]
    this._activeStroke = null;
    this._editingPinId = null;
    this._pinMeshes = new Map(); // id -> THREE.Mesh
    this._pinDomEls = new Map(); // id -> HTMLElement
    this._raf = 0;

    if (!this.viewportWrap || typeof document === "undefined") return;

    this._buildDomOverlays();
    this._bindEvents();
    this._loadSavedFromServer();
    this._startProjectionLoop();
  }

  attachViewport(vp) {
    this._attachedVp = vp || null;
    if (vp?.vrm && this.pins.length > 0) {
      for (const p of this.pins) this._attachPinVisuals(p);
    }
  }

  _buildDomOverlays() {
    // 1. 2D Freehand Marker Canvas
    this.drawCanvas = document.createElement("canvas");
    this.drawCanvas.id = "review-draw-canvas";
    this.drawCanvas.className = "review-draw-canvas";
    this.viewportWrap.appendChild(this.drawCanvas);
    this.drawCtx = this.drawCanvas.getContext("2d");

    // 2. 3D Projected Numbered Pin Badges Layer
    this.pinsLayer = document.createElement("div");
    this.pinsLayer.id = "review-pins-layer";
    this.pinsLayer.className = "review-pins-layer";
    this.viewportWrap.appendChild(this.pinsLayer);

    // 3. Floating Top Review Control Bar (shown when Review Mode is active)
    this.toolbar = document.createElement("div");
    this.toolbar.id = "review-studio-bar";
    this.toolbar.className = "review-studio-bar";
    this.toolbar.hidden = true;
    this.toolbar.innerHTML = `
      <div class="review-bar-row">
        <button class="review-tool-btn active" data-rtool="pin3d" title="Кликните в любое место на Аи, чтобы поставить 3D-метку">📍 3D-точка на модели</button>
        <button class="review-tool-btn" data-rtool="draw2d" title="Обвести маркером прямо поверх экрана">✏️ Маркер</button>
        <button class="review-tool-btn" data-rtool="orbit" title="Повернуть камеру 360°, не выключая режим ревью">🔄 Повернуть 360°</button>
        <span class="review-sep"></span>
        <span class="review-color-group" id="review-color-group">
          <button class="review-swatch active" data-rcol="#ff3870" style="background:#ff3870;" title="Красный маркер"></button>
          <button class="review-swatch" data-rcol="#38bdf8" style="background:#38bdf8;" title="Голубой маркер"></button>
          <button class="review-swatch" data-rcol="#fbbf24" style="background:#fbbf24;" title="Жёлтый маркер"></button>
          <button class="review-mini-btn" id="btn-review-undo-stroke" title="Отменить последнюю линию маркера">↩ Штрих</button>
        </span>
        <span class="review-sep"></span>
        <button class="review-mini-btn accent" id="btn-review-copy">📋 Скопировать пометки</button>
        <button class="review-mini-btn" id="btn-review-clear" title="Удалить все пометки и рисунки">🗑 Очистить</button>
        <button class="review-mini-btn close" id="btn-review-done">✕ Готово</button>
      </div>
      <div class="review-bar-hint" id="review-bar-hint">
        📍 Кликните в любое место на Аи (одежда, лицо, рука, шов) — точка прикрепится к 3D-модели и автоматически сохранится в проект!
      </div>
    `;
    this.viewportWrap.appendChild(this.toolbar);

    // 4. Inline Pin Note Editor Card
    this.editorCard = document.createElement("div");
    this.editorCard.id = "review-pin-editor";
    this.editorCard.className = "review-pin-editor";
    this.editorCard.hidden = true;
    this.editorCard.innerHTML = `
      <div class="rpe-header">
        <span class="rpe-title" id="rpe-title">Метка #1</span>
        <span class="rpe-target" id="rpe-target">3D-метка</span>
      </div>
      <div class="rpe-cats" id="rpe-cats">
        ${REVIEW_CATEGORIES.map(
          (c, i) => `<button class="rpe-cat ${i === 0 ? "active" : ""}" data-rcat="${c.id}">${c.labelRu}</button>`
        ).join("")}
      </div>
      <textarea id="rpe-input" class="rpe-input" rows="2" placeholder="Напишите, что здесь не так или что добавить (Enter — сохранить)…"></textarea>
      <div class="rpe-actions">
        <button class="review-mini-btn" id="rpe-delete" style="color:#fda4af;">Удалить</button>
        <div style="display:flex;gap:6px;">
          <button class="review-mini-btn" id="rpe-cancel">Закрыть</button>
          <button class="review-mini-btn accent" id="rpe-save">💾 Сохранить</button>
        </div>
      </div>
    `;
    this.viewportWrap.appendChild(this.editorCard);

    // 5. Compact Floating Pin List Drawer (top-right inside viewport when pins > 0)
    this.listCard = document.createElement("div");
    this.listCard.id = "review-pin-list";
    this.listCard.className = "review-pin-list";
    this.listCard.hidden = true;
    this.viewportWrap.appendChild(this.listCard);

    if (typeof ResizeObserver !== "undefined") {
      this._ro = new ResizeObserver(() => this._resizeDrawCanvas());
      this._ro.observe(this.viewportWrap);
    }
    this._resizeDrawCanvas();
  }

  _resizeDrawCanvas() {
    const w = Math.max(1, this.viewportWrap.clientWidth || 800);
    const h = Math.max(1, this.viewportWrap.clientHeight || 600);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.drawCanvas.width = Math.round(w * dpr);
    this.drawCanvas.height = Math.round(h * dpr);
    this.drawCanvas.style.width = `${w}px`;
    this.drawCanvas.style.height = `${h}px`;
    this._redrawStrokes();
  }

  setMode(nextMode) {
    this.mode = nextMode; // 'off' | 'pin3d' | 'draw2d' | 'orbit'
    const active = this.mode !== "off";
    this.toolbar.hidden = !active;
    this.drawCanvas.style.pointerEvents = this.mode === "draw2d" ? "auto" : "none";
    this.drawCanvas.style.cursor = this.mode === "draw2d" ? "crosshair" : "";

    const vp = this.getVp();
    if (vp?.renderer?.domElement) {
      vp.renderer.domElement.style.cursor = this.mode === "pin3d" ? "crosshair" : "";
    }
    // 📌 While annotating, viewport clicks only place pins — no touch/caress/garment reactions.
    vp?.setAnnotationModeActive?.(this.mode === "pin3d" || this.mode === "draw2d");

    for (const b of this.toolbar.querySelectorAll("[data-rtool]")) {
      b.classList.toggle("active", b.dataset.rtool === this.mode);
    }

    const hint = this.toolbar.querySelector("#review-bar-hint");
    if (hint) {
      if (this.mode === "pin3d") {
        hint.textContent = "📍 Кликните на любое место 3D-модели Аи, чтобы поставить номерную метку и подписать её (Правая кнопка / колёсико — зум/панорама).";
      } else if (this.mode === "draw2d") {
        hint.textContent = "✏️ Обведите маркером проблемное место прямо на экране (все линии и скриншот автоматически сохраняются!).";
      } else if (this.mode === "orbit") {
        hint.textContent = "🔄 Поверните Аи под нужным ракурсом и снова нажмите «📍 3D-точка» или «✏️ Маркер».";
      }
    }

    if (!active) {
      this._closeEditor();
    }
    this._renderPinList();
    if (this.onCountChanged) this.onCountChanged(this.pins.length + this.strokes.length, active);
  }

  toggleReviewStudio() {
    if (!this.viewportWrap) return false;
    if (this.mode === "off") {
      this.setMode("pin3d");
      return true;
    }
    this.setMode("off");
    return false;
  }

  toggleActive() {
    return this.toggleReviewStudio();
  }

  _bindEvents() {
    // Toolbar clicks
    this.toolbar.addEventListener("click", (ev) => {
      const toolBtn = ev.target.closest("[data-rtool]");
      if (toolBtn) {
        this.setMode(toolBtn.dataset.rtool);
        return;
      }
      const colBtn = ev.target.closest("[data-rcol]");
      if (colBtn) {
        this.brushColor = colBtn.dataset.rcol;
        for (const s of this.toolbar.querySelectorAll("[data-rcol]")) {
          s.classList.toggle("active", s === colBtn);
        }
        if (this.mode !== "draw2d") this.setMode("draw2d");
        return;
      }
    });

    this.toolbar.querySelector("#btn-review-undo-stroke")?.addEventListener("click", () => {
      if (this.strokes.length > 0) {
        this.strokes.pop();
        this._redrawStrokes();
        this._persistToServer();
        if (this.onCountChanged) this.onCountChanged(this.pins.length + this.strokes.length, this.mode !== "off");
      }
    });

    this.toolbar.querySelector("#btn-review-copy")?.addEventListener("click", () => {
      this.copyMarkdownReport();
    });

    this.toolbar.querySelector("#btn-review-clear")?.addEventListener("click", () => {
      this.clearAll();
    });

    this.toolbar.querySelector("#btn-review-done")?.addEventListener("click", () => {
      this.setMode("off");
    });

    // 2D Drawing Canvas pointer events
    this.drawCanvas.addEventListener("pointerdown", (ev) => {
      if (this.mode !== "draw2d" || ev.button !== 0) return;
      ev.preventDefault();
      this.drawCanvas.setPointerCapture(ev.pointerId);
      const pt = this._normPt(ev);
      this._activeStroke = { color: this.brushColor, width: 3.5, points: [pt] };
      this.strokes.push(this._activeStroke);
      this._redrawStrokes();
    });

    this.drawCanvas.addEventListener("pointermove", (ev) => {
      if (!this._activeStroke) return;
      const pt = this._normPt(ev);
      const last = this._activeStroke.points[this._activeStroke.points.length - 1];
      if (Math.hypot(pt[0] - last[0], pt[1] - last[1]) > 0.002) {
        this._activeStroke.points.push(pt);
        this._redrawStrokes();
      }
    });

    const finishStroke = () => {
      if (!this._activeStroke) return;
      this._activeStroke = null;
      this._persistToServer(true);
      if (this.onCountChanged) this.onCountChanged(this.pins.length + this.strokes.length, this.mode !== "off");
    };
    this.drawCanvas.addEventListener("pointerup", finishStroke);
    this.drawCanvas.addEventListener("pointercancel", finishStroke);

    // 3D Surface Pin placement (`capture` phase on viewportWrap when `mode === 'pin3d'`)
    let downXY = null;
    this.viewportWrap.addEventListener(
      "pointerdown",
      (ev) => {
        if (this.mode !== "pin3d" || ev.button !== 0) return;
        // Ignore clicks on UI panels/buttons/pins/editor!
        if (
          ev.target.closest(".review-studio-bar") ||
          ev.target.closest(".review-pin-editor") ||
          ev.target.closest(".review-pin-list") ||
          ev.target.closest(".review-pin-badge") ||
          ev.target.closest(".hud-bar") ||
          ev.target.closest(".floating-angle-bar")
        ) {
          return;
        }
        downXY = [ev.clientX, ev.clientY];
      },
      true
    );

    this.viewportWrap.addEventListener(
      "pointerup",
      (ev) => {
        if (this.mode !== "pin3d" || !downXY || ev.button !== 0) return;
        const moved = Math.hypot(ev.clientX - downXY[0], ev.clientY - downXY[1]);
        downXY = null;
        const maxSlop = ev.pointerType === "touch" ? 18 : 8;
        if (moved > maxSlop) return; // Was a camera drag, not a pin click/tap!

        const vp = this.getVp();
        if (!vp) return;
        const hitInfo = vp.raycastCharacterSurface(ev.clientX, ev.clientY);
        if (!hitInfo) {
          if (this.onToast) this.onToast("📌 Пометки", "Кликните прямо по 3D-модели Аи, чтобы прикрепить метку к поверхности!");
          return;
        }
        ev.stopPropagation();
        this._createPinFromHit(hitInfo, ev.clientX, ev.clientY);
      },
      true
    );

    // Editor card events
    this.editorCard.querySelector("#rpe-cats")?.addEventListener("click", (ev) => {
      const btn = ev.target.closest("[data-rcat]");
      if (!btn) return;
      for (const b of this.editorCard.querySelectorAll("[data-rcat]")) {
        b.classList.toggle("active", b === btn);
      }
    });

    this.editorCard.querySelector("#rpe-save")?.addEventListener("click", () => this._commitEditorSave());
    this.editorCard.querySelector("#rpe-cancel")?.addEventListener("click", () => this._closeEditor());
    this.editorCard.querySelector("#rpe-delete")?.addEventListener("click", () => {
      if (this._editingPinId) this.deletePin(this._editingPinId);
    });
    this.editorCard.querySelector("#rpe-input")?.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" && !ev.shiftKey) {
        ev.preventDefault();
        this._commitEditorSave();
      } else if (ev.key === "Escape") {
        this._closeEditor();
      }
    });
  }

  _normPt(ev) {
    const r = this.drawCanvas.getBoundingClientRect();
    return [
      Math.max(0, Math.min(1, (ev.clientX - r.left) / Math.max(1, r.width))),
      Math.max(0, Math.min(1, (ev.clientY - r.top) / Math.max(1, r.height))),
    ];
  }

  _redrawStrokes() {
    const ctx = this.drawCtx;
    const w = this.drawCanvas.width;
    const h = this.drawCanvas.height;
    ctx.clearRect(0, 0, w, h);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    for (const s of this.strokes) {
      if (!s.points || s.points.length === 0) continue;
      ctx.save();
      ctx.strokeStyle = s.color || "#ff3870";
      ctx.lineWidth = (s.width || 3.5) * dpr;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.shadowColor = "rgba(0,0,0,0.65)";
      ctx.shadowBlur = 4 * dpr;
      ctx.beginPath();
      ctx.moveTo(s.points[0][0] * w, s.points[0][1] * h);
      for (let i = 1; i < s.points.length; i++) {
        ctx.lineTo(s.points[i][0] * w, s.points[i][1] * h);
      }
      if (s.points.length === 1) {
        ctx.arc(s.points[0][0] * w, s.points[0][1] * h, 2.5 * dpr, 0, Math.PI * 2);
      }
      ctx.stroke();
      ctx.restore();
    }
  }

  _createPinFromHit(hitInfo, clientX, clientY) {
    const vp = this.getVp();
    const nextNum = this.pins.length > 0 ? Math.max(...this.pins.map((p) => p.num)) + 1 : 1;
    const id = `pin_${Date.now()}_${nextNum}`;
    const defaultCat = hitInfo.garmentId ? "garment" : hitInfo.partCategory || "appearance";

    const pin = {
      id,
      num: nextNum,
      category: defaultCat,
      text: "",
      meshName: hitInfo.meshName,
      matName: hitInfo.matName,
      garmentId: hitInfo.garmentId || null,
      garmentRu: hitInfo.labelRu,
      boneName: hitInfo.boneName,
      localPos: hitInfo.localPos,
      worldPos: hitInfo.worldPos,
      camera: vp
        ? {
            pos: vp.camera.position.toArray().map((n) => Number(n.toFixed(3))),
            target: vp.controls.target.toArray().map((n) => Number(n.toFixed(3))),
            fov: Number(vp.camera.fov.toFixed(1)),
          }
        : null,
      outfit: vp?.getWardrobeState?.() || null,
      pose: vp?.getDiagnostics?.()?.currentClip || "idle",
      contactPose: vp?.getDiagnostics?.()?.activeContactPose || null,
      createdAt: new Date().toISOString(),
    };

    this.pins.push(pin);
    this._attachPinVisuals(pin);
    this._openEditorForPin(pin, clientX, clientY);
    this._renderPinList();
    if (this.onCountChanged) this.onCountChanged(this.pins.length + this.strokes.length, this.mode !== "off");
  }

  _pinTargetLabel(pin) {
    const garmentLabels = {
      panties: "3D-трусики",
      bra: "3D-бюстгальтер",
      jacket: "Косуха",
      sleeves: "Рукава",
      skirt: "Юбка",
      dress: "Платье",
      choker: "Чокер",
      stockings: "Чулки",
      garters: "Гартер",
      boots: "Берцы",
      heels: "Туфли",
    };
    const boneLabels = {
      head: "голова",
      neck: "шея",
      chest: "грудь",
      upperChest: "верх груди",
      spine: "корпус",
      hips: "таз",
      leftShoulder: "левое плечо",
      rightShoulder: "правое плечо",
      leftUpperArm: "левая плечевая часть руки",
      rightUpperArm: "правая плечевая часть руки",
      leftLowerArm: "левое предплечье",
      rightLowerArm: "правое предплечье",
      leftHand: "левая кисть",
      rightHand: "правая кисть",
      leftUpperLeg: "левое бедро",
      rightUpperLeg: "правое бедро",
      leftLowerLeg: "левая голень",
      rightLowerLeg: "правая голень",
      leftFoot: "левая стопа",
      rightFoot: "правая стопа",
    };
    if (pin?.garmentId && garmentLabels[pin.garmentId]) return garmentLabels[pin.garmentId];
    const isBody = /Body|Skin/i.test(`${pin?.meshName || ""} ${pin?.matName || ""}`);
    const part = boneLabels[pin?.boneName] || pin?.boneName || "3D-точка";
    return isBody ? `Тело Аи · ${part}` : (pin?.garmentRu || "3D-метка");
  }

  _attachPinVisuals(pin) {
    const vp = this.getVp();
    const catDef = REVIEW_CATEGORIES.find((c) => c.id === pin.category) || REVIEW_CATEGORIES[0];

    // 1. 3D glowing sphere marker attached to the exact bone (or scene root)
    if (vp?.scene && !this._pinMeshes.has(pin.id)) {
      const geo = new THREE.SphereGeometry(0.011, 14, 14);
      const mat = new THREE.MeshBasicMaterial({
        color: catDef.hex,
        depthTest: false,
        transparent: true,
        opacity: 0.92,
      });
      const sphere = new THREE.Mesh(geo, mat);
      sphere.renderOrder = 1200;
      const boneNode = pin.boneName && vp.vrm?.humanoid ? vp.vrm.humanoid.getRawBoneNode(pin.boneName) : null;
      if (boneNode && Array.isArray(pin.localPos)) {
        sphere.position.fromArray(pin.localPos);
        boneNode.add(sphere);
      } else {
        sphere.position.fromArray(pin.worldPos || [0, 1, 0]);
        vp.scene.add(sphere);
      }
      this._pinMeshes.set(pin.id, sphere);
    }

    // 2. HTML projected numbered badge
    let el = this._pinDomEls.get(pin.id);
    if (!el) {
      el = document.createElement("button");
      el.className = "review-pin-badge";
      el.addEventListener("click", (ev) => {
        ev.stopPropagation();
        const r = el.getBoundingClientRect();
        this.focusPin(pin.id);
        this._openEditorForPin(pin, r.right + 8, r.top);
      });
      this.pinsLayer.appendChild(el);
      this._pinDomEls.set(pin.id, el);
    }
    el.style.setProperty("--pin-color", catDef.color);
    el.title = `#${pin.num} [${this._pinTargetLabel(pin)}]: ${pin.text || "(нажмите, чтобы подписать)"}`;
    el.innerHTML = `<span class="rpb-num">#${pin.num}</span>${
      pin.text ? `<span class="rpb-snippet">${this._escapeHtml(pin.text.slice(0, 26))}${pin.text.length > 26 ? "…" : ""}</span>` : ""
    }`;
  }

  _openEditorForPin(pin, clientX, clientY) {
    this._editingPinId = pin.id;
    this.editorCard.hidden = false;
    this.editorCard.querySelector("#rpe-title").textContent = `Метка #${pin.num}`;
    this.editorCard.querySelector("#rpe-target").textContent = this._pinTargetLabel(pin);

    for (const b of this.editorCard.querySelectorAll("[data-rcat]")) {
      b.classList.toggle("active", b.dataset.rcat === pin.category);
    }
    const inp = this.editorCard.querySelector("#rpe-input");
    inp.value = pin.text || "";

    const wrapRect = this.viewportWrap.getBoundingClientRect();
    const left = Math.min(Math.max(12, clientX - wrapRect.left + 14), Math.max(12, wrapRect.width - 310));
    const top = Math.min(Math.max(58, clientY - wrapRect.top - 20), Math.max(58, wrapRect.height - 210));
    this.editorCard.style.left = `${left}px`;
    this.editorCard.style.top = `${top}px`;
    setTimeout(() => inp.focus(), 20);
  }

  _commitEditorSave() {
    const pin = this.pins.find((p) => p.id === this._editingPinId);
    if (!pin) {
      this._closeEditor();
      return;
    }
    const activeCatBtn = this.editorCard.querySelector("[data-rcat].active");
    if (activeCatBtn) pin.category = activeCatBtn.dataset.rcat;
    pin.text = this.editorCard.querySelector("#rpe-input").value.trim() || `Проверить: ${pin.garmentRu}`;

    // Update visuals + persist immediately with composite screenshot!
    const catDef = REVIEW_CATEGORIES.find((c) => c.id === pin.category) || REVIEW_CATEGORIES[0];
    const mesh = this._pinMeshes.get(pin.id);
    if (mesh?.material) mesh.material.color.setHex(catDef.hex);
    this._attachPinVisuals(pin);
    this._closeEditor();
    this._renderPinList();
    this._persistToServer(true);
    if (this.onToast) {
      this.onToast(`📌 Метка #${pin.num} сохранена`, `${this._pinTargetLabel(pin)}: «${pin.text}»`);
    }
  }

  _closeEditor() {
    this._editingPinId = null;
    this.editorCard.hidden = true;
  }

  deletePin(pinId) {
    const idx = this.pins.findIndex((p) => p.id === pinId);
    if (idx >= 0) this.pins.splice(idx, 1);
    const m = this._pinMeshes.get(pinId);
    if (m) {
      m.parent?.remove(m);
      m.geometry?.dispose();
      m.material?.dispose();
      this._pinMeshes.delete(pinId);
    }
    const el = this._pinDomEls.get(pinId);
    if (el) {
      el.remove();
      this._pinDomEls.delete(pinId);
    }
    if (this._editingPinId === pinId) this._closeEditor();
    this._renderPinList();
    this._persistToServer(true);
    if (this.onCountChanged) this.onCountChanged(this.pins.length + this.strokes.length, this.mode !== "off");
  }

  clearAll() {
    for (const p of [...this.pins]) {
      const m = this._pinMeshes.get(p.id);
      if (m) {
        m.parent?.remove(m);
        m.geometry?.dispose();
        m.material?.dispose();
      }
      this._pinDomEls.get(p.id)?.remove();
    }
    this.pins = [];
    this._pinMeshes.clear();
    this._pinDomEls.clear();
    this.strokes = [];
    this._redrawStrokes();
    this._closeEditor();
    this._renderPinList();
    fetch("/api/annotations", { method: "DELETE" }).catch(() => {});
    if (this.onCountChanged) this.onCountChanged(0, this.mode !== "off");
    if (this.onToast) this.onToast("📌 Пометки очищены", "Все 3D-метки и рисунки маркера удалены.");
  }

  async focusPin(pinId) {
    const pin = this.pins.find((p) => p.id === pinId);
    const vp = this.getVp();
    if (!pin || !vp) return;
    // Restore the exact review context the pin was captured in (locomotion → contact pose → outfit),
    // otherwise clicking a pin shows a neutral pose that doesn't match the marked defect.
    const ctx = LEGACY_PIN_CONTEXT[pin.num] || {};
    const locomotion = pin.pose || ctx.pose || "idle";
    const contactPose = pin.contactPose || ctx.contactPose || null;
    const restorePin = ctx.outfitPreset && pin.outfit?.presetId === "bra_panties"
      ? { ...pin, restoreOutfitPreset: ctx.outfitPreset }
      : pin;
    try {
      await vp.setLocomotion?.(locomotion);
    } catch (e) {
      console.warn("Pin locomotion restore failed:", e);
    }
    try {
      if (typeof this.options?.onRestorePinContext === "function") {
        await this.options.onRestorePinContext(restorePin);
      }
    } catch (e) {
      console.warn("Pin outfit restore failed:", e);
    }
    // Wardrobe application can rebind garments and run cloth repair; apply the contact pose
    // last so those asynchronous outfit operations cannot leave the pin in a neutral pose.
    try {
      vp.setContactPose?.(contactPose);
    } catch (e) {
      console.warn("Pin contact pose restore failed:", e);
    }
    if (pin.camera?.pos && pin.camera?.target) {
      vp.flyCameraTo(pin.camera.pos, pin.camera.target, pin.camera.fov || 30);
    }
  }

  _renderPinList() {
    if (this.pins.length === 0) {
      this.listCard.hidden = true;
      return;
    }
    this.listCard.hidden = false;
    this.listCard.innerHTML = `
      <div class="rpl-head">
        <span>📌 Пометки (${this.pins.length})</span>
        <button class="review-mini-btn" id="rpl-toggle-vis">${this.pinsVisible ? "Скрыть" : "Показать"}</button>
      </div>
      <div class="rpl-items">
        ${this.pins
          .map((p) => {
            const cat = REVIEW_CATEGORIES.find((c) => c.id === p.category) || REVIEW_CATEGORIES[0];
            return `
              <div class="rpl-item" data-pinid="${p.id}">
                <span class="rpl-dot" style="background:${cat.color}">#${p.num}</span>
                <div class="rpl-body">
                  <div class="rpl-part">${this._escapeHtml(this._pinTargetLabel(p))}</div>
                  ${p.fixStatus ? `<div class="rpl-status ${p.fixStatus === "fixed_offline" ? "fixed" : p.fixStatus === "open" ? "open" : "partial"}">${p.fixStatus === "fixed_offline" ? "✅ Исправлено · офлайн" : p.fixStatus === "open" ? "🔴 Не исправлено" : "🟡 Частично · проверьте"}</div>` : ""}
                  <div class="rpl-note">${this._escapeHtml(p.text || "(без подписи)")}</div>
                </div>
                <button class="rpl-del" data-delpin="${p.id}" title="Удалить метку">✕</button>
              </div>
            `;
          })
          .join("")}
      </div>
    `;

    this.listCard.querySelector("#rpl-toggle-vis")?.addEventListener("click", () => {
      this.pinsVisible = !this.pinsVisible;
      this.pinsLayer.style.display = this.pinsVisible ? "" : "none";
      for (const m of this._pinMeshes.values()) m.visible = this.pinsVisible;
      this._renderPinList();
    });

    for (const row of this.listCard.querySelectorAll(".rpl-item")) {
      row.addEventListener("click", async (ev) => {
        const delBtn = ev.target.closest("[data-delpin]");
        if (delBtn) {
          ev.stopPropagation();
          this.deletePin(delBtn.dataset.delpin);
          return;
        }
        try {
          await this.focusPin(row.dataset.pinid);
        } catch (err) {
          console.warn("Pin context restore failed:", err);
        }
      });
    }
  }

  _startProjectionLoop() {
    if (typeof requestAnimationFrame === "undefined") return;
    const tmpWorld = new THREE.Vector3();
    const step = () => {
      this._raf = requestAnimationFrame(step);
      const vp = this.getVp();
      if (!vp?.camera || !this.pinsVisible || this.pins.length === 0) return;

      // Lazily attach 3D spheres if VRM finished loading after pins were restored from server!
      for (const pin of this.pins) {
        if (!this._pinMeshes.has(pin.id) && vp.vrm) {
          this._attachPinVisuals(pin);
        }
        const sphere = this._pinMeshes.get(pin.id);
        const badge = this._pinDomEls.get(pin.id);
        if (!sphere || !badge) continue;

        sphere.getWorldPosition(tmpWorld);
        pin.worldPos = tmpWorld.toArray().map((n) => Number(n.toFixed(4)));
        const proj = tmpWorld.clone().project(vp.camera);
        if (proj.z > 1.0) {
          badge.style.display = "none";
          continue;
        }
        const w = this.viewportWrap.clientWidth || 800;
        const h = this.viewportWrap.clientHeight || 600;
        const sx = (proj.x * 0.5 + 0.5) * w;
        const sy = (-proj.y * 0.5 + 0.5) * h;
        badge.style.display = "";
        badge.style.transform = `translate(${sx.toFixed(1)}px, ${sy.toFixed(1)}px)`;
      }
    };
    this._raf = requestAnimationFrame(step);
  }

  _captureCompositeScreenshot() {
    try {
      const vp = this.getVp();
      const glCanvas = vp?.renderer?.domElement;
      if (!glCanvas) return null;
      const out = document.createElement("canvas");
      out.width = glCanvas.width;
      out.height = glCanvas.height;
      const ctx = out.getContext("2d");
      ctx.fillStyle = "#14101d";
      ctx.fillRect(0, 0, out.width, out.height);
      ctx.drawImage(glCanvas, 0, 0, out.width, out.height);
      ctx.drawImage(this.drawCanvas, 0, 0, out.width, out.height);

      // Burn numbered pin callouts directly into `latest_screenshot.png` so visual inspection sees every `#N`!
      if (vp?.camera) {
        const tmp = new THREE.Vector3();
        for (const p of this.pins) {
          const m = this._pinMeshes.get(p.id);
          if (!m) continue;
          m.getWorldPosition(tmp);
          const pr = tmp.clone().project(vp.camera);
          if (pr.z > 1) continue;
          const x = (pr.x * 0.5 + 0.5) * out.width;
          const y = (-pr.y * 0.5 + 0.5) * out.height;
          ctx.fillStyle = "#ff3870";
          ctx.beginPath();
          ctx.arc(x, y, 14, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = "#ffffff";
          ctx.lineWidth = 2.5;
          ctx.stroke();
          ctx.fillStyle = "#ffffff";
          ctx.font = "bold 13px sans-serif";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(`#${p.num}`, x, y);
          if (p.text) {
            ctx.fillStyle = "rgba(15, 10, 24, 0.86)";
            ctx.fillRect(x + 18, y - 13, Math.min(340, p.text.length * 8 + 20), 26);
            ctx.fillStyle = "#ffe4ef";
            ctx.textAlign = "left";
            ctx.fillText(p.text.slice(0, 42), x + 25, y);
          }
        }
      }
      return out.toDataURL("image/png");
    } catch {
      return null;
    }
  }

  async _persistToServer(withScreenshot = false) {
    try {
      const vp = this.getVp();
      const payload = {
        pins: this.pins,
        strokes: this.strokes,
        activeState: vp?.getDiagnostics?.() || null,
        screenshotDataUrl: withScreenshot ? this._captureCompositeScreenshot() : undefined,
      };
      await fetch("/api/annotations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
    } catch {
      // Offline / static preview safe ignore
    }
  }

  async _loadSavedFromServer() {
    try {
      const r = await fetch("/api/annotations");
      if (!r.ok) return;
      const data = await r.json();
      if (Array.isArray(data.strokes)) {
        this.strokes = data.strokes;
        this._redrawStrokes();
      }
      if (Array.isArray(data.pins)) {
        this.pins = data.pins;
        for (const p of this.pins) this._attachPinVisuals(p);
        this._renderPinList();
      }
      if (this.onCountChanged) {
        this.onCountChanged(this.pins.length + this.strokes.length, this.mode !== "off");
      }
    } catch {
      // Ignore on offline test
    }
  }

  buildMarkdownReport() {
    const lines = [`### 📌 Пометки ревью 3D-модели Аи (${this.pins.length} точек, ${this.strokes.length} штрихов)`];
    for (const p of this.pins) {
      const cat = REVIEW_CATEGORIES.find((c) => c.id === p.category)?.labelRu || p.category;
      const xyz = (p.worldPos || []).map((v) => Number(v).toFixed(3)).join(", ");
      lines.push(
        `- **#${p.num}** [${cat}] **${this._pinTargetLabel(p)}** (\`mesh=${p.meshName}\`, \`mat=${p.matName}\`, \`bone=${p.boneName}\`, \`xyz=[${xyz}]\`): ${p.text || "(без описания)"}`
      );
    }
    if (this.strokes.length > 0) {
      lines.push(`- ✏️ Нарисовано штрихов маркером поверх вьюпорта: **${this.strokes.length}** (сохранено в \`preview/annotations/latest_screenshot.png\`).`);
    }
    return lines.join("\n");
  }

  async copyMarkdownReport() {
    await this._persistToServer(true);
    const md = this.buildMarkdownReport();
    try {
      await navigator.clipboard.writeText(md);
      if (this.onToast) {
        this.onToast("📋 Пометки скопированы!", "Отчёт скопирован в буфер обмена и сохранён в preview/annotations/!");
      }
    } catch {
      if (this.onToast) {
        this.onToast("💾 Сохранено в проект", "Пометки записаны в preview/annotations/review_notes.json!");
      }
    }
    return md;
  }

  _escapeHtml(s) {
    return String(s || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }
}
