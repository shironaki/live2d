import * as THREE from "../vendor/three.module.min.js";
import {
  clamp,
  lerp,
  smoothstep,
  sampleProfileSpline,
  evalTorsoPoint,
  computeTorsoSkinWeights,
  evalLegPoint,
  computeLegSkinWeights,
  evalArmPoint,
  computeArmSkinWeights,
  packTop4Weights,
  getAnimeToonGradient,
  buildParametricSkinnedGeometry,
  mergeSkinnedGeometries,
} from "./body-math.js";
import { SKIN_BASE_COLOR } from "./face-texture.js";

/**
 * High-Resolution Sculpted 3D Anime Female Anatomy Builder (`SkinnedMesh` + Anime Toon + Ink Outline).
 *
 * Builds:
 *   - `headMesh`: Sculpted 3D anime skull, heart-shaped V-jaw, 3D nose, 3D lips, cheeks & 3D ears (mapped to DynamicFaceTexture)
 *   - `torsoMesh`: Continuous seamless neck, clavicles, soft-body 3D bust, hourglass waist, navel, spinal groove, hips & glutes
 *   - `armLMesh` / `armRMesh`: Seamless deltoid, bicep, elbow, forearm, articulated wrist, palm & 5x2-segment sculpted fingers
 *   - `legLMesh` / `legRMesh`: Seamless thigh, knee, calf, ankle, arched foot & 5 articulated sculpted toes
 */

export function createCharacterAnatomy(rig, faceTexture) {
  const toonGradient = getAnimeToonGradient();

  const skinMaterial = new THREE.MeshToonMaterial({
    color: SKIN_BASE_COLOR,
    gradientMap: toonGradient,
    vertexColors: true,
  });

  const faceMaterial = new THREE.MeshToonMaterial({
    color: 0xffffff,
    map: faceTexture ? faceTexture.texture : null,
    gradientMap: toonGradient,
  });

  const outlineSkinMat = createAnimeOutlineMaterial(0x4b2a30, 0.0015);

  const group = new THREE.Group();
  group.name = "AnatomyGroup";

  // 1. Head + Ears
  const headGeom = buildSculptedHeadGeometry(rig);
  const headMesh = createBoundSkinnedMesh("HeadMesh", headGeom, faceMaterial, rig);
  const headOutline = createBoundSkinnedMesh("HeadOutline", headGeom, outlineSkinMat, rig, true);
  group.add(headMesh, headOutline);

  // 2. Continuous Torso + Neck + Bust + Pelvis
  const torsoGeom = buildSculptedTorsoGeometry(rig);
  const torsoMesh = createBoundSkinnedMesh("TorsoMesh", torsoGeom, skinMaterial, rig);
  const torsoOutline = createBoundSkinnedMesh("TorsoOutline", torsoGeom, outlineSkinMat, rig, true);
  group.add(torsoMesh, torsoOutline);

  // 3. Left & Right Arms + Wrists + Palms + 5 Articulated Fingers
  const armLGeom = buildArmAndHandGeometry(rig, +1);
  const armRGeom = buildArmAndHandGeometry(rig, -1);
  const armLMesh = createBoundSkinnedMesh("ArmLMesh", armLGeom, skinMaterial, rig);
  const armRMesh = createBoundSkinnedMesh("ArmRMesh", armRGeom, skinMaterial, rig);
  const armLOutline = createBoundSkinnedMesh("ArmLOutline", armLGeom, outlineSkinMat, rig, true);
  const armROutline = createBoundSkinnedMesh("ArmROutline", armRGeom, outlineSkinMat, rig, true);
  group.add(armLMesh, armRMesh, armLOutline, armROutline);

  // 4. Left & Right Legs + Ankles + Arched Feet + 5 Sculpted Toes
  const legLGeom = buildLegAndFootGeometry(rig, +1);
  const legRGeom = buildLegAndFootGeometry(rig, -1);
  const legLMesh = createBoundSkinnedMesh("LegLMesh", legLGeom, skinMaterial, rig);
  const legRMesh = createBoundSkinnedMesh("LegRMesh", legRGeom, skinMaterial, rig);
  const legLOutline = createBoundSkinnedMesh("LegLOutline", legLGeom, outlineSkinMat, rig, true);
  const legROutline = createBoundSkinnedMesh("LegROutline", legRGeom, outlineSkinMat, rig, true);
  group.add(legLMesh, legRMesh, legLOutline, legROutline);

  const bodyMeshes = [headMesh, torsoMesh, armLMesh, armRMesh, legLMesh, legRMesh];
  const outlineMeshes = [headOutline, torsoOutline, armLOutline, armROutline, legLOutline, legROutline];

  return {
    group,
    headMesh,
    torsoMesh,
    armLMesh,
    armRMesh,
    legLMesh,
    legRMesh,
    bodyMeshes,
    outlineMeshes,
    skinMaterial,
    faceMaterial,
    setXRayMode(enabled) {
      skinMaterial.transparent = enabled;
      skinMaterial.opacity = enabled ? 0.34 : 1.0;
      skinMaterial.depthWrite = !enabled;
      faceMaterial.transparent = enabled;
      faceMaterial.opacity = enabled ? 0.42 : 1.0;
      faceMaterial.depthWrite = !enabled;
      for (const om of outlineMeshes) om.visible = !enabled;
    },
  };
}

