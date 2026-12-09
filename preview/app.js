import {
  createAudioLipSyncDetector,
  createCharacterRuntime,
  createClothPhysicsController,
  createInteractionController,
  createJcmSolver,
  createLookAtController,
  createWardrobeController,
} from "../runtime-core/src/index.js";
import * as THREE from "./vendor/three.module.min.js";
import { buildCharacter3DSceneGraph } from "./character3d/character-viewport.js";
import { VrmCharacterViewport } from "./character3d/vrm-character-viewport.js?v=13.7";
import { ReviewAnnotator } from "./character3d/review-annotator.js?v=13.7";

/**
 * Logical framing boxes on the 1500x2500 HiDPI rig canvas (cx = 750.0).
 * Dynamically fitted to any viewport width/height so Full Body (including raised waving hands!),
 * Portrait, and Face Close-Up always frame Ai cleanly without clipping crown, hands, or boots.
 */
const CAMERA_BOXES = {
  full: { cx: 750, cy: 1185, boxW: 1180, boxH: 2450 },
  portrait: { cx: 750, cy: 565, boxW: 780, boxH: 1010 },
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

  const ASSET_VER = "v=10.0";
  let activeEngineMode = "character"; // "character" | "skeleton" | "anatomy" | "psd2d"
  let activeAngle3D = "front"; // "front" | "three_quarter" | "left" | "right" | "back" | "top" | "bottom"
  let turntableActive = false;
  let turntableYawDeg = 0; // 0 = front, 45 = 3/4, 90 = right, 180 = back, 270 = left
  let activeLocomotion = "idle";
  let locoTimer = 0;
  let activeHandGesture = "natural";
  let possessionActive = false;
  let caressActive = false;
  let holdPoseActive = true;
  let skelGraph = null;
  let vrmViewport = null;
  let vrmLoading = true;
  let reviewAnnotator = null;
  let psd2dSpritesReady = false;
  let psd2dLoadingPromise = null;
  const isVrm3DActive = () => activeEngineMode !== "psd2d";

  const viewportStageEl = document.querySelector(".viewport-wrap");
  if (viewportStageEl) {
    try {
      reviewAnnotator = new ReviewAnnotator(viewportStageEl, {
        onToast: (title, text) => {
          if (typeof showReactionToast === "function") showReactionToast(title, text);
        },
        onCountChange: (count, active) => {
          const c1 = document.getElementById("review-count-hud");
          const c2 = document.getElementById("review-count-left");
          if (c1) c1.textContent = String(count);
          if (c2) c2.textContent = String(count);
          document.getElementById("btn-hud-review")?.classList.toggle("active", Boolean(active));
          document.getElementById("btn-quick-review")?.classList.toggle("active", Boolean(active));
          document.getElementById("btn-review-mode-left")?.classList.toggle("active", Boolean(active));
        },
        onRestorePinContext: async (pin) => {
          const savedOutfit = pin?.outfit;
          const presetId = pin?.restoreOutfitPreset || savedOutfit?.presetId;
          if (!presetId || !vrmViewport) return;
          try {
            // Review pins capture the real 3D outfit. Restoring the separate 2D wardrobe
            // store here left the VRM in its previous look, invalidating garment review.
            await vrmViewport.applyWardrobePreset(presetId);
            if (!pin.restoreOutfitPreset) {
              for (const [slot, visible] of Object.entries(savedOutfit.slots || {})) {
                const current = vrmViewport.getWardrobeState()?.slots?.[slot];
                if (typeof current === "boolean" && current !== Boolean(visible)) {
                  await vrmViewport.setGarmentSlotVisible(slot, Boolean(visible));
                }
              }
            }
            clothPhysics?.repairAll?.();
            syncVrmWardrobeChips?.();
          } catch (errPreset) {
            console.warn("Pin 3D outfit restore failed:", errPreset);
          }
        },
      });
    } catch (errAnnot) {
      console.warn("ReviewAnnotator init skipped:", errAnnot);
      reviewAnnotator = null;
    }
  }

  // Boot the True WebGL 3D VRM Engine EXCLUSIVELY in 3D modes (NEVER fall back to 2D sprites!)
  async function boot3DVrmEngine() {
    if (!char3dHost) return;
    char3dHost.hidden = false;
    canvas.hidden = true;
    vrmLoading = true;

    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const vp = new VrmCharacterViewport(char3dHost, {
          vrmUrl: "./assets/vrm/Ai_Canonical_3D.vrm",
          onProgress: (ratio, loaded, total) => {
            const pct = total > 0 ? Math.min(100, Math.round(ratio * 100)) : 0;
            const mb = (loaded / 1e6).toFixed(1);
            if (activeEngineMode !== "psd2d") {
              hudStatus.textContent =
                pct > 0
                  ? `Загрузка 3D-модели Аи v13.7: ${pct}% (${mb} МБ)…`
                  : `Загрузка 3D-модели Аи v13.7 (${mb} МБ)…`;
            }
          },
          onReady: (diag) => {
            window.__aiBoot = { ok: true, stage: "ready", at: Date.now() };
            vrmLoading = false;
            hudStatus.textContent = `v13.7 · 🌐 3D Модель Аи (${diag.humanoidBones} кости · ${diag.springJoints} физ-костей · 📌 Пометки)`;
          },
          onWardrobeChanged: () => {
            if (typeof syncVrmWardrobeChips === "function") syncVrmWardrobeChips();
          },
          onPoseChanged: (info) => {
            const pill = document.getElementById("possession-status-pill");
            if (pill) {
              pill.textContent = info.labelRu || "Живое касание";
              pill.classList.toggle("high", Boolean(info.contactPose || info.handleId));
            }
            for (const b of document.querySelectorAll("#contact-pose-chips button[data-cpose]")) {
              b.classList.toggle("active", (b.dataset.cpose || null) === (info.contactPose || null));
            }
          },
          onHitZone: (hit) => {
            const zoneRuMap = {
              head_hair: "Волосы и макушка Аи 💕",
              face_cheek: "Щёчка Аи 💕",
              neck_choker: "Кожаный чокер с кольцом",
              shoulders: "Открытые плечи Аи",
              chest_bust: "Бордовый кроп-топ Аи 😳",
              waist_belly: "Открытый животик Аи (щекотно!)",
              skirt_front: "Мини-юбка с цепочкой ♡",
              skirt_back: "Мини-юбка сзади",
              left_sleeve: "Предплечье Аи (слева)",
              right_sleeve: "Предплечье Аи (справа)",
              left_hand: "Ладонь Аи 🤝",
              right_hand: "Ладонь Аи 🤝",
              legs_stockings_l: "Капроновые чулки Аи",
              legs_stockings_r: "Правый гартер и чулок Аи",
              boots_l: "Лакированные берцы Аи",
              boots_r: "Лакированные берцы Аи",
              garment_toggle: "Гардероб Аи (Alt+Клик)",
              camera_closeup: "Камера вплотную 😳",
            };
            if (typeof showReactionToast === "function") {
              showReactionToast(hit.zoneLabelRu || zoneRuMap[hit.zone] || "Аи", hit.line);
            }
            if (typeof playVoiceCue === "function") {
              playVoiceCue(
                hit.zone === "head_hair" || hit.zone === "waist_belly"
                  ? "laugh"
                  : hit.zone === "left_hand" || hit.zone === "right_hand"
                    ? "greeting"
                    : "gasp"
              );
            }
          },
        });

        await vp.init();
        vrmViewport = vp;
        vrmLoading = false;
        reviewAnnotator?.attachViewport(vp);
        if (analyser && audioCtx) {
          vp.attachAudioAnalyser(analyser, audioCtx.sampleRate);
        }
        if (typeof syncVrmWardrobeChips === "function") syncVrmWardrobeChips();
        if (activeEngineMode !== "psd2d") {
          char3dHost.hidden = false;
          canvas.hidden = true;
          vp.setXrayEnabled(activeEngineMode === "skeleton");
          if (activeEngineMode === "anatomy") vp.toggleAnatomyMode(true);
        }
        return;
      } catch (err3d) {
        const msg = err3d?.message || String(err3d);
        window.__aiBoot = { ok: false, stage: "boot-error" };
        fetch("/api/client-log", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ attempt, error: msg, stack: err3d?.stack || "" }),
        }).catch(() => {});
        if (attempt < 3) {
          hudStatus.textContent = `Повтор загрузки 3D-модели Аи (${attempt + 1}/3)…`;
          await new Promise((r) => setTimeout(r, 900 * attempt));
        } else {
          vrmLoading = false;
          // Stay in 3D host — NEVER silently switch to 2D sprites!
          char3dHost.hidden = false;
          canvas.hidden = true;
          hudStatus.textContent = `Ошибка 3D WebGL: ${msg} (нажмите сюда для повтора)`;
          hudStatus.style.cursor = "pointer";
          hudStatus.onclick = () => {
            hudStatus.onclick = null;
            boot3DVrmEngine();
          };
        }
      }
    }
  }
  // Hoisted audio state: boot3DVrmEngine() references these via closure and may
  // resume before this point in file order (ReferenceError: TDZ crash, fixed v12.6).
  let audioCtx = null;
  let analyser = null;
  let pcmBuffer = null;
  let micStream = null;
  let activeAudioElement = null;
  let demoSynthTimer = null;
  boot3DVrmEngine();

  let rigBundle;
  let modelBundle;
  let wardrobeManifest;
  let loadedLayers;
  const wardrobeAssets = {
    bust: null,
    seamlessBody: {},
    turnaroundViews: {},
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

    // Lightweight metadata stubs ONLY at startup (ZERO 2D sprite PNG downloads during 3D mode!)
    loadedLayers = rigBundle.layers.map((layer) => ({
      ...layer,
      img: null,
      visible: layer.group !== "00_Guides" && !(IS_WIDGET && layer.id === "Effect_RedGlow"),
    }));
  } catch (err) {
    hudStatus.textContent = `Ошибка манифеста (${err.message})`;
    return;
  }

  async function ensurePsd2dSpritesLoaded() {
    if (psd2dSpritesReady) return;
    if (psd2dLoadingPromise) return psd2dLoadingPromise;
    hudStatus.textContent = "Загрузка 92 слоёв 2D PSD-инспектора…";
    psd2dLoadingPromise = (async () => {
      await Promise.all(
        loadedLayers.map(async (l) => {
          if (!l.img) l.img = await loadImage(`./assets/${l.file}?${ASSET_VER}`);
        })
      );
      const wardrobePromises = [];
      if (wardrobeManifest.softBodyBust) {
        wardrobePromises.push(
          loadImage(`./assets/${wardrobeManifest.softBodyBust.file}?${ASSET_VER}`).then((img) => {
            wardrobeAssets.bust = { ...wardrobeManifest.softBodyBust, img };
          })
        );
      }
      if (wardrobeManifest.seamlessBody) {
        for (const [meshKey, meta] of Object.entries(wardrobeManifest.seamlessBody)) {
          wardrobePromises.push(
            loadImage(`./assets/${meta.file}?${ASSET_VER}`).then((img) => {
              wardrobeAssets.seamlessBody[meshKey] = { ...meta, img };
            })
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
              })
            );
          }
        }
      }
      await Promise.all(wardrobePromises);
      psd2dSpritesReady = true;
      hudStatus.textContent = "v13.7 · 📑 2D Инспектор 92 слоёв PSD";
    })();
    return psd2dLoadingPromise;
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
  const jcmSolver = createJcmSolver(modelBundle.anatomySpec || {});
  let latestJcmTelemetry = { armL: null, armR: null, torsoLegL: null, torsoLegR: null };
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
    if (skelGraph) {
      skelGraph.motion.setPose(poseId);
    }
    if (vrmViewport) {
      vrmViewport.setPose(poseId);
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
    reactionZoneEl.textContent = zoneLabel || "Аи";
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
    if (vrmViewport && analyser) {
      vrmViewport.attachAudioAnalyser(analyser, audioCtx.sampleRate);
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
        { at: 0.62, dur: 0.22, pitch: 370, pitchEnd: 415, f1: 820, f2: 2050 }, // Я Аи!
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
  // 4K Anime 360° Turnaround + Live 59-Bone X-Ray Skeleton Engine
  // (NEVER renders low-poly 3D cylinders — 100% authentic 4K Anime Ai!)
  // =========================================================================
  try {
    skelGraph = buildCharacter3DSceneGraph();
    skelGraph.motion.setPose(activePoseId);
  } catch (errSkel) {
    console.warn("59-bone skeleton init warning:", errSkel);
  }

  const ANGLE_TO_YAW_DEG = {
    front: 0,
    three_quarter: 40,
    right: 90,
    back: 180,
    left: 270,
    top: 0,
    bottom: 0,
  };

  function yawToAngleKey(yawRaw) {
    const y = ((yawRaw % 360) + 360) % 360;
    if (y < 24 || y >= 336) return "front";
    if (y < 68) return "three_quarter";
    if (y < 135) return "right";
    if (y < 225) return "back";
    if (y < 292) return "left";
    return "three_quarter";
  }

  let savedOutfitBeforeAnatomy = null;

  function applyEngineMode(mode) {
    const prevMode = activeEngineMode;
    activeEngineMode = mode;
    for (const b of document.querySelectorAll("#engine-mode-chips button[data-emode]")) {
      b.classList.toggle("active", b.dataset.emode === mode);
    }
    const quickSkelBtn = document.getElementById("btn-quick-skeleton");
    if (quickSkelBtn) {
      quickSkelBtn.classList.toggle("active", mode === "skeleton");
    }

    // ALWAYS use 3D WebGL stage for `character`, `skeleton`, and `anatomy` — ONLY `psd2d` shows the 2D PSD canvas!
    const use3D = mode !== "psd2d" && Boolean(char3dHost);
    if (char3dHost) char3dHost.hidden = !use3D;
    canvas.hidden = use3D;
    if (use3D && vrmViewport) {
      vrmViewport.resize();
      vrmViewport.setXrayEnabled(mode === "skeleton");
      if (mode === "anatomy" && prevMode !== "anatomy") {
        vrmViewport.toggleAnatomyMode(true);
      } else if (prevMode === "anatomy" && mode !== "anatomy") {
        vrmViewport.toggleAnatomyMode(false);
      }
    }

    if (mode === "psd2d") {
      ensurePsd2dSpritesLoaded();
      turntableActive = false;
      activeAngle3D = "front";
      turntableYawDeg = 0;
      sync3DCameraUI("front");
    }

    const modeLabels = {
      character: "🌐 Живая 3D VRM Аи · Готик-Рок Канон · Прямое касание · 📌 Пометки",
      skeleton: "🦴 3D Рентген 202-костного анатомического скелета Аи",
      anatomy: "🏛️ 3D Анатомия Аи + PolyOne Female Base Mesh · Камера 360°",
      psd2d: "📑 2D Инспектор 92 слоёв PSD · Физика надрывов ткани",
    };
    if (!vrmLoading || mode === "psd2d") {
      hudStatus.textContent = `v13.7 · ${modeLabels[mode] || modeLabels.character}`;
    }
    if (typeof syncVrmWardrobeChips === "function") syncVrmWardrobeChips();
  }

  function sync3DCameraUI(presetKey) {
    for (const b of document.querySelectorAll("#camera-3d-chips button[data-cam3d]")) {
      if (b.dataset.cam3d === "turntable") {
        b.classList.toggle("active", turntableActive);
      } else if (presetKey) {
        b.classList.toggle("active", b.dataset.cam3d === presetKey);
      }
    }
    for (const b of document.querySelectorAll("#floating-angle-bar button[data-qcam]")) {
      if (b.dataset.qcam === "turntable") {
        b.classList.toggle("active", turntableActive);
      } else if (b.dataset.qcam === "skeleton_toggle") {
        b.classList.toggle("active", activeEngineMode === "skeleton");
      } else if (presetKey) {
        b.classList.toggle("active", b.dataset.qcam === presetKey);
      }
    }
  }

  function select3DCamera(camKey) {
    if (camKey === "skeleton_toggle") {
      applyEngineMode(activeEngineMode === "skeleton" ? "character" : "skeleton");
      sync3DCameraUI(activeAngle3D);
      return;
    }
    if (camKey === "turntable") {
      if (activeEngineMode === "psd2d") {
        applyEngineMode("character");
      }
      if (vrmViewport) {
        turntableActive = vrmViewport.setCameraPreset("turntable");
      } else {
        turntableActive = !turntableActive;
      }
      sync3DCameraUI(activeAngle3D);
      return;
    }
    if (vrmViewport && activeEngineMode !== "psd2d") {
      turntableActive = false;
      vrmViewport.setCameraPreset(camKey);
      activeAngle3D = camKey;
      sync3DCameraUI(camKey);
      return;
    }
    if (camKey === "bust") {
      activeCamKey = "portrait";
      userZoom = 1.0;
      syncCameraChipUI("portrait");
      sync3DCameraUI(camKey);
      return;
    }
    if (camKey === "face") {
      activeCamKey = "face";
      userZoom = 1.0;
      syncCameraChipUI("face");
      sync3DCameraUI(camKey);
      return;
    }
    turntableActive = false;
    if (activeEngineMode === "psd2d" && camKey !== "front") {
      applyEngineMode("character");
      vrmViewport?.setCameraPreset(camKey);
    }
    activeAngle3D = camKey;
    turntableYawDeg = ANGLE_TO_YAW_DEG[camKey] ?? 0;
    activeCamKey = "full";
    userZoom = 1.0;
    syncCameraChipUI("full");
    sync3DCameraUI(camKey);
  }

  function startLocomotion(loco) {
    activeLocomotion = loco;
    locoTimer = 0;
    for (const b of document.querySelectorAll("#locomotion-chips button[data-loco]")) {
      b.classList.toggle("active", b.dataset.loco === loco);
    }
    if (vrmViewport) {
      vrmViewport.setLocomotion(loco);
    }
    if (skelGraph) {
      skelGraph.motion.playAction3D(loco);
    }
    if (loco === "greeting") {
      runtime.playMotion("greeting", { restart: true });
      playVoiceCue("greeting");
      setTimeout(() => {
        if (activeLocomotion === "greeting") {
          activeLocomotion = "idle";
          for (const b of document.querySelectorAll("#locomotion-chips button[data-loco]")) {
            b.classList.toggle("active", b.dataset.loco === "idle");
          }
        }
      }, 3200);
    } else if (loco === "jump") {
      runtime.setExpression("happy", { fadeMs: 140 });
      vrmViewport?.setEmotion("happy");
      impulseBust(0, -16);
      playVoiceCue("laugh");
      setTimeout(() => {
        if (activeLocomotion === "jump") {
          activeLocomotion = "idle";
          vrmViewport?.setEmotion("smile");
          for (const b of document.querySelectorAll("#locomotion-chips button[data-loco]")) {
            b.classList.toggle("active", b.dataset.loco === "idle");
          }
        }
      }, 3800);
    } else if (loco === "spin_dance") {
      if (activeEngineMode === "psd2d") applyEngineMode("character");
      playVoiceCue("laugh");
      if (!vrmViewport) {
        setTimeout(() => {
          if (activeLocomotion === "spin_dance") {
            activeAngle3D = "front";
            turntableYawDeg = 0;
            sync3DCameraUI("front");
            startLocomotion("idle");
          }
        }, 3200);
      }
    }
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
    if (!btn) return;
    startLocomotion(btn.dataset.loco);
  });

  document.getElementById("hand-gesture-chips")?.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-hgest]");
    if (!btn) return;
    activeHandGesture = btn.dataset.hgest;
    for (const b of e.currentTarget.querySelectorAll("button")) {
      b.classList.toggle("active", b === btn);
    }
    vrmViewport?.setHandGesture(activeHandGesture);
    if (skelGraph) {
      skelGraph.motion.setHandGesture(activeHandGesture);
    }
  });

  // =========================================================================
  // v10.0: Full 3D Body Possession, Caress, 3D Wardrobe, Sculpt & 41-Morphs
  // =========================================================================
  function syncVrmWardrobeChips() {
    if (!vrmViewport) return;
    const st = vrmViewport.getWardrobeState();
    for (const b of document.querySelectorAll("#vrm-outfit-chips button[data-vrmoutfit]")) {
      b.classList.toggle("active", b.dataset.vrmoutfit === st.presetId);
    }
    for (const b of document.querySelectorAll("#vrm-slot-toggles button[data-vslot]")) {
      b.classList.toggle("active", Boolean(st.slots[b.dataset.vslot]));
    }
    for (const b of document.querySelectorAll("#body-skin-chips button[data-bskin]")) {
      b.classList.toggle("active", b.dataset.bskin === st.bodySkin);
    }
  }

  function togglePossessionUI(force) {
    if (activeEngineMode === "psd2d") applyEngineMode("character");
    possessionActive = typeof force === "boolean" ? force : !possessionActive;
    if (possessionActive && caressActive) {
      caressActive = false;
      vrmViewport?.setCaressMode(false);
    }
    vrmViewport?.setPossessionMode(possessionActive);
    const btnL = document.getElementById("btn-possession-toggle");
    const btnQ = document.getElementById("btn-quick-possession");
    const btnC = document.getElementById("btn-caress-toggle");
    const btnQC = document.getElementById("btn-quick-caress");
    const pill = document.getElementById("possession-status-pill");
    if (btnL) {
      btnL.classList.toggle("active", possessionActive);
      btnL.textContent = `🕹️ Обладание 3D: ${possessionActive ? "ВКЛ" : "ВЫКЛ"}`;
    }
    if (btnQ) btnQ.classList.toggle("active", possessionActive);
    if (btnC) {
      btnC.classList.remove("active");
      btnC.textContent = "💕 Гладить Аи: ВЫКЛ";
    }
    if (btnQC) btnQC.classList.remove("active");
    if (pill) {
      pill.textContent = possessionActive ? "16 узлов IK/FK" : "Свободно";
      pill.classList.toggle("high", possessionActive);
    }
    if (possessionActive) {
      showReactionToast(
        "Полное 3D-обладание телом (IK/FK)",
        "Тяните бирюзовые сферы (ладони и стопы IK), розовые (голова, грудь, талия, присед тазом) или фиолетовые (Soft-Body физика)!"
      );
    }
  }

  function toggleCaressUI(force) {
    if (activeEngineMode === "psd2d") applyEngineMode("character");
    caressActive = typeof force === "boolean" ? force : !caressActive;
    if (caressActive && possessionActive) {
      possessionActive = false;
      vrmViewport?.setPossessionMode(false);
    }
    vrmViewport?.setCaressMode(caressActive);
    const btnC = document.getElementById("btn-caress-toggle");
    const btnQC = document.getElementById("btn-quick-caress");
    const btnL = document.getElementById("btn-possession-toggle");
    const btnQ = document.getElementById("btn-quick-possession");
    if (btnC) {
      btnC.classList.toggle("active", caressActive);
      btnC.textContent = `💕 Гладить Аи: ${caressActive ? "ВКЛ" : "ВЫКЛ"}`;
    }
    if (btnQC) btnQC.classList.toggle("active", caressActive);
    if (btnL) {
      btnL.classList.remove("active");
      btnL.textContent = "🕹️ Обладание 3D: ВЫКЛ";
    }
    if (btnQ) btnQ.classList.remove("active");
    if (caressActive) {
      showReactionToast(
        "Режим нежных поглаживаний 💕",
        "Зажмите ЛКМ и водите по голове, щекам или плечам Аи — она прикрывает глаза и тянется навстречу вашей руке!"
      );
    }
  }

  document.getElementById("btn-possession-toggle")?.addEventListener("click", () => togglePossessionUI());
  document.getElementById("btn-quick-possession")?.addEventListener("click", (e) => {
    e.stopPropagation();
    togglePossessionUI();
  });
  document.getElementById("btn-caress-toggle")?.addEventListener("click", () => toggleCaressUI());
  document.getElementById("btn-quick-caress")?.addEventListener("click", (e) => {
    e.stopPropagation();
    toggleCaressUI();
  });

  document.getElementById("btn-hold-pose")?.addEventListener("click", (e) => {
    holdPoseActive = !holdPoseActive;
    vrmViewport?.setPossessionHoldPose(holdPoseActive);
    e.currentTarget.classList.toggle("active", holdPoseActive);
    e.currentTarget.textContent = holdPoseActive ? "📌 Фиксация позы: ВКЛ" : "🌊 Живая пружина";
  });

  document.getElementById("btn-reset-pose")?.addEventListener("click", () => {
    vrmViewport?.resetPossessionPose();
    const pill = document.getElementById("possession-status-pill");
    if (pill) {
      pill.textContent = possessionActive ? "Поза сброшена" : "Свободно";
      pill.classList.remove("high");
    }
    showReactionToast("3D-поза Аи", "Фух, размялась! Все суставы и конечности вернулись в естественную стойку~");
  });

  document.getElementById("btn-hud-review")?.addEventListener("click", () => {
    if (activeEngineMode === "psd2d") applyEngineMode("character");
    reviewAnnotator?.toggleActive();
  });
  document.getElementById("btn-quick-review")?.addEventListener("click", (e) => {
    e.stopPropagation();
    if (activeEngineMode === "psd2d") applyEngineMode("character");
    reviewAnnotator?.toggleActive();
  });
  document.getElementById("btn-review-mode-left")?.addEventListener("click", () => {
    if (activeEngineMode === "psd2d") applyEngineMode("character");
    reviewAnnotator?.toggleActive();
  });
  window.addEventListener("keydown", (ev) => {
    const tag = (ev.target?.tagName || "").toLowerCase();
    if (tag === "input" || tag === "textarea" || ev.ctrlKey || ev.metaKey || ev.altKey) return;
    if (ev.key === "m" || ev.key === "M" || ev.key === "ь" || ev.key === "Ь") {
      if (activeEngineMode === "psd2d") applyEngineMode("character");
      reviewAnnotator?.toggleActive();
    }
  });

  document.getElementById("btn-butterflies-toggle")?.addEventListener("click", (e) => {
    if (!vrmViewport) return;
    const next = vrmViewport.setButterfliesEnabled(!vrmViewport.butterfliesEnabled);
    e.currentTarget.classList.toggle("active", next);
    e.currentTarget.textContent = `🦋 Бабочки Аи: ${next ? "ВКЛ" : "ВЫКЛ"}`;
  });

  document.getElementById("vrm-outfit-chips")?.addEventListener("click", async (e) => {
    const btn = e.target.closest("button[data-vrmoutfit]");
    if (!btn || !vrmViewport) return;
    if (activeEngineMode === "psd2d") applyEngineMode("character");
    await vrmViewport.applyWardrobePreset(btn.dataset.vrmoutfit);
    syncVrmWardrobeChips();
    const labels = {
      gothic_canon: "Мой настоящий образ! Кожаная косуха, бордовый кроп-топ, чокер с кольцом, гартер и высокие берцы~ 🎸",
      street_casual: "Сняла косуху — бордовый кроп-топ с открытыми плечами и мини-юбка с цепочкой-сердечком ♡",
      gothic_jacket: "Расстёгнутая кожаная косуха прямо поверх кружевного белья… смело, да?~",
      gothic_dress: "Вечернее готическое платье 3D с пышными рукавами и берцами!",
      lingerie_garter: "Тонкое кружевное 3D-бельё, капроновые чулки и кожаный гартер на правом бедре~",
      bra_panties: "Только 3D кружевной комплект белья (босиком)… не смотри так пристально! 😳",
    };
    if (labels[btn.dataset.vrmoutfit]) {
      showReactionToast("3D Гардероб Аи", labels[btn.dataset.vrmoutfit]);
      vrmViewport.setEmotion(
        btn.dataset.vrmoutfit === "lingerie_garter" || btn.dataset.vrmoutfit === "bra_panties"
          ? "shy_blush"
          : "proud"
      );
    }
  });

  document.getElementById("vrm-slot-toggles")?.addEventListener("click", async (e) => {
    const btn = e.target.closest("button[data-vslot]");
    if (!btn || !vrmViewport) return;
    const slot = btn.dataset.vslot;
    const cur = Boolean(vrmViewport.getWardrobeState().slots[slot]);
    await vrmViewport.setGarmentSlotVisible(slot, !cur);
    syncVrmWardrobeChips();
  });

  document.getElementById("contact-pose-chips")?.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-cpose]");
    if (!btn || !vrmViewport) return;
    if (activeEngineMode === "psd2d") applyEngineMode("character");
    const cpose = btn.dataset.cpose || null;
    vrmViewport.setContactPose(cpose);
    for (const b of document.querySelectorAll("#contact-pose-chips button[data-cpose]")) {
      b.classList.toggle("active", b === btn);
    }
  });

  document.getElementById("quality-tier-chips")?.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-qtier]");
    if (!btn || !vrmViewport) return;
    const tier = vrmViewport.setQualityTier(btn.dataset.qtier);
    for (const b of document.querySelectorAll("#quality-tier-chips button[data-qtier]")) {
      b.classList.toggle("active", b.dataset.qtier === tier);
    }
  });

  // Wire Right-Drawer 3D Physics, Body Proportion Sculpt & 41-Morph Facial Sliders
  function bindSlider(sliderId, valId, onChange) {
    const sl = document.getElementById(sliderId);
    const vl = document.getElementById(valId);
    if (!sl) return;
    sl.addEventListener("input", () => {
      const v = Number(sl.value);
      if (vl) vl.textContent = v.toFixed(2);
      onChange(v);
    });
  }

  bindSlider("sl-phys-wind", "val-phys-wind", (v) => vrmViewport?.setPhysicsTuning({ windStrength: v }));
  bindSlider("sl-phys-jiggle", "val-phys-jiggle", (v) => vrmViewport?.setPhysicsTuning({ jiggleMultiplier: v }));
  bindSlider("sl-phys-breath", "val-phys-breath", (v) => vrmViewport?.setPhysicsTuning({ breathIntensity: v }));

  document.getElementById("btn-reset-physics")?.addEventListener("click", () => {
    for (const [id, vid, def] of [
      ["sl-phys-wind", "val-phys-wind", 0.18],
      ["sl-phys-jiggle", "val-phys-jiggle", 1.0],
      ["sl-phys-breath", "val-phys-breath", 1.0],
    ]) {
      const el = document.getElementById(id);
      const vl = document.getElementById(vid);
      if (el) el.value = String(def);
      if (vl) vl.textContent = def.toFixed(2);
    }
    vrmViewport?.setPhysicsTuning({ windStrength: 0.18, jiggleMultiplier: 1.0, breathIntensity: 1.0 });
  });

  bindSlider("sl-sculpt-bust", "val-sculpt-bust", (v) => vrmViewport?.setBodyProportions({ bustScale: v }));
  bindSlider("sl-sculpt-waist", "val-sculpt-waist", (v) => vrmViewport?.setBodyProportions({ waistScale: v }));
  bindSlider("sl-sculpt-hips", "val-sculpt-hips", (v) => vrmViewport?.setBodyProportions({ hipScale: v }));
  bindSlider("sl-sculpt-legs", "val-sculpt-legs", (v) => vrmViewport?.setBodyProportions({ legScale: v }));

  document.getElementById("btn-reset-sculpt")?.addEventListener("click", () => {
    for (const [id, vid] of [
      ["sl-sculpt-bust", "val-sculpt-bust"],
      ["sl-sculpt-waist", "val-sculpt-waist"],
      ["sl-sculpt-hips", "val-sculpt-hips"],
      ["sl-sculpt-legs", "val-sculpt-legs"],
    ]) {
      const el = document.getElementById(id);
      const vl = document.getElementById(vid);
      if (el) el.value = "1.00";
      if (vl) vl.textContent = "1.00";
    }
    vrmViewport?.setBodyProportions({ bustScale: 1.0, waistScale: 1.0, hipScale: 1.0, legScale: 1.0 });
  });

  bindSlider("sl-face-fangs", "val-face-fangs", (v) => vrmViewport?.setFaceMicroOverride("fangs", v));
  bindSlider("sl-face-stars", "val-face-stars", (v) => vrmViewport?.setFaceMicroOverride("starEyes", v));
  bindSlider("sl-face-smirk", "val-face-smirk", (v) => vrmViewport?.setFaceMicroOverride("smirkPout", v));
  bindSlider("sl-face-brows", "val-face-brows", (v) => vrmViewport?.setFaceMicroOverride("browMood", v));
  bindSlider("sl-face-eyesmile", "val-face-eyesmile", (v) => vrmViewport?.setFaceMicroOverride("eyeSmile", v));

  document.getElementById("btn-reset-microface")?.addEventListener("click", () => {
    for (const [id, vid, k] of [
      ["sl-face-fangs", "val-face-fangs", "fangs"],
      ["sl-face-stars", "val-face-stars", "starEyes"],
      ["sl-face-smirk", "val-face-smirk", "smirkPout"],
      ["sl-face-brows", "val-face-brows", "browMood"],
      ["sl-face-eyesmile", "val-face-eyesmile", "eyeSmile"],
    ]) {
      const el = document.getElementById(id);
      const vl = document.getElementById(vid);
      if (el) el.value = "0";
      if (vl) vl.textContent = "0.00";
      vrmViewport?.setFaceMicroOverride(k, 0);
    }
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
    if (vrmViewport && activeEngineMode !== "psd2d") {
      vrmViewport.setCameraPreset(activeCamKey);
    }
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
    if (activeToolMode === "cloth" && activeEngineMode !== "psd2d") {
      // Cloth tearing operates on the 92-layer 2D deformable cloth mesh
      applyEngineMode("psd2d");
    } else if (activeToolMode === "interact" && activeEngineMode === "psd2d" && vrmViewport) {
      applyEngineMode("character");
    }
    showReactionToast(
      activeToolMode === "cloth" ? "Физика ткани и чулок" : "Поворот 360° и касания",
      activeToolMode === "cloth"
        ? "Зажмите ЛКМ на одежде или чулках и потяните — появятся стрелки и реалистичные надрывы ткани!"
        : "Потяните мышью вправо/влево для 360° разворота Аи или нажимайте на зоны тела",
    );
  });

  document.getElementById("btn-repair-cloth").addEventListener("click", () => {
    clothPhysics.repairAll();
    if (skelGraph) {
      skelGraph.wardrobe.repairAll();
    }
    tensionBadge.textContent = "Ткань: целая";
    tensionBadge.classList.remove("high");
    showReactionToast("Гардероб", "Фух… Вся одежда и чулки снова целые и аккуратные!");
    runtime.setExpression("smile", { fadeMs: 220 });
  });

  const btnPointer = document.getElementById("btn-pointer-track");
  btnPointer.addEventListener("click", () => {
    pointerTracking = !pointerTracking;
    lookAt.setEnabled(pointerTracking);
    vrmViewport?.setPointerTracking(pointerTracking);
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
    if (skelGraph) {
      skelGraph.wardrobe.applyEquipped(state.equipped);
    }
    if (vrmViewport) {
      if (activePresetId) {
        vrmViewport.applyWardrobePreset(activePresetId);
      } else {
        vrmViewport.setGarmentSlotVisible("top", state.equipped.top !== "none" || state.equipped.outerwear !== "none");
        vrmViewport.setGarmentSlotVisible("skirt", state.equipped.bottom !== "none");
        vrmViewport.setGarmentSlotVisible("choker", state.equipped.choker !== "none");
        vrmViewport.setGarmentSlotVisible("shoes", state.equipped.footwear !== "none");
      }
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
      vrmViewport?.setEmotion(name, { withBodyClip: true });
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
        if (skelGraph) skelGraph.motion.playAction3D("idle");
        vrmViewport?.setLocomotion("idle");
      } else {
        runtime.playMotion(id, { restart: true });
        if (skelGraph) skelGraph.motion.playAction3D(id);
        if (vrmViewport) {
          const motionTo3D = {
            greeting: "greeting",
            farewell: "farewell",
            curious: "thinking",
            laugh: "clapping",
          };
          if (id === "blink") {
            vrmViewport.triggerBlink();
          } else if (motionTo3D[id]) {
            vrmViewport.playOneShotClip(motionTo3D[id]);
          }
        }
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
      showReactionToast("Голос Аи", "Привет! Я рада тебя видеть~ Давай поболтаем!");
    } else {
      stopDemoSpeechLoop();
    }
  });

  document.getElementById("btn-blink-now").addEventListener("click", () => {
    runtime.triggerBlink();
    vrmViewport?.triggerBlink();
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
  let isDraggingTurn = false;
  let dragStartClientX = 0;
  let dragStartYaw = 0;
  let dragMovedPx = 0;
  let lastWorldPointer = { worldX: 750, worldY: 380, inside: false };

  viewport.addEventListener(
    "wheel",
    (e) => {
      if (isVrm3DActive()) return; // OrbitControls handles smooth 3D camera zoom directly!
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

    if ((activeToolMode === "cloth" || e.shiftKey || e.button === 2) && activeAngle3D === "front") {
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

    if (activeToolMode === "interact" && activeEngineMode !== "psd2d" && e.button === 0) {
      isDraggingTurn = true;
      dragStartClientX = e.clientX;
      dragStartYaw = turntableYawDeg;
      dragMovedPx = 0;
    }

    interaction.handlePointerDown(worldX, worldY, latestBoneOffsets);
  });

  canvas.addEventListener("pointermove", (e) => {
    const { worldX, worldY } = clientToWorld(e.clientX, e.clientY);
    lastWorldPointer = { worldX, worldY, inside: true };

    if (pointerTracking) {
      lookAt.setTargetFromCanvasPoint(worldX, worldY, 750, 324);
    }

    if (isDraggingTurn && !isGrabbingCloth) {
      const dxPx = e.clientX - dragStartClientX;
      dragMovedPx = Math.max(dragMovedPx, Math.abs(dxPx));
      if (dragMovedPx > 28) {
        turntableActive = false;
        turntableYawDeg = (((dragStartYaw + dxPx * 0.65) % 360) + 360) % 360;
        const nextAngle = yawToAngleKey(turntableYawDeg);
        if (nextAngle !== activeAngle3D) {
          activeAngle3D = nextAngle;
          sync3DCameraUI(activeAngle3D);
        }
        return;
      }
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
    isDraggingTurn = false;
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
    getJcmTelemetry() {
      return latestJcmTelemetry;
    },
    getOcclusionPlan() {
      return wardrobe.getOcclusionPlan({
        top: clothPhysics.getSlotState("top"),
        bottom: clothPhysics.getSlotState("bottom"),
        outerwear: clothPhysics.getSlotState("outerwear"),
        legwear: clothPhysics.getSlotState("legwear"),
      });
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
      vrmViewport?.triggerBlink();
    },
    setEngineMode: (m) => applyEngineMode(m),
    setCamera3D: (c) => select3DCamera(c),
    getVrmDiagnostics: () => vrmViewport?.getDiagnostics() || null,
    get vrmViewport() {
      return vrmViewport;
    },
    skelGraph,
  };

  applyEngineMode(activeEngineMode);

  const [headPx, headPy] = rigBundle.pivots.head;
  const [bodyPx, bodyPy] = rigBundle.pivots.body;
  const [mouthPx, mouthPy] = rigBundle.pivots.mouth || [750.0, 395.5];

  // =========================================================================
  // Live 59-Bone X-Ray Skeleton Projector onto 1500x2500 4K Anime Canvas
  // =========================================================================
  const tmpBoneVecA = new THREE.Vector3();
  const tmpBoneVecB = new THREE.Vector3();

  function project3DBoneTo2D(v3, angleKey, yawDeg) {
    let yawRad = (yawDeg * Math.PI) / 180;
    let pitchRad = 0;
    if (angleKey === "top") {
      yawRad = 0;
      pitchRad = 0.72;
    } else if (angleKey === "bottom") {
      yawRad = 0;
      pitchRad = -0.34;
    } else if (angleKey === "three_quarter" && !turntableActive && activeLocomotion !== "spin_dance") {
      yawRad = (38 * Math.PI) / 180;
    } else if (angleKey === "left" && !turntableActive && activeLocomotion !== "spin_dance") {
      yawRad = -Math.PI * 0.5;
    } else if (angleKey === "right" && !turntableActive && activeLocomotion !== "spin_dance") {
      yawRad = Math.PI * 0.5;
    } else if (angleKey === "back" && !turntableActive && activeLocomotion !== "spin_dance") {
      yawRad = Math.PI;
    }

    // Rotate 3D bone around character vertical axis (x=0, z=0) & camera elevation around center y=0.88m
    const cy3d = 0.88;
    const cosY = Math.cos(yawRad);
    const sinY = Math.sin(yawRad);
    // Widen lateral arm/hand reach slightly (`1.16x` outside torso) & lower hands below shoulder (`y < 1.33m`)
    // so 3D `HandL`/`HandR` + 20 finger phalanges land DEAD-ON Ai's 4K anime hands `[1038, 995]` & `[462, 995]`!
    const armOutT = clamp((Math.abs(v3.x) - 0.11) / 0.17, 0, 1);
    const calX = v3.x * (1.0 + 0.36 * armOutT);
    const calY = v3.y - 0.052 * armOutT * clamp((1.33 - v3.y) / 0.45, 0, 1.35);

    const rx = calX * cosY + v3.z * sinY;
    const rz = -calX * sinY + v3.z * cosY;
    const dy0 = calY - cy3d;
    const cosP = Math.cos(pitchRad);
    const sinP = Math.sin(pitchRad);
    const ry = cy3d + dy0 * cosP - rz * sinP;
    const depthZ = dy0 * sinP + rz * cosP;

    const persp = 1.0 / Math.max(0.55, 1.0 - depthZ * 0.24);
    const sx = 750.0 + rx * 920.0 * persp;
    const baseY =
      ry >= 0.875
        ? 955.0 - ((ry - 0.875) / (1.66 - 0.875)) * (955.0 - 155.0)
        : 2350.0 - (ry / 0.875) * (2350.0 - 955.0);
    const sy = 1180.0 + (baseY - 1180.0) * persp;
    return [sx, sy];
  }

  function draw59BoneSkeletonOverlay(mainCtx, angleKey, yawDeg) {
    if (!skelGraph) return;
    skelGraph.root.updateMatrixWorld(true);
    const bones = skelGraph.rig.bones;

    mainCtx.save();
    // Clean dark X-Ray stage tint over the fully-opaque rendered anime character -> ZERO triangle seam lines!
    mainCtx.fillStyle = "rgba(13, 9, 18, 0.48)";
    mainCtx.fillRect(-400, -400, 2300, 3400);

    mainCtx.lineCap = "round";
    mainCtx.lineJoin = "round";

    for (const bone of bones) {
      if (!bone.parent || !bone.parent.isBone) continue;
      if (bone.parent.name === "Root") continue; // skip non-anatomical floor-origin helper line!
      bone.parent.getWorldPosition(tmpBoneVecA);
      bone.getWorldPosition(tmpBoneVecB);
      const [x0, y0] = project3DBoneTo2D(tmpBoneVecA, angleKey, yawDeg);
      const [x1, y1] = project3DBoneTo2D(tmpBoneVecB, angleKey, yawDeg);

      const nm = bone.name;
      const isSpring = nm.startsWith("Bust") || nm.startsWith("Hair") || nm.startsWith("Skirt");
      const isFinger =
        nm.startsWith("Thumb") ||
        nm.startsWith("Index") ||
        nm.startsWith("Middle") ||
        nm.startsWith("Ring") ||
        nm.startsWith("Pinky") ||
        nm.startsWith("Toes");

      // Dark outer halo so skeleton reads crisply on both dark and light backgrounds
      mainCtx.strokeStyle = "rgba(12, 6, 18, 0.78)";
      mainCtx.lineWidth = isFinger ? 4.2 : isSpring ? 4.8 : 7.2;
      mainCtx.beginPath();
      mainCtx.moveTo(x0, y0);
      mainCtx.lineTo(x1, y1);
      mainCtx.stroke();

      // Glowing cyber-cyan / crimson bone vector
      mainCtx.strokeStyle = isSpring
        ? "rgba(255, 92, 152, 0.92)"
        : isFinger
          ? "rgba(110, 245, 255, 0.95)"
          : "rgba(68, 226, 255, 0.94)";
      mainCtx.lineWidth = isFinger ? 2.1 : isSpring ? 2.5 : 3.8;
      mainCtx.beginPath();
      mainCtx.moveTo(x0, y0);
      mainCtx.lineTo(x1, y1);
      mainCtx.stroke();
    }

    // Draw articulated joint pivots (59 bones: wrists, 20 finger phalanges, spine, bust/skirt springs, knees, ankles)
    for (const bone of bones) {
      if (bone.name === "Root") continue;
      bone.getWorldPosition(tmpBoneVecA);
      const [jx, jy] = project3DBoneTo2D(tmpBoneVecA, angleKey, yawDeg);
      const nm = bone.name;
      const isWrist = nm === "HandL" || nm === "HandR";
      const isFinger =
        nm.startsWith("Thumb") ||
        nm.startsWith("Index") ||
        nm.startsWith("Middle") ||
        nm.startsWith("Ring") ||
        nm.startsWith("Pinky");
      const isSpring = nm.startsWith("Bust") || nm.startsWith("Hair") || nm.startsWith("Skirt");
      const r = isWrist ? 6.8 : isFinger ? 3.1 : isSpring ? 4.4 : 5.6;

      mainCtx.fillStyle = "rgba(14, 8, 22, 0.88)";
      mainCtx.beginPath();
      mainCtx.arc(jx, jy, r + 1.8, 0, Math.PI * 2);
      mainCtx.fill();

      mainCtx.fillStyle = isWrist
        ? "#ffbd4a"
        : isSpring
          ? "#ff4f93"
          : isFinger
            ? "#9affdf"
            : "#ffffff";
      mainCtx.beginPath();
      mainCtx.arc(jx, jy, r, 0, Math.PI * 2);
      mainCtx.fill();
    }

    mainCtx.restore();
  }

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
    vMin = 0.0,
    vMax = 1.0,
  ) {
    if (!part?.img || vMax <= vMin + 0.005) return;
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
      drawSkinnedMesh(
        mainCtx,
        part.img,
        part.x,
        part.y,
        part.w,
        part.h,
        meshCols,
        meshRows,
        evalDeformedPoint,
        seamWorldPx,
        vMin,
        vMax,
      );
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

    drawSkinnedMesh(
      cctx,
      part.img,
      part.x,
      part.y,
      part.w,
      part.h,
      meshCols + 2,
      meshRows + 2,
      evalDeformedPoint,
      0.72,
      vMin,
      vMax,
    );

    // Carve realistic directional fibrous fabric slits & vertical nylon stocking runs (`стрелки`)!
    for (const tear of partTears) {
      let restX = part.x + tear.u * part.w;
      const restY = part.y + tear.v * part.h;
      // On skirts/shorts below pelvis (`restY > 1090`), nudge center tears slightly onto left/right thigh
      // so a rip NEVER punches into the empty black gap between her legs!
      if (slotId === "bottom" && restY > 1085 && Math.abs(restX - 750) < 28) {
        restX = restX >= 750 ? 782 : 718;
      }
      const [tcx, tcy] = evalDeformedPoint(restX, restY, tear.u, tear.v);
      const isStocking = slotId === "legwear";
      // Sleek world-pixel slit size (NEVER multiplied by 1480px stocking height — zero fat white blobs!)
      const halfLen = isStocking
        ? clamp(28 + tear.radiusU * 140, 26, 56)
        : clamp(18 + tear.radiusU * 125, 18, 42);
      const halfGap = isStocking
        ? clamp(3.0 + tear.radiusV * 55, 2.8, 5.6)
        : clamp(3.6 + tear.radiusV * 75, 3.5, 7.8);
      const ripAngle = isStocking
        ? Math.PI * 0.5 + (tear.seed - 0.5) * 0.18 // vertical nylon run (`стрелка`)!
        : tear.angle;
      const poly = buildFibrousSlitPolygon(tcx, tcy, halfLen, halfGap, ripAngle, tear.seed);

      // 1. Dark frayed edge strictly inside existing fabric alpha (NO bright white paint border!)
      cctx.globalCompositeOperation = "source-atop";
      cctx.beginPath();
      poly.forEach(([px, py], idx) => (idx === 0 ? cctx.moveTo(px, py) : cctx.lineTo(px, py)));
      cctx.closePath();
      cctx.lineJoin = "round";
      cctx.lineWidth = isStocking ? 2.6 : 3.4;
      cctx.strokeStyle = isStocking ? "rgba(24, 14, 20, 0.78)" : "rgba(32, 10, 18, 0.85)";
      cctx.stroke();

      // 2. Carve out the slit opening (`0.76` alpha on sheer stockings for realistic nylon run, `1.0` on cloth)
      cctx.save();
      cctx.globalCompositeOperation = "destination-out";
      cctx.globalAlpha = isStocking ? 0.76 : 0.96;
      cctx.fillStyle = "#000";
      cctx.fill();
      cctx.restore();

      // 3. Subtle recessed inner fabric shadow + fine horizontal ladder threads across the slit!
      cctx.globalCompositeOperation = "source-over";
      cctx.fillStyle = isStocking ? "rgba(26, 16, 22, 0.18)" : "rgba(28, 10, 18, 0.26)";
      cctx.fill();

      const cosA = Math.cos(ripAngle);
      const sinA = Math.sin(ripAngle);
      cctx.strokeStyle = isStocking ? "rgba(38, 24, 30, 0.52)" : "rgba(180, 155, 168, 0.28)";
      cctx.lineWidth = isStocking ? 0.75 : 0.80;
      const rungCount = isStocking ? 5 : 2;
      for (let f = -rungCount; f <= rungCount; f++) {
        if (f === 0 && !isStocking) continue;
        const s = f / (rungCount + 0.8);
        const env = Math.pow(Math.max(0, 1 - s * s), 0.65) * 0.88;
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

    // Step 3: Live Locomotion (Walk, Jump, 360° Turn) + 2D Soft-Body Bust Solver
    locoTimer += dtSec;
    if (turntableActive && !isDraggingTurn) {
      turntableYawDeg = (turntableYawDeg + dtSec * 38.0) % 360;
      const nextA = yawToAngleKey(turntableYawDeg);
      if (nextA !== activeAngle3D) {
        activeAngle3D = nextA;
        sync3DCameraUI(activeAngle3D);
      }
    } else if (activeLocomotion === "spin_dance") {
      const spinP = clamp(locoTimer / 3.1, 0, 1);
      turntableYawDeg = (spinP * 360) % 360;
      const nextA = yawToAngleKey(turntableYawDeg);
      if (nextA !== activeAngle3D) {
        activeAngle3D = nextA;
        sync3DCameraUI(activeAngle3D);
      }
    }

    let walkStrideL = 0;
    let walkStrideR = 0;
    let locoBodyBobY = 0;
    let locoHipSwayAdd = 0;
    let locoArmAdd = 0;
    if (activeLocomotion === "walk") {
      const wp = locoTimer * 5.2;
      walkStrideL = Math.sin(wp);
      walkStrideR = -walkStrideL;
      locoBodyBobY = -Math.abs(Math.cos(wp)) * 12.5 + 5.5;
      locoHipSwayAdd = Math.sin(wp) * 10.5;
      locoArmAdd = Math.sin(wp) * 14.5;
    } else if (activeLocomotion === "jump") {
      const jp = clamp(locoTimer / 1.4, 0, 1);
      if (jp < 0.20) {
        locoBodyBobY = Math.sin((jp / 0.20) * Math.PI * 0.5) * 22.0;
      } else if (jp < 0.78) {
        const air = (jp - 0.20) / 0.58;
        locoBodyBobY = 22.0 * (1 - smoothstep(0, 0.18, air)) - Math.sin(air * Math.PI) * 86.0;
        locoArmAdd = -Math.sin(air * Math.PI) * 22.0;
      } else {
        const land = (jp - 0.78) / 0.22;
        locoBodyBobY = Math.sin(land * Math.PI) * 11.0;
      }
    }

    const breathVal = frame.ParamBreath ?? 0;
    const breathY = -breathVal * 4.2 + locoBodyBobY;
    const bodyYawX = (frame.ParamBodyAngleX ?? 0) * 0.52;
    const bodyPitchY = -(frame.ParamBodyAngleY ?? 0) * 0.45;
    const bodyRollRad = ((frame.ParamBodyAngleZ ?? 0) * 0.28 * Math.PI) / 180;

    const armLDeg = (frame.ParamArmLAngle ?? 0) + Math.sin(now * 0.0018) * 1.2 + locoArmAdd;
    const armRDeg = (frame.ParamArmRAngle ?? 0) - Math.sin(now * 0.0018) * 1.2 + locoArmAdd;
    const foreLDeg = frame.ParamForearmLAngle ?? 0;
    const foreRDeg = frame.ParamForearmRAngle ?? 0;
    const hipSwayPx = (frame.ParamHipSway ?? 0) * 1.35 + locoHipSwayAdd;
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

    // Drive real 3D VRM vowel lip-sync + talking body motion every frame!
    if (vrmViewport) {
      const speakingNow = Boolean(
        talkDemo || micStream || manualMouthOpen > 0.04 || (activeAudioElement && !activeAudioElement.paused),
      );
      vrmViewport.setSpeechViseme(
        Math.max(frame.ParamMouthOpenY ?? 0, mouthOpenInput),
        frame.ParamMouthForm ?? 0,
        speakingNow,
      );
    }

    // Skip 2D canvas rasterization completely whenever in 3D mode OR while 2D PSD sprites are not loaded!
    if (isVrm3DActive() || !psd2dSpritesReady) {
      requestAnimationFrame(renderFrame);
      return;
    }

    // Step 59-bone kinematic + spring-physics rig in sync with all 31 Live2D parameters!
    if (skelGraph) {
      frame._expression = status.expression || "neutral";
      skelGraph.motion.update(dtSec, frame);
      skelGraph.physics.step(dtSec, {
        bustImpulseX: (frame.ParamBustX ?? 0) * 0.25,
        bustImpulseY: (frame.ParamBustY ?? 0) * 0.25,
      });
    }

    // =======================================================================
    // 2D / 2.5D Continuous Skeletal Point-Field Evaluators (ZERO Stair-Steps!)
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

    // 1. Continuous Spine + Neck + Ribcage + Pelvis + Waist-Bend JCM Transform
    const eqSnapshot = wardrobe.getState().equipped;
    const torsoLegJcmL = jcmSolver.evaluateTorsoAndLegJcm({
      bodyRollRad,
      stride: walkStrideL,
      kneeFlexNorm: clamp(Math.abs(legShiftPx) / 28, 0, 1),
      footwearId: eqSnapshot.footwear || "none",
    });
    const torsoLegJcmR = jcmSolver.evaluateTorsoAndLegJcm({
      bodyRollRad,
      stride: walkStrideR,
      kneeFlexNorm: clamp(Math.abs(legShiftPx) / 28, 0, 1),
      footwearId: eqSnapshot.footwear || "none",
    });

    const transformSpineBase = (wx, wy) => {
      const neckW = (1 - smoothstep(415, 515, wy)) * 0.72;
      const waistW = smoothstep(520, 935, wy);
      const waistBell = Math.exp(-(((wy - 755) / 95) ** 2));
      const ribBreathScale =
        (1 + breathVal * 0.014 * Math.exp(-(((wy - 615) / 110) ** 2))) *
        (1 + (torsoLegJcmL.waistVolumeGuardScale - 1) * waistBell);

      const rxBody = (wx - bodyPx) * ribBreathScale;
      const ryBody = wy - bodyPy;
      const cosB = Math.cos(bodyRollRad * (1 - waistW * 0.65));
      const sinB = Math.sin(bodyRollRad * (1 - waistW * 0.65));

      let nx = bodyPx + rxBody * cosB - ryBody * sinB;
      let ny = bodyPy + rxBody * sinB + ryBody * cosB;

      nx += bodyYawX * (1 - 0.38 * waistW) + hipSwayPx * waistW;
      ny += (breathY + bodyPitchY) * (1 - 0.62 * waistW) + locoBodyBobY * waistW * 0.55;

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

      const stretchScaleX = 1 - clamp(bustDispY / 95.0, -0.06, 0.06) * bustWeight;
      const sx = 750.0 + (bx - 750.0) * stretchScaleX + bustDispX * bustWeight;
      const sy = by + bustDispY * bustWeight;
      return [sx, sy];
    };

    // 3. Orthonormal Bone-Frame + Pose-Space JCM Arm, Clavicle, Twist & 5-Ray Hand Solver (`Roxy` / UE5 standard!)
    const isWavingNow =
      activeLocomotion === "greeting" ||
      activePoseId === "friendly_wave" ||
      (status.motion === "greeting" && status.motionPlaying);

    const makeArmPointTransform = (isLeft) => {
      const sideSign = isLeft ? 1 : -1;
      const [shX, shY] = isLeft ? skelPivots.shoulderL : skelPivots.shoulderR;
      const [elX, elY] = isLeft ? skelPivots.elbowL : skelPivots.elbowR;
      const [wrX, wrY] = isLeft ? skelPivots.wristL : skelPivots.wristR;
      const degUpper = isLeft ? armLDeg : armRDeg;
      const degFore = isLeft ? foreLDeg : foreRDeg;

      const bothInward = isLeft ? degUpper > 5 && degFore > 16 : degUpper < -5 && degFore < -16;
      let thWrist = bothInward
        ? -0.32 * ((degFore * 0.62 * Math.PI) / 180)
        : sideSign * Math.sin(now * 0.0021 + (isLeft ? 0 : 1.1)) * 0.045;
      if (!isLeft && isWavingNow) {
        thWrist += Math.sin(now * 0.0115) * 0.34;
      } else if (activeHandGesture === "heart_wave") {
        thWrist += Math.sin(now * 0.0085 + (isLeft ? 0 : Math.PI)) * 0.22;
      }

      const armJcm = jcmSolver.evaluateArmPose({
        isLeft,
        upperArmDeg: degUpper,
        forearmDeg: degFore,
        wristRad: thWrist,
        isWaving: isWavingNow,
      });
      if (isLeft) latestJcmTelemetry.armL = armJcm;
      else latestJcmTelemetry.armR = armJcm;

      const {
        thUpper,
        thFore,
        clavicleShiftX,
        clavicleLiftY,
        axillaLiftPx,
        deltoidBulgePx,
        olecranonOutwardPx,
        brachioradialisScale,
        antecubitalGuardPx,
        foreShorten,
        crossLiftY,
      } = armJcm;

      // Bind-pose orthonormal bone frames (u = axial along bone, n = outward lateral normal)
      const dx1 = elX - shX;
      const dy1 = elY - shY;
      const len1 = Math.hypot(dx1, dy1) || 1;
      const u1x = dx1 / len1;
      const u1y = dy1 / len1;
      const dx2 = wrX - elX;
      const dy2 = wrY - elY;
      const len2 = Math.hypot(dx2, dy2) || 1;
      const u2x = dx2 / len2;
      const u2y = dy2 / len2;

      const [shWorldX, shWorldY] = transformSpineBase(shX, shY);
      const shShiftX = shWorldX - shX + clavicleShiftX;
      const shShiftY = shWorldY - shY + clavicleLiftY;

      return (wx, wy) => {
        // Project point onto true upper-arm & forearm bone axes (NOT horizontal y-slices!)
        const s1 = (wx - shX) * u1x + (wy - shY) * u1y;
        const d1 = sideSign * ((wx - shX) * u1y - (wy - shY) * u1x); // > 0 = outer deltoid/olecranon, < 0 = medial axilla
        const s2Bind = (wx - elX) * u2x + (wy - elY) * u2y;

        const wShoulder = smoothstep(-28, 42, s1);
        const wClavicle = smoothstep(-48, 28, s1);
        const wElbow = smoothstep(-52, 52, s2Bind);
        const s3Bind = (wx - wrX) * u2x + (wy - wrY) * u2y;
        const wWrist = smoothstep(-26, 22, s3Bind);
        const wPhalanx = smoothstep(32, 108, s3Bind); // Carpal palm (0..32px) stays 100% solid!

        // Pose-Space JCM 1: Armpit release (medial side near shoulder) + superior deltoid rounding
        const axillaEnv = Math.exp(-(((s1 - 28) / 42) ** 2)) * clamp(-d1 / 28, 0, 1);
        const deltoidEnv = Math.exp(-(((s1 - 18) / 46) ** 2)) * clamp(d1 / 28, 0, 1);
        const preX = wx + deltoidBulgePx * deltoidEnv;
        const preY = wy + axillaLiftPx * axillaEnv;

        // 1) Upper arm rotation around shoulder socket
        const a1 = thUpper * wShoulder;
        const c1 = Math.cos(a1);
        const s1Sin = Math.sin(a1);
        let px = shX + (preX - shX) * c1 - (preY - shY) * s1Sin;
        let py = shY + (preX - shX) * s1Sin + (preY - shY) * c1;

        const curElX = shX + dx1 * Math.cos(thUpper) - dy1 * Math.sin(thUpper);
        const curElY = shY + dx1 * Math.sin(thUpper) + dy1 * Math.cos(thUpper);

        // 2) Forearm rotation + LONGITUDINAL-ONLY foreshortening + Olecranon/Brachioradialis/Twist JCM!
        let curWrX = shX + (wrX - shX) * Math.cos(thUpper) - (wrY - shY) * Math.sin(thUpper);
        let curWrY = shY + (wrX - shX) * Math.sin(thUpper) + (wrY - shY) * Math.cos(thUpper);

        if (Math.abs(thFore) > 0.001 || foreShorten < 0.999 || Math.abs(thWrist) > 0.005) {
          // Rotated forearm bone frame after upper-arm rotation
          const ru2x = u2x * Math.cos(thUpper) - u2y * Math.sin(thUpper);
          const ru2y = u2x * Math.sin(thUpper) + u2y * Math.cos(thUpper);
          const rn2x = sideSign * ru2y;
          const rn2y = -sideSign * ru2x;

          const relX = px - curElX;
          const relY = py - curElY;
          const longS = relX * ru2x + relY * ru2y;
          const transD = relX * rn2x + relY * rn2y;

          // Foreshorten ONLY along longitudinal bone axis `longS` — NEVER shrinking forearm width `transD`!
          const axialScale = 1.0 - (1.0 - foreShorten) * wElbow;
          const tFore = clamp(longS / len2, 0, 1);
          const twistState = jcmSolver.evaluateForearmTwist(tFore, thWrist);

          // Brachioradialis belly fullness (`tFore ∈ 0.05..0.65`) + anti-candy-wrapper twist width guard
          const bellyBell = Math.sin(clamp(tFore / 0.72, 0, 1) * Math.PI) * wElbow;
          const widthJcmScale = (1.0 + (brachioradialisScale - 1.0) * bellyBell) * twistState.widthScale;

          // Crisp bony olecranon peak on outer elbow (`transD > 0`) + antecubital pinch guard on inner crease (`transD < 0`)
          const elbowPeakBell = Math.exp(-((longS / 38.0) ** 2));
          const olecranonAdd =
            transD >= 0
              ? Math.abs(olecranonOutwardPx) * elbowPeakBell * clamp(transD / 24.0, 0, 1)
              : antecubitalGuardPx * elbowPeakBell * clamp(-transD / 24.0, 0, 1);

          const adjLong = longS * axialScale;
          const adjTrans = transD * widthJcmScale + olecranonAdd;
          const fx = adjLong * ru2x + adjTrans * rn2x;
          const fy = adjLong * ru2y + adjTrans * rn2y;

          const a2 = thFore * wElbow;
          const c2 = Math.cos(a2);
          const s2Sin = Math.sin(a2);
          px = curElX + fx * c2 - fy * s2Sin;
          py = curElY + fx * s2Sin + fy * c2 + crossLiftY * wElbow;

          const wfx = (curWrX - curElX) * foreShorten;
          const wfy = (curWrY - curElY) * foreShorten;
          curWrX = curElX + wfx * Math.cos(thFore) - wfy * Math.sin(thFore);
          curWrY = curElY + wfx * Math.sin(thFore) + wfy * Math.cos(thFore) + crossLiftY;
        }

        // 3) Carpal-Preserving Wrist Articulation + 5-Ray Phalanx Gestures (`natural`, `open`, `peace`, `fist`, `heart_wave`)
        if (wWrist > 0.001) {
          // Current hand bone direction after shoulder + elbow rotations
          const totArmAng = thUpper + thFore;
          const huX = u2x * Math.cos(totArmAng) - u2y * Math.sin(totArmAng);
          const huY = u2x * Math.sin(totArmAng) + u2y * Math.cos(totArmAng);
          const hnX = sideSign * huY;
          const hnY = -sideSign * huX;

          const hRelX = px - curWrX;
          const hRelY = py - curWrY;
          let hLong = hRelX * huX + hRelY * huY;
          let hTrans = hRelX * hnX + hRelY * hnY;

          if (wPhalanx > 0.001) {
            if (activeHandGesture === "fist") {
              // Curl ONLY distal phalanges (> 32px past wrist), keeping palm 100% solid!
              hLong = 32.0 + (hLong - 32.0) * (1.0 - 0.42 * wPhalanx);
            } else if (activeHandGesture === "open") {
              hLong *= 1.0 + 0.05 * wPhalanx;
              hTrans *= 1.0 + 0.18 * wPhalanx;
            } else if (activeHandGesture === "peace") {
              const outerRay = Math.abs(hTrans) > 13 ? 1 : 0;
              hLong = outerRay
                ? 32.0 + (hLong - 32.0) * (1.0 - 0.32 * wPhalanx)
                : hLong * (1.0 + 0.04 * wPhalanx);
              hTrans *= 1.0 + 0.14 * (1 - outerRay) * wPhalanx;
            } else if (activeHandGesture === "heart_wave" || (!isLeft && isWavingNow)) {
              hTrans += Math.sin(now * 0.013 + hTrans * 0.12) * 3.4 * wPhalanx;
            }
          }

          const a3 = thWrist * wWrist;
          const c3 = Math.cos(a3);
          const s3Sin = Math.sin(a3);
          const rxH = hLong * huX + hTrans * hnX;
          const ryH = hLong * huY + hTrans * hnY;
          px = curWrX + rxH * c3 - ryH * s3Sin;
          py = curWrY + rxH * s3Sin + ryH * c3;
        }

        return [px + shShiftX * wClavicle + (shWorldX - shX) * (1 - wClavicle), py + shShiftY * wClavicle + (shWorldY - shY) * (1 - wClavicle)];
      };
    };

    const transformArmL = makeArmPointTransform(true);
    const transformArmR = makeArmPointTransform(false);

    const [elWorldLX, elWorldLY] = transformArmL(skelPivots.elbowL[0], skelPivots.elbowL[1]);
    const [elWorldRX, elWorldRY] = transformArmR(skelPivots.elbowR[0], skelPivots.elbowR[1]);

    // 4. Independent 2-Leg Contrapposto + Hip/Patella/Calf JCM + Flat/Heeled Foot Stance (`legL` & `legR`)
    latestJcmTelemetry.torsoLegL = torsoLegJcmL;
    latestJcmTelemetry.torsoLegR = torsoLegJcmR;

    const makeLegPointTransform = (isLeftLeg) => {
      const stride = isLeftLeg ? walkStrideL : walkStrideR;
      const legJcm = isLeftLeg ? torsoLegJcmL : torsoLegJcmR;
      const hipPivotX = isLeftLeg ? 824.0 : 676.0;
      return (wx, wy) => {
        const hipBell = Math.sin(clamp((wy - 860) / 1360, 0, 1) * Math.PI);
        const ankleT = smoothstep(980, 2180, wy);
        const kneeT = smoothstep(1020, 1580, wy);
        const calfBell = Math.exp(-(((wy - 1735) / 165) ** 2));
        const footArchT = smoothstep(2050, 2290, wy);
        const kneeBendX = Math.sin(clamp((wy - 980) / 1120, 0, 1) * Math.PI) * (legShiftPx * 0.28);

        // Walking stride + Gastrocnemius calf fullness JCM + Heeled vs Flat foot arch lift
        const stepLiftY =
          -Math.max(0, stride) * 34.0 * kneeT -
          (stride < 0 ? stride * 8.0 * ankleT : 0) +
          legJcm.footProfile.heelLiftPx * (1 - footArchT * 0.65) * smoothstep(1990, 2080, wy);
        const stepDepthScale = (1.0 + stride * 0.032 * kneeT) * (1.0 + (legJcm.calfBulgeScale - 1.0) * calfBell);
        const stepSwingX = stride * (isLeftLeg ? 7.5 : -7.5) * ankleT;

        const scaledWx = hipPivotX + (wx - hipPivotX) * stepDepthScale;
        const dx =
          bodyYawX * (1 - ankleT) * 0.55 +
          hipSwayPx * (0.42 + 0.58 * hipBell) * (1 - ankleT * 0.78) +
          legShiftPx * ankleT +
          kneeBendX +
          stepSwingX;
        const dy = (breathY + bodyPitchY) * 0.38 * (1 - ankleT) + locoBodyBobY * 0.62 + stepLiftY;
        return [scaledWx + dx, wy + dy];
      };
    };

    const transformLegL = makeLegPointTransform(true);
    const transformLegR = makeLegPointTransform(false);
    const transformLegPoint = (wx, wy) => (wx >= 750 ? transformLegL(wx, wy) : transformLegR(wx, wy));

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

    // =======================================================================
    // 4K Anime 360° Multi-Angle Turnaround Render Path (`3/4`, `Слева`, `Справа`, `Сзади`, `Сверху`, `Снизу`)
    // =======================================================================
    if (activeAngle3D !== "front" && activeEngineMode !== "psd2d") {
      const isBaseAnatomy =
        activeEngineMode === "anatomy" || (eq.top === "none" && eq.bottom === "none");
      let viewKey = activeAngle3D;
      let flipHoriz = false;
      if (activeAngle3D === "left") {
        viewKey = isBaseAnatomy ? "anatomy_side" : "side";
      } else if (activeAngle3D === "right") {
        viewKey = isBaseAnatomy ? "anatomy_side" : "side";
        flipHoriz = true;
      } else if (activeAngle3D === "three_quarter") {
        viewKey = isBaseAnatomy ? "anatomy_three_quarter" : "three_quarter";
      } else if (activeAngle3D === "back") {
        viewKey = isBaseAnatomy ? "anatomy_back" : "back";
      }

      const tv =
        wardrobeAssets.turnaroundViews?.[viewKey] ||
        wardrobeAssets.turnaroundViews?.[activeAngle3D] ||
        wardrobeAssets.turnaroundViews?.three_quarter;

      if (tv?.img) {
        ctx.save();
        if (flipHoriz) {
          ctx.translate(750, 0);
          ctx.scale(-1, 1);
          ctx.translate(-750, 0);
        }
        const mirrorSign = flipHoriz ? -1 : 1;
        drawSkinnedMesh(
          ctx,
          tv.img,
          tv.x,
          tv.y,
          tv.w,
          tv.h,
          12,
          20,
          (wx, wy) => {
            const vNorm = clamp((wy - tv.y) / Math.max(1, tv.h), 0, 1);
            const headW = 1 - smoothstep(0.0, 0.22, vNorm);
            const bustW = Math.exp(-(((vNorm - 0.255) / 0.065) ** 2));
            const hipW = Math.exp(-(((vNorm - 0.44) / 0.14) ** 2));
            const hemW = smoothstep(0.36, 0.62, vNorm) * (1 - smoothstep(0.62, 0.85, vNorm));
            const footAnchor = smoothstep(0.68, 0.98, vNorm);

            const ribScale = 1 + breathVal * 0.015 * bustW;
            let nx = 750 + (wx - 750) * ribScale;
            let ny = wy;

            nx +=
              mirrorSign *
              (headYawX * 0.85 * headW +
                bodyYawX * (1 - footAnchor * 0.75) +
                hipSwayPx * hipW * 0.88 +
                bustDispX * 0.65 * bustW +
                (skirtSwayPx + breeze * 1.15) * hemW +
                walkStrideL * 6.5 * footAnchor * (wx >= 750 ? 1 : -1));
            ny +=
              headPitchY * 0.75 * headW +
              (breathY + bodyPitchY) * (1 - footAnchor * 0.78) +
              bustDispY * 0.72 * bustW +
              locoBodyBobY * 0.75 -
              Math.max(0, wx >= 750 ? walkStrideL : walkStrideR) * 24.0 * footAnchor;
            return [nx, ny];
          },
          seamOpaquePx,
        );
        ctx.restore();
      }

      // Floating crimson butterflies & ambient particles in front of turnaround views too!
      for (const fxId of ["Effect_Particles", "Effect_Butterflies"]) {
        const fx = layerById.get(fxId);
        if (fx?.visible && eq.effects !== "none") {
          ctx.save();
          ctx.globalAlpha = activeEngineMode === "skeleton" ? 0.35 : 0.92;
          const fxBobX = Math.sin(now * 0.0014 + (fxId === "Effect_Butterflies" ? 1.2 : 0)) * 8.5;
          const fxBobY = Math.cos(now * 0.0019) * 6.5;
          ctx.drawImage(fx.img, fx.x + fxBobX, fx.y + fxBobY, fx.w, fx.h);
          ctx.restore();
        }
      }

      if (activeEngineMode === "skeleton") {
        ctx.globalAlpha = 1.0;
        draw59BoneSkeletonOverlay(ctx, activeAngle3D, turntableYawDeg);
      }

      ctx.restore();
      requestAnimationFrame(renderFrame);
      return;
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

    // 3. Seamless Volumetric Base Body + Body-Cut Occlusion Plan (`Girl` / `IdaFaber` Pre-Cut & Mutable pattern)
    const topState = clothPhysics.getSlotState("top");
    const botState = clothPhysics.getSlotState("bottom");
    const outState = clothPhysics.getSlotState("outerwear");
    const lwState = clothPhysics.getSlotState("legwear");
    const occlusionPlan = wardrobe.getOcclusionPlan({
      top: topState,
      bottom: botState,
      outerwear: outState,
      legwear: lwState,
    });

    const bodyGroup = groupsMap.get("02_Body") || [];
    const anyBodyVisible = bodyGroup.some((l) => l.visible);
    const sb = wardrobeAssets.seamlessBody;
    // Foot profile (`flat` = 1.0, `heeled` = 0.955, `boot_enclosed` = 0.795) prevents toe/heel poke-through!
    const legVMax = torsoLegJcmL.footProfile.legVMax;

    if (anyBodyVisible && sb.torso) {
      if (layerById.get("Body_Leg_L")?.visible !== false && sb.legL) {
        drawSkinnedMesh(ctx, sb.legL.img, sb.legL.x, sb.legL.y, sb.legL.w, sb.legL.h, 4, 18, transformLegPoint, seamOpaquePx, 0, legVMax);
      }
      if (layerById.get("Body_Leg_R")?.visible !== false && sb.legR) {
        drawSkinnedMesh(ctx, sb.legR.img, sb.legR.x, sb.legR.y, sb.legR.w, sb.legR.h, 4, 18, transformLegPoint, seamOpaquePx, 0, legVMax);
      }
      if (layerById.get("Body_Torso")?.visible !== false) {
        drawSkinnedMesh(ctx, sb.torso.img, sb.torso.x, sb.torso.y, sb.torso.w, sb.torso.h, 9, 16, transformTorsoBustPoint, seamOpaquePx);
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
        drawSkinnedMesh(ctx, sb.armL.img, sb.armL.x, sb.armL.y, sb.armL.w, sb.armL.h, 6, 20, transformArmL, seamOpaquePx);
      }
      if (layerById.get("Body_UpperArm_R")?.visible !== false && sb.armR) {
        drawSkinnedMesh(ctx, sb.armR.img, sb.armR.x, sb.armR.y, sb.armR.w, sb.armR.h, 6, 20, transformArmR, seamOpaquePx);
      }
    }

    // 4. Modular Mix-and-Match Deformable, Body-Masked & Tearable Wardrobe!
    // 4a. Sculpted Satin Lingerie (`underwear`: shown when bare OR dynamically un-occluded by stretched/torn garments!)
    if (eq.underwear && eq.underwear !== "none") {
      const uwParts = wardrobeAssets.items.underwear?.[eq.underwear];
      if (uwParts?.bra && occlusionPlan.showUnderwearBra) {
        recordApprox("underwear", "bra", uwParts.bra, transformTorsoBustPoint);
        drawDeformableGarment(ctx, uwParts.bra, "underwear", "bra", transformTorsoBustPoint, 9, 8, seamOpaquePx);
      }
      if (uwParts?.panties && occlusionPlan.showUnderwearPanties) {
        recordApprox("underwear", "panties", uwParts.panties, transformLegPoint);
        drawDeformableGarment(ctx, uwParts.panties, "underwear", "panties", transformLegPoint, 9, 7, seamOpaquePx);
      }
    }

    // 4b. Legwear (`sheer_stockings_garter`, `white_kneehighs`, `crimson_ribbon_thighhighs`)
    if (eq.legwear && eq.legwear !== "none") {
      const lwParts = wardrobeAssets.items.legwear?.[eq.legwear];
      const lwActiveDeform = Boolean(lwState && (lwState.tears.length > 0 || lwState.maxTension > 0.02));
      const lwVMax = eq.footwear === "gothic_boots" ? 0.86 : 1.0;
      if (lwParts) {
        for (const [pk, part] of Object.entries(lwParts)) {
          recordApprox("legwear", pk, part, transformLegPoint);
          if (eq.legwear === "sheer_stockings_garter" && !lwActiveDeform) {
            drawShearRows(ctx, part.img, part.x, part.y, part.w, part.h, 1, transformLegPoint);
          } else {
            const lwSeam = eq.legwear === "sheer_stockings_garter" ? seamSheerPx : seamOpaquePx;
            drawDeformableGarment(ctx, part, "legwear", pk, transformLegPoint, 4, 16, lwSeam, 0.0, lwVMax);
          }
        }
      }
    }

    // 4c. Footwear (`gothic_boots`, `strap_heels`)
    if (eq.footwear && eq.footwear !== "none") {
      const fwParts = wardrobeAssets.items.footwear?.[eq.footwear];
      if (fwParts) {
        for (const part of Object.values(fwParts)) {
          drawSkinnedMesh(ctx, part.img, part.x, part.y, part.w, part.h, 3, 10, transformLegPoint, seamOpaquePx);
        }
      }
    }

    // 4d. Tops, Sleeves (with Multi-Layer Sleeve Tucking under Outerwear!), Bottoms & Outerwear
    const drawSlotItem = (slotId) => {
      const itemId = eq[slotId];
      if (!itemId || itemId === "none") return;
      const parts = wardrobeAssets.items[slotId]?.[itemId];
      if (!parts) return;
      for (const [partKey, part] of Object.entries(parts)) {
        let fn = transformTorsoBustPoint;
        let mCols = 10;
        let mRows = 12;
        let partVMax = 1.0;
        if (slotId === "bottom") {
          fn = transformSkirtPoint;
          mCols = 11;
          mRows = 11;
        } else if (partKey === "armL") {
          fn = transformArmL;
          mCols = 6;
          mRows = 18;
          if (slotId === "top" && occlusionPlan.tuckTopSleeves) {
            // `cropped_hoodie` keeps upper shoulder (`v <= 0.36`) above off-shoulder jacket/cardigan;
            // `burgundy_offshoulder` / `white_shirt_tied` sleeves tuck cleanly inside outer sleeves (`vMax = 0`).
            partVMax = itemId === "cropped_hoodie" ? 0.36 : 0.0;
          }
        } else if (partKey === "armR") {
          fn = transformArmR;
          mCols = 6;
          mRows = 18;
          if (slotId === "top" && occlusionPlan.tuckTopSleeves) {
            partVMax = itemId === "cropped_hoodie" ? 0.36 : 0.0;
          }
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
        drawDeformableGarment(ctx, part, slotId, partKey, fn, mCols, mRows, seamOpaquePx, 0.0, partVMax);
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
    const armLInFront = armLDeg + foreLDeg > 12;
    const armRInFront = armRDeg + foreRDeg < -12;
    const fgArmVMin = eq.top === "none" || eq.top === "silk_camisole" ? 0.28 : 0.16;
    if (anyBodyVisible && armLInFront && layerById.get("Body_UpperArm_L")?.visible !== false && sb.armL) {
      drawSkinnedMesh(ctx, sb.armL.img, sb.armL.x, sb.armL.y, sb.armL.w, sb.armL.h, 6, 16, transformArmL, seamOpaquePx, fgArmVMin, 1.0);
      const topArmL = eq.top !== "none" ? wardrobeAssets.items.top?.[eq.top]?.armL : null;
      if (topArmL && !occlusionPlan.tuckTopSleeves) {
        drawSkinnedMesh(ctx, topArmL.img, topArmL.x, topArmL.y, topArmL.w, topArmL.h, 5, 14, transformArmL, seamOpaquePx, 0.0, 1.0);
      }
      const outArmL = eq.outerwear !== "none" ? wardrobeAssets.items.outerwear?.[eq.outerwear]?.armL : null;
      if (outArmL) {
        drawSkinnedMesh(ctx, outArmL.img, outArmL.x, outArmL.y, outArmL.w, outArmL.h, 5, 14, transformArmL, seamOpaquePx, 0.15, 1.0);
      }
    }
    if (anyBodyVisible && armRInFront && layerById.get("Body_UpperArm_R")?.visible !== false && sb.armR) {
      drawSkinnedMesh(ctx, sb.armR.img, sb.armR.x, sb.armR.y, sb.armR.w, sb.armR.h, 6, 16, transformArmR, seamOpaquePx, fgArmVMin, 1.0);
      const topArmR = eq.top !== "none" ? wardrobeAssets.items.top?.[eq.top]?.armR : null;
      if (topArmR && !occlusionPlan.tuckTopSleeves) {
        drawSkinnedMesh(ctx, topArmR.img, topArmR.x, topArmR.y, topArmR.w, topArmR.h, 5, 14, transformArmR, seamOpaquePx, 0.0, 1.0);
      }
      const outArmR = eq.outerwear !== "none" ? wardrobeAssets.items.outerwear?.[eq.outerwear]?.armR : null;
      if (outArmR) {
        drawSkinnedMesh(ctx, outArmR.img, outArmR.x, outArmR.y, outArmR.w, outArmR.h, 5, 14, transformArmR, seamOpaquePx, 0.15, 1.0);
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

    if (activeEngineMode === "skeleton") {
      ctx.globalAlpha = 1.0;
      draw59BoneSkeletonOverlay(ctx, activeAngle3D, turntableYawDeg);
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
