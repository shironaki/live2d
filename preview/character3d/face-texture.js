import * as THREE from "../vendor/three.module.min.js";

/**
 * Dynamic 1024x1024 Anime Face Texture Painter for Ai's Sculpted 3D Head.
 *
 * Exact UV-to-3D Calibration (matches `buildHeadMesh` in `anatomy-meshes.js`):
 *   - Nose bridge center: uv.x = 0.500 (x = 512 px)
 *   - Viewer-left eye (EyeR, char -X): x = 394 px | Viewer-right eye (EyeL, char +X): x = 630 px
 *   - Eyebrows (y = 1.538 m): y = 523 px
 *   - Eyes     (y = 1.512 m): y = 628 px
 *   - Nose tip (y = 1.486 m): y = 733 px
 *   - Mouth    (y = 1.461 m): y = 833 px
 *   - Chin tip (y = 1.434 m): y = 942 px
 */

export const SKIN_BASE_HEX = "#fbe7df";
export const SKIN_BASE_COLOR = 0xfbe7df;

export class DynamicFaceTexture {
  constructor(options = {}) {
    this.size = options.size || 1024;
    if (options.canvas) {
      this.canvas = options.canvas;
    } else if (typeof document !== "undefined") {
      this.canvas = document.createElement("canvas");
      this.canvas.width = this.size;
      this.canvas.height = this.size;
    } else {
      this.canvas = null;
    }

    this.ctx = this.canvas ? this.canvas.getContext("2d") : null;
    this.texture = this.canvas ? new THREE.CanvasTexture(this.canvas) : null;
    if (this.texture) {
      this.texture.colorSpace = THREE.SRGBColorSpace;
      this.texture.minFilter = THREE.LinearMipmapLinearFilter;
      this.texture.magFilter = THREE.LinearFilter;
      this.texture.generateMipmaps = false;
    }

    this.lastSig = "";
    this.update({});
  }

