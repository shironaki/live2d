import * as THREE from "../vendor/three.module.min.js";

/**
 * Shared 3D Female Anatomical Surface Math, Smooth Skin-Weight Evaluators, and Toon Ramp Utilities.
 *
 * Used by BOTH `anatomy-meshes.js` and `wardrobe-3d.js` so every 360° garment conforms
 * mathematically to Ai's exact sculpted 3D body with zero poke-through from any camera angle.
 */

export function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

export function smoothstep(e0, e1, x) {
  const t = clamp((x - e0) / (e1 - e0 || 1e-6), 0, 1);
  return t * t * (3 - 2 * t);
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

/**
 * Smooth 1D Catmull-Rom interpolation across control knots [[v, ...vals], ...]
 */
export function sampleProfileSpline(knots, v) {
  const vc = clamp(v, knots[0][0], knots[knots.length - 1][0]);
  let i = 0;
  while (i < knots.length - 2 && vc > knots[i + 1][0]) i++;

  const k0 = knots[Math.max(0, i - 1)];
  const k1 = knots[i];
  const k2 = knots[i + 1];
  const k3 = knots[Math.min(knots.length - 1, i + 2)];

  const span = Math.max(1e-6, k2[0] - k1[0]);
  const t = clamp((vc - k1[0]) / span, 0, 1);
  const t2 = t * t;
  const t3 = t2 * t;

  const out = new Array(k1.length - 1);
  for (let c = 1; c < k1.length; c++) {
    const p0 = k0[c];
    const p1 = k1[c];
    const p2 = k2[c];
    const p3 = k3[c];
    out[c - 1] =
      0.5 *
      (2 * p1 +
        (-p0 + p2) * t +
        (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
        (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
  }
  return out;
}

/**
 * Canonical 7.5-Head Ideal Anime Female Torso + Neck Spline Knots:
 * [ v, y, rx, rzFront, rzBack, cz ]
 *   v = 0.00: Bikini / groin saddle (y = 0.812)
 *   v = 1.00: Upper neck inside skull base (y = 1.456)
 */
const TORSO_KNOTS = [
  // v,     y,     rx,    rzFront, rzBack,  cz
  [0.00, 0.812, 0.026, 0.046, 0.056, -0.004], // Bikini saddle center
  [0.05, 0.832, 0.136, 0.072, 0.104, -0.006], // Lower hip / sub-glute arch
  [0.12, 0.875, 0.170, 0.084, 0.114, -0.008], // Fullest hip & glute level (34.0 cm wide)
  [0.21, 0.935, 0.158, 0.082, 0.094, -0.005], // Iliac crest / high hip curve
  [0.32, 1.010, 0.112, 0.074, 0.070, -0.002], // Lower waist / navel level
  [0.39, 1.055, 0.103, 0.071, 0.068, 0.000],  // Narrowest hourglass waist (20.6 cm wide!)
  [0.49, 1.125, 0.116, 0.079, 0.076, 0.002],  // Lower ribcage taper
  [0.56, 1.168, 0.125, 0.083, 0.081, 0.003],  // Inframammary / underbust level
  [0.65, 1.225, 0.133, 0.086, 0.085, 0.003],  // Mid-chest / bust ribcage base
  [0.74, 1.288, 0.140, 0.081, 0.082, 0.001],  // Upper chest / axillary fold
  [0.82, 1.342, 0.150, 0.070, 0.074, -0.003], // Clavicle / shoulder lateral flare
  [0.87, 1.368, 0.092, 0.054, 0.058, -0.004], // Trapezius shoulder-to-neck slope
  [0.91, 1.390, 0.045, 0.044, 0.046, -0.003], // Neck base
  [0.96, 1.425, 0.042, 0.042, 0.044, 0.002],  // Slender mid-neck
  [1.00, 1.458, 0.041, 0.041, 0.043, 0.007],  // Neck crown tucked into head
];

/**
 * Evaluate exact 3D point on Ai's sculpted torso/neck/pelvis surface ( plus optional garment shell offset ).
 *
 * @param {number} v       Vertical parameter in [0, 1]
 * @param {number} theta   Azimuth in [0, 2*PI): 0 = +Z front, PI/2 = +X left, PI = -Z back, 3PI/2 = -X right
 * @param {object} opts
 *   - offset: radial garment shell offset in meters (default 0)
 *   - cupBridge: [0..1] 0 = bare/lingerie true cleavage valley; 0.75 = knit top stretched across cleavage
 *   - bustScale: multiplier on 3D breast projection (default 1.0)
 */
export function evalTorsoPoint(v, theta, opts = {}) {
  const offset = opts.offset || 0;
  const cupBridge = opts.cupBridge || 0;
  const bustScale = opts.bustScale !== undefined ? opts.bustScale : 1.0;

  let [y, rx, rzFront, rzBack, cz] = sampleProfileSpline(TORSO_KNOTS, v);

  const nx = Math.sin(theta); // +1 = character's left (+X), -1 = character's right (-X)
  const nz = Math.cos(theta); // +1 = front (+Z), -1 = back (-Z)

  // High-leg bikini / hip-socket arch near v = 0..0.09 so thighs join seamlessly without a flat shelf
  const groinArch = (1 - smoothstep(0.0, 0.10, v)) * (nx * nx);
  y += groinArch * 0.036;

  // Super-elliptical feminine cross-section (slightly squarer ribcage/hips than a plain circle)
  const rzBase = nz >= 0 ? lerp(rzBack, rzFront, smoothstep(-0.15, 0.35, nz)) : lerp(rzFront, rzBack, smoothstep(0.15, -0.35, nz));

  let x = rx * nx;
  let z = cz + rzBase * nz;

  // --- 1. Sculpted 3D Teardrop Breasts (Front +Z, y = 1.155 .. 1.315) ---
  if (nz > -0.08 && y > 1.14 && y < 1.33 && bustScale > 0) {
    // Natural gravity teardrop vertical asymmetry: steeper crisp underbust crease, gentle upper-pole slope
    const dy = y - 1.212;
    const sigmaY = dy < 0 ? 0.044 : 0.072;
    const envY = Math.exp(-(dy * dy) / (2 * sigmaY * sigmaY));
    const frontMask = smoothstep(-0.05, 0.32, nz);

    // Dual breast mounds centered around nx = ±0.49 (x ≈ ±0.068 m)
    const dL = (nx - 0.48) / 0.34;
    const dR = (nx + 0.48) / 0.34;
    const moundL = Math.exp(-0.5 * dL * dL);
    const moundR = Math.exp(-0.5 * dR * dR);
    let dualMound = moundL + moundR;

    // Optional garment tension bridge across sternum cleavage (`cupBridge > 0` for sweaters/shirts/hoodies)
    if (cupBridge > 0) {
      const centerBridge = Math.exp(-0.5 * (nx / 0.36) ** 2) * 0.92;
      dualMound = Math.max(dualMound, centerBridge * cupBridge);
    }

    // Subtle teardrop gravity droop at the apex
    const proj = 0.072 * bustScale * envY * dualMound * frontMask;
    z += proj;
    x += nx * proj * 0.18; // natural slight lateral fullness
    y -= proj * 0.11;      // gentle natural gravity fullness

    // Subtle inframammary crease definition when bare or in bralette
    if (cupBridge < 0.35) {
      const crease = Math.exp(-(((y - 1.160) / 0.011) ** 2)) * (moundL + moundR) * frontMask * (1 - cupBridge * 2);
      z -= crease * 0.005;
    }
  }

  // --- 2. Clavicle Ridge & Suprasternal Hollow (y = 1.335 .. 1.375, front +Z) ---
  if (nz > 0.2 && y > 1.32 && y < 1.385) {
    const clavY = Math.exp(-(((y - 1.352) / 0.012) ** 2)) * smoothstep(0.2, 0.7, nz);
    const sternalHollow = Math.exp(-((nx / 0.16) ** 2));
    const clavBone = smoothstep(0.14, 0.35, Math.abs(nx)) * (1 - smoothstep(0.68, 0.92, Math.abs(nx)));
    z += clavY * (clavBone * 0.0045 - sternalHollow * 0.0055);
  }

  // --- 3. Toned Abdomen Linea Alba + Sculpted Navel (Front +Z, y = 0.95 .. 1.14) ---
  if (nz > 0.35 && y > 0.93 && y < 1.15 && cupBridge < 0.4) {
    const abMask = smoothstep(0.35, 0.85, nz) * (1 - cupBridge * 2.2);
    // Gentle linea alba vertical groove
    const linea = Math.exp(-((nx / 0.11) ** 2)) * smoothstep(0.97, 1.03, y) * (1 - smoothstep(1.10, 1.15, y));
    z -= linea * 0.0028 * abMask;
    // Delicate oval anime navel at y = 1.004
    const navel =
      Math.exp(-(((y - 1.004) / 0.009) ** 2) -((nx / 0.055) ** 2)) * abMask;
    z -= navel * 0.0055;
  }

  // --- 4. Sculpted 3D Glutes + Gluteal Fold + Spinal Groove (Back -Z) ---
  if (nz < 0.05) {
    const backMask = smoothstep(0.02, -0.35, nz);

    // Erector spinae twin soft muscles + central spinal furrow (y = 0.94 .. 1.34)
    if (y > 0.93 && y < 1.35) {
      const spineEnv = smoothstep(0.93, 0.99, y) * (1 - smoothstep(1.29, 1.35, y));
      const furrow = Math.exp(-((nx / 0.10) ** 2));
      z += furrow * 0.0055 * spineEnv * backMask * (1 - cupBridge * 0.7); // +z indents inward from -z back!
    }

    // Twin rounded 3D glute mounds (y = 0.815 .. 0.945)
    if (y > 0.805 && y < 0.965) {
      const dyG = y - 0.872;
      const sigG = dyG < 0 ? 0.036 : 0.052;
      const gluteEnvY = Math.exp(-(dyG * dyG) / (2 * sigG * sigG));
      const gL = Math.exp(-0.5 * ((nx - 0.42) / 0.34) ** 2);
      const gR = Math.exp(-0.5 * ((nx + 0.42) / 0.34) ** 2);
      let gluteMound = gL + gR;

      // Central intergluteal cleft (softened when wearing bottoms via cupBridge)
      const cleftDepth = (1 - cupBridge * 0.75) * Math.exp(-((nx / 0.11) ** 2)) * 0.012 * gluteEnvY;
      z -= (gluteMound * 0.028 * gluteEnvY - cleftDepth) * backMask;

      // Crisp sub-gluteal crease at y = 0.822
      const subGlute = Math.exp(-(((y - 0.822) / 0.011) ** 2)) * gluteMound * backMask * (1 - cupBridge * 0.5);
      z += subGlute * 0.0065;
    }
  }

  // --- 5. Radial Garment Shell Offset along Outward Horizontal Normal ---
  if (offset !== 0) {
    const rHoriz = Math.hypot(x, z - cz) || 1e-5;
    x += (x / rHoriz) * offset;
    z += ((z - cz) / rHoriz) * offset;
  }

  // Compute BustL / BustR influence weights for soft-body physics!
  let wBustL = 0;
  let wBustR = 0;
  if (nz > 0.02 && y > 1.145 && y < 1.315) {
    const bEnv = Math.exp(-(((y - 1.212) / 0.056) ** 2)) * smoothstep(0.02, 0.38, nz);
    wBustL = clamp(bEnv * Math.exp(-0.5 * ((nx - 0.48) / 0.38) ** 2) * 0.92, 0, 0.90);
    wBustR = clamp(bEnv * Math.exp(-0.5 * ((nx + 0.48) / 0.38) ** 2) * 0.92, 0, 0.90);
  }

  return { x, y, z, nx, nz, wBustL, wBustR };
}

/**
 * Compute 4-bone skin indices & normalized weights for any point on the Torso/Neck/Pelvis.
 */
export function computeTorsoSkinWeights(rig, pos, wBustL = 0, wBustR = 0) {
  const bi = rig.boneIndex;
  const y = pos.y;
  const x = pos.x;

  // Axial spine weights by height y
  let wHips = 0;
  let wSpine = 0;
  let wChest = 0;
  let wUpperChest = 0;
  let wNeck = 0;
  let wHead = 0;

  if (y < 0.95) {
    const t = smoothstep(0.88, 0.98, y);
    wHips = 1 - t;
    wSpine = t;
  } else if (y < 1.10) {
    const t = smoothstep(0.95, 1.10, y);
    wHips = (1 - t) * 0.25;
    wSpine = 1 - wHips - t * 0.35;
    wChest = t * 0.35;
  } else if (y < 1.24) {
    const t = smoothstep(1.10, 1.24, y);
    wSpine = (1 - t) * 0.65;
    wChest = 1 - wSpine - t * 0.20;
    wUpperChest = t * 0.20;
  } else if (y < 1.355) {
    const t = smoothstep(1.24, 1.355, y);
    wChest = (1 - t) * 0.80;
    wUpperChest = 1 - wChest;
  } else if (y < 1.430) {
    const t = smoothstep(1.355, 1.430, y);
    wUpperChest = 1 - t;
    wNeck = t;
  } else {
    const t = smoothstep(1.430, 1.460, y);
    wNeck = 1 - t * 0.75;
    wHead = t * 0.75;
  }

  const pairs = [
    [bi.Hips, wHips],
    [bi.Spine, wSpine],
    [bi.Chest, wChest],
    [bi.UpperChest, wUpperChest],
    [bi.Neck, wNeck],
    [bi.Head, wHead],
  ];

  // Blend lateral hip/groin saddle smoothly with UpperLegL / UpperLegR so leg stride never tears or creases!
  if (y < 0.885 && Math.abs(x) > 0.025) {
    const legBlend = (1 - smoothstep(0.815, 0.885, y)) * smoothstep(0.025, 0.115, Math.abs(x)) * 0.42;
    const legIdx = x >= 0 ? bi.UpperLegL : bi.UpperLegR;
    for (const p of pairs) p[1] *= 1 - legBlend;
    pairs.push([legIdx, legBlend]);
  }

  // Blend lateral shoulder slope with ClavicleL / ClavicleR
  if (y > 1.275 && y < 1.380 && Math.abs(x) > 0.085) {
    const clavBlend =
      smoothstep(0.085, 0.150, Math.abs(x)) *
      smoothstep(1.275, 1.325, y) *
      (1 - smoothstep(1.360, 1.385, y)) *
      0.45;
    const clavIdx = x >= 0 ? bi.ClavicleL : bi.ClavicleR;
    for (const p of pairs) p[1] *= 1 - clavBlend;
    pairs.push([clavIdx, clavBlend]);
  }

  // Blend soft-body BustL / BustR springs!
  const bustTotal = clamp(wBustL + wBustR, 0, 0.88);
  if (bustTotal > 0.005) {
    for (const p of pairs) p[1] *= 1 - bustTotal;
    if (wBustL > 0.002) pairs.push([bi.BustL, wBustL]);
    if (wBustR > 0.002) pairs.push([bi.BustR, wBustR]);
  }

  return packTop4Weights(pairs);
}

/**
 * Keep top 4 bone weights and normalize to exact sum = 1.0.
 */
export function packTop4Weights(pairs) {
  pairs.sort((a, b) => b[1] - a[1]);
  const idx = [0, 0, 0, 0];
  const w = [0, 0, 0, 0];
  let sum = 0;
  for (let i = 0; i < 4 && i < pairs.length; i++) {
    if (pairs[i][1] > 1e-5) {
      idx[i] = pairs[i][0];
      w[i] = pairs[i][1];
      sum += pairs[i][1];
    }
  }
  if (sum <= 1e-6) {
    w[0] = 1;
  } else {
    for (let i = 0; i < 4; i++) w[i] /= sum;
  }
  return { idx, w };
}

/**
 * Canonical Leg Profile Spline Knots (from Hip socket t=0 at y=0.878 down to Ankle t=1 at y=0.088):
 * [ t, y, cxAbs, cz, rx, rzFront, rzBack ]
 */
const LEG_KNOTS = [
  [0.00, 0.878, 0.088, -0.004, 0.082, 0.082, 0.092], // Hip socket top (tucked cleanly inside pelvis arch!)
  [0.08, 0.822, 0.089, -0.003, 0.086, 0.085, 0.094], // Full upper thigh + hamstring
  [0.22, 0.715, 0.085, 0.002, 0.077, 0.078, 0.080],  // Mid-upper thigh feminine curve
  [0.38, 0.585, 0.080, 0.003, 0.063, 0.064, 0.065],  // Lower thigh taper above knee
  [0.51, 0.468, 0.078, -0.002, 0.051, 0.053, 0.051], // Knee joint (y = 0.468)
  [0.58, 0.412, 0.078, -0.006, 0.050, 0.048, 0.054], // Below knee / upper shin
  [0.68, 0.335, 0.079, -0.010, 0.056, 0.049, 0.064], // Graceful gastrocnemius calf peak!
  [0.82, 0.215, 0.078, -0.011, 0.043, 0.041, 0.047], // Tapering lower calf
  [0.94, 0.120, 0.078, -0.012, 0.034, 0.036, 0.039], // Slender Achilles / above ankle
  [1.00, 0.086, 0.078, -0.012, 0.036, 0.039, 0.041], // Malleolus ankle joint
];

/**
 * Evaluate exact 3D point on Left (`side = +1`) or Right (`side = -1`) Leg for `t in [0, 1]`.
 */
export function evalLegPoint(side, t, theta, offset = 0) {
  const [y, cxAbs, cz, rx, rzFront, rzBack] = sampleProfileSpline(LEG_KNOTS, t);
  const nx = Math.sin(theta);
  const nz = Math.cos(theta);
  const rz = nz >= 0 ? lerp(rzBack, rzFront, smoothstep(-0.2, 0.3, nz)) : lerp(rzFront, rzBack, smoothstep(0.2, -0.3, nz));

  // Subtle sculpted patella kneecap at t ≈ 0.51, front +Z
  let kneecap = 0;
  if (nz > 0.35 && t > 0.45 && t < 0.56) {
    kneecap = Math.exp(-(((t - 0.505) / 0.028) ** 2) -((nx / 0.45) ** 2)) * smoothstep(0.35, 0.85, nz) * 0.0055;
  }

  // Subtle inner thigh softness so thighs have a graceful anime silhouette
  const innerSide = side * nx < 0 ? Math.abs(nx) : 0;
  const innerSoft = innerSide * Math.exp(-(((t - 0.14) / 0.12) ** 2)) * 0.004;

  const localX = (rx + innerSoft + offset) * nx;
  const localZ = (rz + kneecap + offset) * nz;

  return {
    x: side * cxAbs + localX,
    y,
    z: cz + localZ,
    nx,
    nz,
  };
}

export function computeLegSkinWeights(rig, side, t) {
  const bi = rig.boneIndex;
  const hipIdx = bi.Hips;
  const upperIdx = side > 0 ? bi.UpperLegL : bi.UpperLegR;
  const lowerIdx = side > 0 ? bi.LowerLegL : bi.LowerLegR;
  const footIdx = side > 0 ? bi.FootL : bi.FootR;

  let wHip = 0;
  let wUp = 0;
  let wLow = 0;
  let wFoot = 0;

  if (t < 0.09) {
    const s = smoothstep(0.0, 0.09, t);
    wHip = (1 - s) * 0.48;
    wUp = 1 - wHip;
  } else if (t < 0.45) {
    wUp = 1;
  } else if (t < 0.57) {
    const s = smoothstep(0.45, 0.57, t);
    wUp = 1 - s;
    wLow = s;
  } else if (t < 0.94) {
    wLow = 1;
  } else {
    const s = smoothstep(0.94, 1.0, t);
    wLow = 1 - s * 0.45;
    wFoot = s * 0.45;
  }

  return packTop4Weights([
    [hipIdx, wHip],
    [upperIdx, wUp],
    [lowerIdx, wLow],
    [footIdx, wFoot],
  ]);
}

/**
 * Canonical Arm Profile Spline Knots along bind-pose ±X from Shoulder Cap (`t=0`, |x|=0.122) to Wrist (`t=1`, |x|=0.608):
 * [ t, xAbs, cy, cz, ry, rz ]
 */
const ARM_KNOTS = [
  [0.00, 0.122, 1.338, -0.003, 0.048, 0.052], // Deltoid root inside torso shoulder
  [0.09, 0.162, 1.335, -0.003, 0.044, 0.046], // Rounded deltoid cap
  [0.24, 0.245, 1.334, -0.004, 0.036, 0.037], // Slender feminine upper arm (bicep/tricep)
  [0.44, 0.355, 1.334, -0.005, 0.032, 0.034], // Above elbow taper
  [0.51, 0.390, 1.334, -0.006, 0.030, 0.033], // Elbow joint (|x| = 0.390)
  [0.61, 0.440, 1.334, -0.004, 0.032, 0.034], // Graceful upper forearm swell
  [0.82, 0.535, 1.334, 0.000, 0.024, 0.027],  // Tapering lower forearm
  [0.95, 0.592, 1.334, 0.003, 0.019, 0.025],  // Slender wrist approach
  [1.00, 0.608, 1.334, 0.004, 0.017, 0.026],  // Wrist joint (`HandL` / `HandR`, |x| = 0.608)
];

export function evalArmPoint(side, t, phi, offset = 0) {
  const [xAbs, cy, cz, ry, rz] = sampleProfileSpline(ARM_KNOTS, t);
  const ny = Math.sin(phi); // +1 = dorsal (+Y top of arm), -1 = ventral (-Y underside/palm side)
  const nz = Math.cos(phi); // +1 = radial (+Z thumb/front side), -1 = ulnar (-Z pinky/back side)

  // Subtle olecranon elbow tip at back (-Z) when t ≈ 0.51
  let elbowTip = 0;
  if (nz < -0.3 && t > 0.46 && t < 0.56) {
    elbowTip = Math.exp(-(((t - 0.51) / 0.025) ** 2)) * smoothstep(-0.3, -0.85, nz) * 0.004;
  }

  return {
    x: side * xAbs,
    y: cy + (ry + offset) * ny,
    z: cz + (rz + elbowTip + offset) * nz,
    ny,
    nz,
  };
}

export function computeArmSkinWeights(rig, side, t) {
  const bi = rig.boneIndex;
  const chestIdx = bi.UpperChest;
  const clavIdx = side > 0 ? bi.ClavicleL : bi.ClavicleR;
  const upperIdx = side > 0 ? bi.UpperArmL : bi.UpperArmR;
  const foreIdx = side > 0 ? bi.ForearmL : bi.ForearmR;
  const handIdx = side > 0 ? bi.HandL : bi.HandR;

  let wChest = 0;
  let wClav = 0;
  let wUp = 0;
  let wFore = 0;
  let wHand = 0;

  if (t < 0.14) {
    // Generous smooth shoulder/armpit blend so raising/lowering arms 150° stays silky smooth!
    const s = smoothstep(0.0, 0.14, t);
    wChest = (1 - s) * 0.42;
    wClav = (1 - s) * 0.34;
    wUp = 1 - wChest - wClav;
  } else if (t < 0.45) {
    wUp = 1;
  } else if (t < 0.57) {
    const s = smoothstep(0.45, 0.57, t);
    wUp = 1 - s;
    wFore = s;
  } else if (t < 0.93) {
    wFore = 1;
  } else {
    const s = smoothstep(0.93, 1.0, t);
    wFore = 1 - s * 0.75;
    wHand = s * 0.75;
  }

  return packTop4Weights([
    [chestIdx, wChest],
    [clavIdx, wClav],
    [upperIdx, wUp],
    [foreIdx, wFore],
    [handIdx, wHand],
  ]);
}

/**
 * Create a smooth 4-stop Anime Cel-Shading GradientMap DataTexture for MeshToonMaterial.
 * Soft warm transition prevents harsh bands while keeping authentic anime cel crispness.
 */
let cachedToonGradient = null;
export function getAnimeToonGradient() {
  if (cachedToonGradient) return cachedToonGradient;
  const width = 64;
  const data = new Uint8Array(width * 4);
  for (let i = 0; i < width; i++) {
    const u = i / (width - 1);
    // 3-tone anime ramp with anti-aliased steps: shadow (0.64) -> midtone (0.86) -> lit (1.0)
    let shade = 0.64;
    shade = lerp(shade, 0.85, smoothstep(0.24, 0.36, u));
    shade = lerp(shade, 0.98, smoothstep(0.58, 0.72, u));
    shade = lerp(shade, 1.00, smoothstep(0.88, 0.96, u));
    const v = Math.round(shade * 255);
    data[i * 4 + 0] = v;
    data[i * 4 + 1] = v;
    data[i * 4 + 2] = v;
    data[i * 4 + 3] = 255;
  }
  const tex = new THREE.DataTexture(data, width, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  cachedToonGradient = tex;
  return tex;
}

/**
 * Build a SkinnedMesh from a parametric grid `(uSteps + 1) x (vSteps + 1)` with welded seam normals!
 */
export function buildParametricSkinnedGeometry({
  uSteps,
  vSteps,
  closedU = true,
  flipWinding = false,
  evalVertex, // (u, v) => { pos: [x,y,z], uv?: [u,v], skin: { idx:[4], w:[4] }, color?: [r,g,b] }
}) {
  const cols = uSteps + 1;
  const rows = vSteps + 1;
  const vertCount = cols * rows;

  const positions = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const skinIndices = new Uint16Array(vertCount * 4);
  const skinWeights = new Float32Array(vertCount * 4);
  let colors = null;

  for (let j = 0; j < rows; j++) {
    const v = j / vSteps;
    for (let i = 0; i < cols; i++) {
      // Ensure exact seam welding when closedU is true!
      const u = closedU && i === uSteps ? 0 : i / uSteps;
      const k = j * cols + i;
      const res = evalVertex(u, v, i / uSteps, j / vSteps);

      positions[k * 3 + 0] = res.pos[0];
      positions[k * 3 + 1] = res.pos[1];
      positions[k * 3 + 2] = res.pos[2];

      const uv = res.uv || [i / uSteps, v];
      uvs[k * 2 + 0] = uv[0];
      uvs[k * 2 + 1] = uv[1];

      for (let s = 0; s < 4; s++) {
        skinIndices[k * 4 + s] = res.skin.idx[s];
        skinWeights[k * 4 + s] = res.skin.w[s];
      }

      if (res.color) {
        if (!colors) colors = new Float32Array(vertCount * 3);
        colors[k * 3 + 0] = res.color[0];
        colors[k * 3 + 1] = res.color[1];
        colors[k * 3 + 2] = res.color[2];
      }
    }
  }

  const indices = [];
  for (let j = 0; j < vSteps; j++) {
    for (let i = 0; i < uSteps; i++) {
      const a = j * cols + i;
      const b = a + 1;
      const c = (j + 1) * cols + i;
      const d = c + 1;
      // Counter-clockwise outward winding when u goes 0 -> 2PI (sin u, cos u) and v goes bottom -> top:
      // Wait: let's verify winding!
      // At u=0: p = (0, y, +r). du -> (+x, 0, 0). dv -> (0, +y, 0).
      // Cross(du, dv) = (+x) x (+y) = +Z (OUTWARD!!).
      // Triangle (a, b, d): (b - a) is +du, (d - a) is +du + dv -> (b - a) x (d - a) = du x dv = +Z OUTWARD!
      if (flipWinding) {
        indices.push(a, d, b, a, c, d);
      } else {
        indices.push(a, b, d, a, d, c);
      }
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geom.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  geom.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(skinIndices, 4));
  geom.setAttribute("skinWeight", new THREE.BufferAttribute(skinWeights, 4));
  if (colors) {
    geom.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  }
  geom.setIndex(indices);
  geom.computeVertexNormals();

  // Weld seam normals across i=0 and i=uSteps when closedU = true so zero lighting seam ever appears!
  if (closedU) {
    const normAttr = geom.getAttribute("normal");
    const nArr = normAttr.array;
    for (let j = 0; j < rows; j++) {
      const k0 = (j * cols + 0) * 3;
      const k1 = (j * cols + uSteps) * 3;
      const nx = nArr[k0] + nArr[k1];
      const ny = nArr[k0 + 1] + nArr[k1 + 1];
      const nz = nArr[k0 + 2] + nArr[k1 + 2];
      const len = Math.hypot(nx, ny, nz) || 1;
      nArr[k0] = nArr[k1] = nx / len;
      nArr[k0 + 1] = nArr[k1 + 1] = ny / len;
      nArr[k0 + 2] = nArr[k1 + 2] = nz / len;
    }
    normAttr.needsUpdate = true;
  }

  return geom;
}

/**
 * Merge multiple Skinned BufferGeometries that share the exact same attribute layout.
 */
export function mergeSkinnedGeometries(geoms) {
  let totalVerts = 0;
  let totalIndices = 0;
  let hasColor = false;
  for (const g of geoms) {
    totalVerts += g.getAttribute("position").count;
    totalIndices += g.getIndex().count;
    if (g.getAttribute("color")) hasColor = true;
  }

  const pos = new Float32Array(totalVerts * 3);
  const norm = new Float32Array(totalVerts * 3);
  const uv = new Float32Array(totalVerts * 2);
  const sIdx = new Uint16Array(totalVerts * 4);
  const sWgt = new Float32Array(totalVerts * 4);
  const col = hasColor ? new Float32Array(totalVerts * 3) : null;
  const indices = totalVerts > 65535 ? new Uint32Array(totalIndices) : new Uint16Array(totalIndices);

  let vOff = 0;
  let iOff = 0;
  for (const g of geoms) {
    const pA = g.getAttribute("position").array;
    const nA = g.getAttribute("normal").array;
    const uA = g.getAttribute("uv").array;
    const siA = g.getAttribute("skinIndex").array;
    const swA = g.getAttribute("skinWeight").array;
    const cAttr = g.getAttribute("color");
    const cnt = g.getAttribute("position").count;

    pos.set(pA, vOff * 3);
    norm.set(nA, vOff * 3);
    uv.set(uA, vOff * 2);
    sIdx.set(siA, vOff * 4);
    sWgt.set(swA, vOff * 4);
    if (col) {
      if (cAttr) {
        col.set(cAttr.array, vOff * 3);
      } else {
        for (let k = 0; k < cnt * 3; k++) col[vOff * 3 + k] = 1.0;
      }
    }

    const idxArr = g.getIndex().array;
    for (let k = 0; k < idxArr.length; k++) {
      indices[iOff + k] = idxArr[k] + vOff;
    }

    vOff += cnt;
    iOff += idxArr.length;
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  merged.setAttribute("normal", new THREE.BufferAttribute(norm, 3));
  merged.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  merged.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(sIdx, 4));
  merged.setAttribute("skinWeight", new THREE.BufferAttribute(sWgt, 4));
  if (col) merged.setAttribute("color", new THREE.BufferAttribute(col, 3));
  merged.setIndex(new THREE.BufferAttribute(indices, 1));
  return merged;
}