export function createBoundSkinnedMesh(name, geom, material, rig, isOutline = false) {
  const mesh = new THREE.SkinnedMesh(geom, material);
  mesh.name = name;
  mesh.frustumCulled = false;
  if (isOutline) {
    mesh.renderOrder = -1;
  }
  // CRITICAL: Pass explicit identity bindMatrix so Three.js NEVER recalculates/corrupts
  // `rig.skeleton.boneInverses` when swapping wardrobe meshes while the character is posed!
  mesh.bind(rig.skeleton, new THREE.Matrix4());
  return mesh;
}

/**
 * Inverted-Hull Backface Anime Lineart Material (pushes vertices outward along smooth normals in vertex shader).
 */
export function createAnimeOutlineMaterial(hexColor = 0x3a2028, thickness = 0.0016) {
  const mat = new THREE.MeshBasicMaterial({
    color: hexColor,
    side: THREE.BackSide,
  });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uOutlineThickness = { value: thickness };
    shader.vertexShader =
      "uniform float uOutlineThickness;\n" +
      shader.vertexShader.replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
         transformed += normalize(objectNormal) * uOutlineThickness;`
      );
  };
  return mat;
}

/**
 * 1. Sculpted 3D Anime Head + 3D Nose + 3D Lips + Jawline + 3D Ears
 */
const HEAD_KNOTS = [
  // [ v,   y,     rx,    rzFront, rzBack,  cz ]
  [0.00, 1.432, 0.041, 0.042, 0.043, 0.004], // Seamless weld into upper neck
  [0.10, 1.442, 0.046, 0.074, 0.056, 0.003], // Delicate anime chin & submental jaw curve
  [0.23, 1.464, 0.066, 0.083, 0.076, 0.001], // Mouth & smooth tapered V-jawline
  [0.37, 1.489, 0.079, 0.087, 0.091, 0.000], // Kawaii rounded cheeks & nose base
  [0.53, 1.520, 0.086, 0.088, 0.098, -0.002], // Expressive anime eye level
  [0.72, 1.568, 0.088, 0.090, 0.100, -0.003], // Smooth forehead & occiput
  [0.89, 1.624, 0.068, 0.070, 0.076, -0.002], // Upper cranium curve
  [1.00, 1.658, 0.002, 0.002, 0.002, 0.000], // Crown apex
];

function buildSculptedHeadGeometry(rig) {
  const bi = rig.boneIndex;
  const headSkull = buildParametricSkinnedGeometry({
    uSteps: 72,
    vSteps: 56,
    closedU: true,
    flipWinding: false,
    evalVertex: (u, v) => {
      const theta = u <= 0.5 ? u * Math.PI * 2 : (u - 1) * Math.PI * 2;
      const nx = Math.sin(theta);
      const nz = Math.cos(theta);

      const [yBase, rx, rzF, rzB, cz] = sampleProfileSpline(HEAD_KNOTS, v);
      let y = yBase;

      const chinSoft = Math.exp(-(((y - 1.444) / 0.016) ** 2)) * Math.exp(-((theta / 0.65) ** 2));
      const noseTip = Math.exp(-(((y - 1.486) / 0.013) ** 2)) * Math.exp(-((theta / 0.11) ** 2));
      const noseBridge = Math.exp(-(((y - 1.504) / 0.020) ** 2)) * Math.exp(-((theta / 0.09) ** 2));
      const lipSoft = Math.exp(-(((y - 1.461) / 0.008) ** 2)) * Math.exp(-((theta / 0.20) ** 2));
      const eyeFlat =
        Math.exp(-(((y - 1.514) / 0.024) ** 2)) *
        smoothstep(0.35, 0.85, nz) *
        (1 - Math.exp(-((theta / 0.13) ** 2)) * 0.30);

      const rz = nz >= 0 ? lerp(rzB, rzF, smoothstep(-0.2, 0.35, nz)) : lerp(rzF, rzB, smoothstep(0.2, -0.35, nz));
      let x = rx * nx;
      let z = cz + rz * nz;

      if (nz > 0) {
        z += chinSoft * 0.0035;
        z -= eyeFlat * 0.0045;
        z += noseTip * 0.0110 + noseBridge * 0.0045;
        y += noseTip * 0.0015;
        z += lipSoft * 0.0030;
      }

      let uvX = 0.04;
      let uvY = 0.94;
      const maxFaceTheta = 0.42 * Math.PI;
      if (Math.abs(theta) < maxFaceTheta && y >= 1.434 && y <= 1.658) {
        uvX = 0.5 + (theta / maxFaceTheta) * 0.44;
        uvY = 0.08 + ((y - 1.434) / 0.224) * 0.88;
      }

      const neckW = (1 - smoothstep(0.0, 0.08, v)) * 0.35;
      const skin = packTop4Weights([
        [bi.Head, 1 - neckW],
        [bi.Neck, neckW],
      ]);

      return { pos: [x, y, z], uv: [uvX, uvY], skin };
    },
  });

  const earL = buildSculptedEarGeometry(rig, +1);
  const earR = buildSculptedEarGeometry(rig, -1);

  return mergeSkinnedGeometries([headSkull, earL, earR]);
}

function buildSculptedEarGeometry(rig, side) {
  const bi = rig.boneIndex;
  const skin = packTop4Weights([[bi.Head, 1.0]]);
  return buildParametricSkinnedGeometry({
    uSteps: 18,
    vSteps: 14,
    closedU: true,
    flipWinding: false,
    evalVertex: (u, v) => {
      const ang = u * Math.PI * 2;
      const polar = v * Math.PI;
      const sinP = Math.sin(polar);
      const cosP = -Math.cos(polar);
      // Flattened oval auricle angled slightly back from the temple
      const localX = 0.009 * sinP * Math.sin(ang) + 0.011 * sinP * 0.5;
      const localY = 0.025 * cosP;
      const localZ = 0.015 * sinP * Math.cos(ang);

      // Rotate auricle outward by 24 deg
      const rot = -0.42;
      const rx = localX * Math.cos(rot) - localZ * Math.sin(rot);
      const rz = localX * Math.sin(rot) + localZ * Math.cos(rot);

      const x = side * (0.083 + Math.max(-0.005, rx));
      const y = 1.504 + localY;
      const z = -0.005 + rz;
      return { pos: [x, y, z], uv: [0.04, 0.94], skin };
    },
  });
}

/**
 * 2. Continuous Sculpted Torso + Neck + Soft-Body Bust + Waist + Hips + Glutes
 */
function buildSculptedTorsoGeometry(rig) {
  return buildParametricSkinnedGeometry({
    uSteps: 72,
    vSteps: 64,
    closedU: true,
    flipWinding: false,
    evalVertex: (u, v) => {
      const theta = u * Math.PI * 2;
      const pt = evalTorsoPoint(v, theta, { offset: 0, cupBridge: 0, bustScale: 1.0 });
      const skin = computeTorsoSkinWeights(rig, pt, pt.wBustL, pt.wBustR);

      // Subtle warm anime subsurface blush on collarbones, chest blush & hip warmth
      const rosy =
        0.025 * Math.exp(-(((pt.y - 1.215) / 0.065) ** 2)) * Math.max(0, pt.nz) +
        0.018 * Math.exp(-(((pt.y - 1.352) / 0.025) ** 2));
      const color = [1.0, clamp(1.0 - rosy * 0.65, 0.94, 1.0), clamp(1.0 - rosy * 0.85, 0.92, 1.0)];

      return {
        pos: [pt.x, pt.y, pt.z],
        uv: [u, v],
        skin,
        color,
      };
    },
  });
}

/**
 * 3. Continuous Arm + Wrist + Sculpted Palm + 5 Articulated 2-Joint Fingers
 */
function buildArmAndHandGeometry(rig, side) {
  const bi = rig.boneIndex;
  const handIdx = side > 0 ? bi.HandL : bi.HandR;

  // 3A. Main Arm + Palm Shaft (`v = 0` deltoid shoulder root -> `v = 1` knuckle ridge |x| = 0.676)
  const armAndPalm = buildParametricSkinnedGeometry({
    uSteps: 36,
    vSteps: 44,
    closedU: true,
    flipWinding: side > 0, // +X arm needs flipWinding=true; -X arm needs false!
    evalVertex: (u, v) => {
      const phi = u * Math.PI * 2;
      const ny = Math.sin(phi);
      const nz = Math.cos(phi);

      let pos;
      let skin;
      if (v <= 0.82) {
        const tArm = v / 0.82;
        const p = evalArmPoint(side, tArm, phi, 0);
        pos = [p.x, p.y, p.z];
        skin = computeArmSkinWeights(rig, side, tArm);
      } else {
        // Seamless Wrist (`|x|=0.608`) -> Palm (`|x|=0.676`) transition!
        const s = (v - 0.82) / 0.18; // 0 at wrist, 1 at knuckle arch
        const xAbs = lerp(0.608, 0.676, s);
        // Flatten dorsoventrally into a sleek feminine palm (`ry: 0.017 -> 0.0115 -> cap 0.002`)
        const knuckleCap = smoothstep(0.86, 1.0, s);
        const ry = lerp(0.017, 0.0115, smoothstep(0, 0.7, s)) * (1 - knuckleCap * 0.72);
        // Widen palm gracefully across metacarpals (`rz: 0.026 -> 0.035`)
        const rz = lerp(0.026, 0.034, smoothstep(0, 0.65, s)) * (1 - knuckleCap * 0.18);

        // Subtle thumb-base thenar mound on +Z palmar-radial side (`s ≈ 0.35`, `nz > 0.3`, `ny < 0.2`)
        const thenar =
          Math.exp(-(((s - 0.34) / 0.22) ** 2)) *
          smoothstep(0.25, 0.85, nz) *
          smoothstep(0.3, -0.5, ny) *
          0.0075;

        const y = 1.334 + (ry + thenar * 0.4) * ny;
        const z = lerp(0.004, 0.001, s) + (rz + thenar) * nz;
        pos = [side * xAbs, y, z];

        const foreIdx = side > 0 ? bi.ForearmL : bi.ForearmR;
        const wFore = (1 - smoothstep(0.0, 0.18, s)) * 0.25;
        skin = packTop4Weights([
          [handIdx, 1 - wFore],
          [foreIdx, wFore],
        ]);
      }

      // Subtle warm fingertip/elbow/wrist blush
      const blush = v > 0.82 ? 0.022 : 0.0;
      return {
        pos,
        uv: [u, v],
        skin,
        color: [1.0, 1.0 - blush * 0.6, 1.0 - blush * 0.8],
      };
    },
  });

  // 3B. 5 Individual Sculpted 2-Joint Articulated Fingers!
  const prefix = side > 0 ? "L" : "R";
  const fingerSpecs = [
    {
      b1: bi[`Index${prefix}1`],
      b2: bi[`Index${prefix}2`],
      root: [side * 0.670, 1.335, 0.021],
      mid: [side * 0.708, 1.335, 0.022],
      tip: [side * 0.742, 1.335, 0.0225],
      r0: 0.0064,
      rMid: 0.0053,
      rTip: 0.0041,
    },
    {
      b1: bi[`Middle${prefix}1`],
      b2: bi[`Middle${prefix}2`],
      root: [side * 0.673, 1.336, 0.007],
      mid: [side * 0.715, 1.336, 0.007],
      tip: [side * 0.753, 1.336, 0.007],
      r0: 0.0066,
      rMid: 0.0055,
      rTip: 0.0042,
    },
    {
      b1: bi[`Ring${prefix}1`],
      b2: bi[`Ring${prefix}2`],
      root: [side * 0.669, 1.335, -0.007],
      mid: [side * 0.707, 1.335, -0.008],
      tip: [side * 0.741, 1.335, -0.009],
      r0: 0.0061,
      rMid: 0.0051,
      rTip: 0.0039,
    },
    {
      b1: bi[`Pinky${prefix}1`],
      b2: bi[`Pinky${prefix}2`],
      root: [side * 0.662, 1.333, -0.020],
      mid: [side * 0.693, 1.333, -0.022],
      tip: [side * 0.720, 1.333, -0.0235],
      r0: 0.0053,
      rMid: 0.0044,
      rTip: 0.0035,
    },
    {
      b1: bi[`Thumb${prefix}1`],
      b2: bi[`Thumb${prefix}2`],
      root: [side * 0.630, 1.328, 0.022],
      mid: [side * 0.662, 1.325, 0.042],
      tip: [side * 0.688, 1.322, 0.058],
      r0: 0.0076,
      rMid: 0.0060,
      rTip: 0.0047,
    },
  ];

  const fingerGeoms = fingerSpecs.map((spec) =>
    buildArticulatedFingerGeometry(spec, handIdx, side)
  );

  return mergeSkinnedGeometries([armAndPalm, ...fingerGeoms]);
}

function buildArticulatedFingerGeometry(spec, handIdx, side) {
  const p0 = new THREE.Vector3(...spec.root);
  const p1 = new THREE.Vector3(...spec.mid);
  const p2 = new THREE.Vector3(...spec.tip);

  const dir1 = p1.clone().sub(p0).normalize();
  const upRef = new THREE.Vector3(0, 1, 0);
  const sideRef = new THREE.Vector3().crossVectors(upRef, dir1).normalize();
  const orthoUp = new THREE.Vector3().crossVectors(dir1, sideRef).normalize();

  return buildParametricSkinnedGeometry({
    uSteps: 14,
    vSteps: 14,
    closedU: true,
    // Check orientation: orthoUp x sideRef = -dir1, so side > 0 and side < 0 share dir1-aligned frame!
    // Wait: let's verify! p(u,v) = center(v) + r * (sin(phi)*orthoUp + cos(phi)*sideRef).
    // dp/du = r * (cos(phi)*orthoUp - sin(phi)*sideRef). At phi=0 (cos=1, sin=0):
    // point offset is +sideRef; dp/du = +orthoUp; dp/dv = +dir1.
    // dp/du x dp/dv = orthoUp x dir1 = (dir1 x sideRef) x dir1 = +sideRef (OUTWARD!!)!
    // That holds for BOTH side=+1 and side=-1 because dir1, sideRef, orthoUp form a right-handed triad!
    flipWinding: false,
    evalVertex: (u, v) => {
      const phi = u * Math.PI * 2;
      const s = Math.sin(phi);
      const c = Math.cos(phi);

      let center;
      let radius;
      if (v <= 0.52) {
        const t = v / 0.52;
        center = p0.clone().lerp(p1, t);
        radius = lerp(spec.r0, spec.rMid, t);
      } else {
        const t = (v - 0.52) / 0.48;
        center = p1.clone().lerp(p2, t);
        // Smooth rounded fingertip dome over final 20%
        const tipDome = t > 0.78 ? Math.sqrt(Math.max(0.01, 1 -(((t - 0.78) / 0.22) ** 2))) : 1.0;
        radius = lerp(spec.rMid, spec.rTip, Math.min(1, t * 1.1)) * tipDome;
      }

      const pos = center
        .clone()
        .addScaledVector(orthoUp, radius * 0.92 * s)
        .addScaledVector(sideRef, radius * c);

      // Smooth 3-bone skin weights across Palm (Hand) -> Proximal (b1) -> Distal (b2)
      let wHand = 0;
      let wB1 = 0;
      let wB2 = 0;
      if (v < 0.16) {
        const k = smoothstep(0.0, 0.16, v);
        wHand = (1 - k) * 0.45;
        wB1 = 1 - wHand;
      } else if (v < 0.44) {
        wB1 = 1.0;
      } else if (v < 0.60) {
        const k = smoothstep(0.44, 0.60, v);
        wB1 = 1 - k;
        wB2 = k;
      } else {
        wB2 = 1.0;
      }

      const tipRosy = smoothstep(0.65, 1.0, v) * 0.04;
      return {
        pos: [pos.x, pos.y, pos.z],
        uv: [u, v],
        skin: packTop4Weights([
          [handIdx, wHand],
          [spec.b1, wB1],
          [spec.b2, wB2],
        ]),
        color: [1.0, 1.0 - tipRosy * 0.65, 1.0 - tipRosy * 0.85],
      };
    },
  });
}

/**
 * 4. Continuous Leg + Knee + Calf + Ankle + Sculpted Arched Foot + 5 Individual Toes
 */
function buildLegAndFootGeometry(rig, side) {
  const bi = rig.boneIndex;
  const footIdx = side > 0 ? bi.FootL : bi.FootR;
  const toesIdx = side > 0 ? bi.ToesL : bi.ToesR;
  const lowerIdx = side > 0 ? bi.LowerLegL : bi.LowerLegR;

  // 4A. Thigh + Knee + Calf + Ankle (`v = 0` ankle `y = 0.086` -> `v = 1` hip `y = 0.878`)
  const legShaft = buildParametricSkinnedGeometry({
    uSteps: 44,
    vSteps: 52,
    closedU: true,
    flipWinding: false,
    evalVertex: (u, v) => {
      const t = 1 - v; // t=0 hip, t=1 ankle -> v goes UP so winding is outward!
      const theta = u * Math.PI * 2;
      const pt = evalLegPoint(side, t, theta, 0);
      const skin = computeLegSkinWeights(rig, side, t);

      // Subtle knee blush warmth (`t ≈ 0.51`, front +Z)
      const kneeWarmth = Math.exp(-(((t - 0.51) / 0.055) ** 2)) * Math.max(0, pt.nz) * 0.032;
      return {
        pos: [pt.x, pt.y, pt.z],
        uv: [u, v],
        skin,
        color: [1.0, 1.0 - kneeWarmth * 0.65, 1.0 - kneeWarmth * 0.85],
      };
    },
  });

  // 4B. Sculpted Arched 3D Foot with True Sole, Heel Cup & Instep (`v = 0` ankle collar -> `v = 1` forefoot ball cap)
  const FOOT_SPINE = [
    // [ s, cxAbs, cy, cz, rxWidth, rPosB2(front/top), rNegB2(back-heel/sole) ]
    [0.00, 0.078, 0.098, -0.012, 0.035, 0.038, 0.039], // Tucked smoothly inside lower ankle
    [0.24, 0.078, 0.052, -0.015, 0.036, 0.038, 0.044], // Malleolus ankle -> Achilles heel curve
    [0.42, 0.078, 0.025, 0.002, 0.036, 0.030, 0.025],  // Calcaneus heel pad (sole at y ≈ 0.000, heel back to z ≈ -0.048!)
    [0.65, 0.079, 0.019, 0.052, 0.039, 0.021, 0.018],  // Arched mid-foot instep
    [0.88, 0.080, 0.014, 0.094, 0.041, 0.014, 0.013],  // Wide metatarsal ball of foot
    [1.00, 0.080, 0.012, 0.107, 0.003, 0.003, 0.003],  // Closed forefoot cap behind the 5 toes
  ];

  const evalFootCenter = (s) => {
    // Piecewise smooth Catmull-Rom / linear-Hermite sample along FOOT_SPINE
    const sc = clamp(s, 0, 1);
    let idx = 0;
    while (idx < FOOT_SPINE.length - 2 && sc > FOOT_SPINE[idx + 1][0]) idx++;
    const k0 = FOOT_SPINE[Math.max(0, idx - 1)];
    const k1 = FOOT_SPINE[idx];
    const k2 = FOOT_SPINE[idx + 1];
    const k3 = FOOT_SPINE[Math.min(FOOT_SPINE.length - 1, idx + 2)];
    const t = clamp((sc - k1[0]) / Math.max(1e-5, k2[0] - k1[0]), 0, 1);
    const t2 = t * t;
    const t3 = t2 * t;
    const interp = (c) =>
      0.5 *
      (2 * k1[c] +
        (-k0[c] + k2[c]) * t +
        (2 * k0[c] - 5 * k1[c] + 4 * k2[c] - k3[c]) * t2 +
        (-k0[c] + 3 * k1[c] - 3 * k2[c] + k3[c]) * t3);
    return {
      cx: side * interp(1),
      cy: interp(2),
      cz: interp(3),
      rx: Math.max(0.001, interp(4)),
      rPos: Math.max(0.001, interp(5)),
      rNeg: Math.max(0.001, interp(6)),
    };
  };

  const footBody = buildParametricSkinnedGeometry({
    uSteps: 36,
    vSteps: 28,
    closedU: true,
    flipWinding: false, // B2 x T = +B1 (+X) -> 100% outward normals everywhere!
    evalVertex: (u, v) => {
      const phi = u * Math.PI * 2;
      const cosP = Math.cos(phi);
      const sinP = Math.sin(phi);

      const c0 = evalFootCenter(v);
      const cA = evalFootCenter(Math.max(0, v - 0.02));
      const cB = evalFootCenter(Math.min(1, v + 0.02));

      // Unit tangent T in Y-Z plane, B1 = (+1, 0, 0), B2 = T x B1 = (0, Tz, -Ty)
      let ty = cB.cy - cA.cy;
      let tz = cB.cz - cA.cz;
      const tLen = Math.hypot(ty, tz) || 1;
      ty /= tLen;
      tz /= tLen;
      const b2y = tz;
      const b2z = -ty; // At ankle (ty=-1, tz=0): B2=(0,0,+1) front! At forefoot (ty=0, tz=+1): B2=(0,+1,0) instep UP!

      const rB2 = sinP >= 0 ? c0.rPos : c0.rNeg;
      let x = c0.cx + c0.rx * cosP;
      let y = c0.cy + rB2 * sinP * b2y;
      let z = c0.cz + rB2 * sinP * b2z;

      // Sculpted Calcaneus Heel Cup bulge at back (`v ≈ 0.30..0.46`, `sinP < 0`)
      const heelCup = Math.exp(-(((v - 0.36) / 0.12) ** 2)) * Math.max(0, -sinP);
      z -= heelCup * 0.020;

      // Anatomical flat floor contact (`y >= 0.001`) + lifted inner medial arch (`v ≈ 0.56..0.74`)
      const isInnerArch = side * cosP < 0 ? Math.abs(cosP) : 0;
      const archFloor = 0.001 + Math.exp(-(((v - 0.63) / 0.11) ** 2)) * isInnerArch * 0.009;
      if (y < archFloor) y = archFloor;

      const wLow = (1 - smoothstep(0.0, 0.22, v)) * 0.55;
      const wToes = smoothstep(0.76, 1.0, v) * 0.45;
      const wFoot = Math.max(0, 1 - wLow - wToes);

      return {
        pos: [x, y, z],
        uv: [u, v],
        skin: packTop4Weights([
          [footIdx, wFoot],
          [lowerIdx, wLow],
          [toesIdx, wToes],
        ]),
        color: [1.0, 0.988, 0.982],
      };
    },
  });

  // 4C. 5 Sculpted Individual Toes (`Hallux` big toe on inner side -> `Pinky` toe on outer side!)
  const toeGeoms = [];
  const toeOffsets = [
    // [ inner-to-outer offset, length, radius, zStart ]
    [-0.025, 0.038, 0.0092, 0.100], // Hallux (big toe, medial/inner side!)
    [-0.009, 0.036, 0.0068, 0.102], // 2nd toe
    [0.004, 0.033, 0.0064, 0.099],  // 3rd toe
    [0.016, 0.029, 0.0059, 0.094],  // 4th toe
    [0.027, 0.024, 0.0054, 0.088],  // 5th pinky toe (lateral/outer side!)
  ];

  for (const [latOff, len, rad, z0] of toeOffsets) {
    const tx = side * (0.080 + latOff);
    const toeG = buildParametricSkinnedGeometry({
      uSteps: 12,
      vSteps: 8,
      closedU: true,
      flipWinding: true, // z advances +Z forward while phi wraps Y-X -> flipWinding=true for outward normals!
      evalVertex: (u, v) => {
        const phi = u * Math.PI * 2;
        const tipDome = v > 0.72 ? Math.sqrt(Math.max(0.02, 1 -(((v - 0.72) / 0.28) ** 2))) : 1.0;
        const r = rad * lerp(1.0, 0.84, v) * tipDome;
        const x = tx + r * Math.cos(phi);
        const y = Math.max(0.001, rad * 0.92 + r * 0.88 * Math.sin(phi));
        const z = z0 + len * v;
        const wFoot = (1 - smoothstep(0.0, 0.35, v)) * 0.35;
        return {
          pos: [x, y, z],
          uv: [u, v],
          skin: packTop4Weights([
            [toesIdx, 1 - wFoot],
            [footIdx, wFoot],
          ]),
          color: [1.0, 0.975, 0.968],
        };
      },
    });
    toeGeoms.push(toeG);
  }

  return mergeSkinnedGeometries([legShaft, footBody, ...toeGeoms]);
}