  update(params = {}, force = false) {
    if (!this.ctx) return;

    const eyeLOpen = clamp(num(params.ParamEyeLOpen, 1), 0, 1.2);
    const eyeROpen = clamp(num(params.ParamEyeROpen, 1), 0, 1.2);
    const eyeSmileL = clamp(num(params.ParamEyeLSmile, 0), 0, 1);
    const eyeSmileR = clamp(num(params.ParamEyeRSmile, 0), 0, 1);
    const eyeBallX = clamp(num(params.ParamEyeBallX, 0), -1, 1);
    const eyeBallY = clamp(num(params.ParamEyeBallY, 0), -1, 1);
    const browLY = clamp(num(params.ParamBrowLY, 0), -1, 1);
    const browRY = clamp(num(params.ParamBrowRY, 0), -1, 1);
    const exprName = params._expression || "neutral";
    const defaultBrowAng =
      exprName === "angry" || exprName === "annoyed"
        ? -0.82
        : exprName === "sad" || exprName === "shy"
          ? 0.72
          : 0;
    const browLAngle = clamp(num(params.ParamBrowLAngle, defaultBrowAng), -1, 1);
    const browRAngle = clamp(num(params.ParamBrowRAngle, defaultBrowAng), -1, 1);
    const mouthOpen = clamp(num(params.ParamMouthOpenY, 0), 0, 1);
    const mouthForm = clamp(num(params.ParamMouthForm, 0.15), -1, 1);
    const cheek = clamp(num(params.ParamCheek, 0.12), 0, 1);
    const tear = clamp(num(params.ParamTear, exprName === "sad" ? 0.85 : 0), 0, 1);
    const breath = clamp(num(params.ParamBreath, 0), 0, 1);

    // Quantize signature so we only upload texture to GPU when facial parameters visibly change
    const sig = [
      eyeLOpen.toFixed(2),
      eyeROpen.toFixed(2),
      eyeSmileL.toFixed(2),
      eyeSmileR.toFixed(2),
      eyeBallX.toFixed(2),
      eyeBallY.toFixed(2),
      browLY.toFixed(2),
      browRY.toFixed(2),
      browLAngle.toFixed(2),
      browRAngle.toFixed(2),
      mouthOpen.toFixed(2),
      mouthForm.toFixed(2),
      cheek.toFixed(2),
      tear.toFixed(2),
      (Math.round(breath * 25) / 25).toFixed(2),
    ].join("|");

    if (!force && sig === this.lastSig) return;
    this.lastSig = sig;

    const ctx = this.ctx;
    const S = this.size;
    const sc = S / 1024;
    ctx.save();
    ctx.scale(sc, sc);

    // 1. Porcelain Warm Anime Skin Base + Forehead Hair-Fringe Shadow + Warm Jawline Blend
    const baseGrad = ctx.createLinearGradient(0, 260, 0, 980);
    baseGrad.addColorStop(0.0, "#edd0c7"); // subtle anime bangs shadow on upper forehead
    baseGrad.addColorStop(0.32, "#fae5dc");
    baseGrad.addColorStop(0.78, "#f9e2d9");
    baseGrad.addColorStop(1.0, "#f3d6cb"); // warm jawline blend into neck
    ctx.fillStyle = baseGrad;
    ctx.fillRect(0, 0, 1024, 1024);

    // Soft rosy subsurface warmth on cheeks, nose tip, and chin
    this._paintSoftGlow(ctx, 355, 695, 95, `rgba(248, 152, 156, ${(0.12 + cheek * 0.34).toFixed(3)})`);
    this._paintSoftGlow(ctx, 669, 695, 95, `rgba(248, 152, 156, ${(0.12 + cheek * 0.34).toFixed(3)})`);
    this._paintSoftGlow(ctx, 512, 735, 42, `rgba(246, 166, 162, ${(0.10 + cheek * 0.16).toFixed(3)})`);
    this._paintSoftGlow(ctx, 512, 928, 55, "rgba(244, 178, 170, 0.12)");

    // Cute diagonal anime blush hatch lines when shy/blushing (`cheek > 0.35`)
    if (cheek > 0.32) {
      const hatchAlpha = clamp((cheek - 0.32) * 0.65, 0, 0.45);
      ctx.strokeStyle = `rgba(228, 92, 112, ${hatchAlpha.toFixed(3)})`;
      ctx.lineWidth = 3.2;
      ctx.lineCap = "round";
      for (const cx of [348, 676]) {
        for (let i = -2; i <= 2; i++) {
          ctx.beginPath();
          ctx.moveTo(cx + i * 14 - 7, 704);
          ctx.lineTo(cx + i * 14 + 7, 686);
          ctx.stroke();
        }
      }
    }

    // 2. Delicate Anime 3D Nose Bridge & Nostril Accent Shadow (aligned with 3D nose tip at 512, 733)
    ctx.strokeStyle = "rgba(168, 110, 104, 0.52)";
    ctx.lineWidth = 3.0;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(508, 712);
    ctx.quadraticCurveTo(503, 731, 511, 739);
    ctx.stroke();
    // Crisp anime nose highlight dot
    ctx.fillStyle = "rgba(255, 250, 248, 0.78)";
    ctx.beginPath();
    ctx.ellipse(515, 726, 4.5, 7.5, -0.15, 0, Math.PI * 2);
    ctx.fill();

    // 3. Multi-Layer Crimson Anime Eyes (`EyeR` at x=392 viewer-left, `EyeL` at x=632 viewer-right)
    this._drawCrimsonAnimeEye(ctx, {
      cx: 392,
      cy: 636,
      isViewerLeft: true,
      open: eyeROpen,
      smile: eyeSmileR,
      gazeX: eyeBallX,
      gazeY: eyeBallY,
      tear,
      breath,
    });
    this._drawCrimsonAnimeEye(ctx, {
      cx: 632,
      cy: 636,
      isViewerLeft: false,
      open: eyeLOpen,
      smile: eyeSmileL,
      gazeX: eyeBallX,
      gazeY: eyeBallY,
      tear,
      breath,
    });

    // 4. Expressive Anime Eyebrows (`BrowR` viewer-left x=390, `BrowL` viewer-right x=634)
    this._drawAnimeBrow(ctx, {
      cx: 390,
      cy: 518,
      isViewerLeft: true,
      browY: browRY,
      browAngle: browRAngle,
    });
    this._drawAnimeBrow(ctx, {
      cx: 634,
      cy: 518,
      isViewerLeft: false,
      browY: browLY,
      browAngle: browLAngle,
    });

    // 5. Lip-Synced Anime Mouth + Glossy Lip Tint (aligned with 3D lips at 512, 833)
    this._drawAnimeMouth(ctx, {
      cx: 512,
      cy: 833,
      open: mouthOpen,
      form: mouthForm,
    });

    ctx.restore();
    if (this.texture) {
      this.texture.needsUpdate = true;
    }
  }

  _paintSoftGlow(ctx, cx, cy, r, rgbaColor) {
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    g.addColorStop(0, rgbaColor);
    g.addColorStop(1, "rgba(251, 231, 223, 0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
  }

  _drawCrimsonAnimeEye(ctx, { cx, cy, isViewerLeft, open, smile, gazeX, gazeY, tear, breath }) {
    const dir = isViewerLeft ? -1 : 1; // outer corner direction
    const wHalf = 84;
    const hMax = 68;

    // Closed / Happy-Curved-Arc Eye (`open < 0.14`)
    if (open < 0.14) {
      const archSign = smile > 0.35 ? -1 : 1; // happy ^ arch vs peaceful v closed lash
      ctx.strokeStyle = "#241722";
      ctx.lineWidth = 7.5;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(cx - wHalf * 0.88, cy + archSign * 4);
      ctx.quadraticCurveTo(cx, cy + archSign * (smile > 0.35 ? -22 : 16), cx + wHalf * 0.92, cy + archSign * 6);
      ctx.stroke();

      // Delicate outer eyelash flicks
      ctx.lineWidth = 4.2;
      ctx.beginPath();
      ctx.moveTo(cx + dir * wHalf * 0.82, cy + 3);
      ctx.lineTo(cx + dir * (wHalf * 1.04), cy - 8);
      ctx.stroke();
      return;
    }

    const openRatio = clamp(open, 0.14, 1.15);
    const hTop = hMax * openRatio * (1 - smile * 0.22);
    const hBot = hMax * 0.78 * openRatio * (1 - smile * 0.38);

    ctx.save();

    // Subtle upper eyelid fold line (double-eyelid anime detail)
    ctx.strokeStyle = "rgba(122, 78, 82, 0.52)";
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(cx - wHalf * 0.78, cy - hTop * 0.62 - 12);
    ctx.quadraticCurveTo(cx + dir * 6, cy - hTop * 1.15 - 14, cx + wHalf * 0.84, cy - hTop * 0.52 - 10);
    ctx.stroke();

    // Clipping almond contour of the eye
    ctx.beginPath();
    ctx.moveTo(cx - wHalf, cy + 4);
    ctx.bezierCurveTo(
      cx - wHalf * 0.58,
      cy - hTop * 1.16,
      cx + wHalf * 0.58,
      cy - hTop * 1.16,
      cx + wHalf,
      cy + (isViewerLeft ? 4 : 2)
    );
    ctx.bezierCurveTo(
      cx + wHalf * 0.55,
      cy + hBot * 1.05,
      cx - wHalf * 0.55,
      cy + hBot * 1.05,
      cx - wHalf,
      cy + 4
    );
    ctx.closePath();

    // Sclera white + soft upper lash drop-shadow inside eye
    ctx.fillStyle = "#fcf8fa";
    ctx.fill();
    ctx.clip();

    const sclGrad = ctx.createLinearGradient(cx, cy - hTop, cx, cy + hBot * 0.3);
    sclGrad.addColorStop(0, "rgba(148, 128, 152, 0.42)");
    sclGrad.addColorStop(0.45, "rgba(252, 248, 250, 0)");
    ctx.fillStyle = sclGrad;
    ctx.fillRect(cx - wHalf - 4, cy - hTop - 6, wHalf * 2 + 8, hTop + hBot + 12);

    // Rich Multi-Layer Glowing Crimson Iris (tracks `gazeX`, `gazeY`)
    const ix = cx + gazeX * 22;
    const iy = cy - gazeY * 15 + 2;
    const irx = 52;
    const iry = 58;

    // Dark burgundy outer limbal ring
    const irisGrad = ctx.createRadialGradient(ix, iy + 10, 4, ix, iy, iry);
    irisGrad.addColorStop(0.0, "#ff4d6d");
    irisGrad.addColorStop(0.42, "#d91e41");
    irisGrad.addColorStop(0.76, "#7b0d26");
    irisGrad.addColorStop(0.95, "#330615");
    irisGrad.addColorStop(1.0, "#1c040d");
    ctx.fillStyle = irisGrad;
    ctx.beginPath();
    ctx.ellipse(ix, iy, irx, iry, 0, 0, Math.PI * 2);
    ctx.fill();

    // Upper iris shadow dome (deep ruby depth)
    const upperDome = ctx.createLinearGradient(ix, iy - iry, ix, iy + iry * 0.55);
    upperDome.addColorStop(0, "rgba(26, 4, 16, 0.82)");
    upperDome.addColorStop(0.55, "rgba(74, 10, 28, 0.25)");
    upperDome.addColorStop(1, "rgba(255, 92, 124, 0.35)");
    ctx.fillStyle = upperDome;
    ctx.beginPath();
    ctx.ellipse(ix, iy, irx - 2, iry - 2, 0, 0, Math.PI * 2);
    ctx.fill();

    // Glowing lower ruby crescent rim inside iris
    ctx.strokeStyle = "rgba(255, 132, 158, 0.78)";
    ctx.lineWidth = 4.5;
    ctx.beginPath();
    ctx.ellipse(ix, iy + 3, irx * 0.74, iry * 0.72, 0, Math.PI * 0.15, Math.PI * 0.85);
    ctx.stroke();

    // Radial crystalline iris fibers
    ctx.strokeStyle = "rgba(255, 168, 186, 0.28)";
    ctx.lineWidth = 1.6;
    for (let a = 0; a < 18; a++) {
      const ang = (a / 18) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(ix + Math.cos(ang) * 14, iy + Math.sin(ang) * 16);
      ctx.lineTo(ix + Math.cos(ang) * (irx - 5), iy + Math.sin(ang) * (iry - 5));
      ctx.stroke();
    }

    // Breathing dark velvet pupil + ruby core dot
    const pupilPulse = 1 + breath * 0.06;
    ctx.fillStyle = "#18040e";
    ctx.beginPath();
    ctx.ellipse(ix, iy + 1, 14.5 * pupilPulse, 17.5 * pupilPulse, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "rgba(255, 92, 128, 0.55)";
    ctx.beginPath();
    ctx.arc(ix, iy + 5, 5.5, 0, Math.PI * 2);
    ctx.fill();

    // Signature Dual Specular Anime Catchlights!
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.ellipse(ix - 15, iy - 16, 11.5, 8.8, -0.35, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "rgba(255, 255, 255, 0.92)";
    ctx.beginPath();
    ctx.arc(ix + 16, iy + 14, 5.2, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "rgba(255, 225, 238, 0.75)";
    ctx.beginPath();
    ctx.arc(ix - 21, iy - 3, 3.2, 0, Math.PI * 2);
    ctx.fill();

    // Shimmering tear meniscus when sad (`tear > 0.05`)
    if (tear > 0.05) {
      ctx.fillStyle = `rgba(195, 238, 255, ${(tear * 0.78).toFixed(3)})`;
      ctx.beginPath();
      ctx.ellipse(cx, cy + hBot * 0.82, wHalf * 0.72, 7.5 * tear + 2, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore(); // remove clip

    // Thick Sculpted Upper Eyelash Wing (rich obsidian-plum ink)
    ctx.fillStyle = "#1d111c";
    ctx.beginPath();
    ctx.moveTo(cx - wHalf - 4, cy + 5);
    ctx.bezierCurveTo(
      cx - wHalf * 0.60,
      cy - hTop * 1.28 - 6,
      cx + wHalf * 0.62,
      cy - hTop * 1.28 - 6,
      cx + wHalf + 5,
      cy + 4
    );
    // Outer winged lash tip
    ctx.lineTo(cx + dir * (wHalf + 15), cy - 9);
    ctx.bezierCurveTo(
      cx + wHalf * 0.58,
      cy - hTop * 1.06,
      cx - wHalf * 0.58,
      cy - hTop * 1.06,
      cx - wHalf - 2,
      cy + 6
    );
    ctx.closePath();
    ctx.fill();

    // Delicate Lower Lash Line + 3 Outer Lash Spikes
    ctx.strokeStyle = "rgba(56, 32, 44, 0.78)";
    ctx.lineWidth = 3.0;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(cx - wHalf * 0.68, cy + hBot * 0.78);
    ctx.quadraticCurveTo(cx, cy + hBot * 1.04, cx + wHalf * 0.74, cy + hBot * 0.76);
    ctx.stroke();

    for (let k = 0; k < 3; k++) {
      const lx = cx + dir * (wHalf * (0.42 + k * 0.20));
      const ly = cy + hBot * (0.88 - k * 0.12);
      ctx.beginPath();
      ctx.moveTo(lx, ly);
      ctx.lineTo(lx + dir * 6, ly + 8);
      ctx.stroke();
    }
  }

  _drawAnimeBrow(ctx, { cx, cy, isViewerLeft, browY, browAngle }) {
    // Inner end (toward nose bridge x=512) vs Outer end (toward temple):
    // browAngle < 0 = angry V-scowl (inner end DOWN +y, outer end UP -y)
    // browAngle > 0 = sad/worried (inner end UP -y, outer end DOWN +y)
    const innerDir = isViewerLeft ? 1 : -1; // +1 means inner nose side is at cx + innerDir * len
    const halfLen = 56;
    const baseLift = -browY * 22;
    const tilt = browAngle * 20;

    const innerX = cx + innerDir * halfLen;
    const innerY = cy + baseLift - tilt; // angry (<0) -> innerY increases (drops down)!
    const outerX = cx - innerDir * halfLen;
    const outerY = cy + baseLift + tilt * 0.85;
    const midX = cx + innerDir * 6;
    const midY = cy + baseLift - 11 - Math.max(0, browY) * 6;

    ctx.strokeStyle = "#261826";
    ctx.lineWidth = 7.2;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(innerX, innerY);
    ctx.quadraticCurveTo(midX, midY, outerX, outerY);
    ctx.stroke();
  }

  _drawAnimeMouth(ctx, { cx, cy, open, form }) {
    const halfW = 34 + form * 9;
    const cornerY = cy - form * 10; // form > 0 = happy upturned corners; form < 0 = pout/frown

    // Soft upper & lower glossy anime lip tint
    this._paintSoftGlow(ctx, cx, cy - 3, 28, "rgba(242, 148, 158, 0.34)");
    this._paintSoftGlow(ctx, cx, cy + 8 + open * 16, 26, "rgba(240, 138, 152, 0.38)");

    if (open < 0.06) {
      // Closed expressive anime smile / neutral / pout line with subtle center cupid's bow
      ctx.strokeStyle = "#7d3b47";
      ctx.lineWidth = 4.2;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(cx - halfW, cornerY);
      ctx.quadraticCurveTo(cx - halfW * 0.4, cy + 4, cx, cy + 1.5);
      ctx.quadraticCurveTo(cx + halfW * 0.4, cy + 4, cx + halfW, cornerY);
      ctx.stroke();

      // Tiny lower lip specular highlight
      ctx.fillStyle = "rgba(255, 245, 247, 0.65)";
      ctx.beginPath();
      ctx.ellipse(cx, cy + 11, 10, 3.2, 0, 0, Math.PI * 2);
      ctx.fill();
      return;
    }

    // Open Vowel / Laughing / Surprised Mouth Cavity
    const hOpen = 6 + open * 38;
    const wOpen = halfW * (0.72 + Math.max(0, form) * 0.25 + open * 0.12);

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(cx - wOpen, cornerY);
    ctx.quadraticCurveTo(cx, cy - hOpen * 0.32, cx + wOpen, cornerY);
    ctx.bezierCurveTo(
      cx + wOpen * 0.78,
      cy + hOpen * 1.18,
      cx - wOpen * 0.78,
      cy + hOpen * 1.18,
      cx - wOpen,
      cornerY
    );
    ctx.closePath();

    // Deep warm oral cavity
    ctx.fillStyle = "#5e1d2f";
    ctx.fill();
    ctx.clip();

    // Cute pink rounded tongue at bottom of mouth
    ctx.fillStyle = "#e86f88";
    ctx.beginPath();
    ctx.ellipse(cx, cy + hOpen * 0.82, wOpen * 0.68, hOpen * 0.58, 0, 0, Math.PI * 2);
    ctx.fill();

    // Subtle pearly upper teeth row
    if (open > 0.14) {
      ctx.fillStyle = "#fff9fb";
      ctx.fillRect(cx - wOpen * 0.65, cy - hOpen * 0.35, wOpen * 1.30, hOpen * 0.36);
    }

    ctx.restore();

    // Crisp lip outline around open mouth
    ctx.strokeStyle = "#6e2e3b";
    ctx.lineWidth = 3.6;
    ctx.beginPath();
    ctx.moveTo(cx - wOpen, cornerY);
    ctx.quadraticCurveTo(cx, cy - hOpen * 0.32, cx + wOpen, cornerY);
    ctx.bezierCurveTo(
      cx + wOpen * 0.78,
      cy + hOpen * 1.18,
      cx - wOpen * 0.78,
      cy + hOpen * 1.18,
      cx - wOpen,
      cornerY
    );
    ctx.stroke();
  }
}

function num(v, fallback) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}
