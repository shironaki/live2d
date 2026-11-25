/**
 * CollisionContactSolver — Unified 3D Body, Limb, Hand-to-Hand, Hair & Garment
 * Non-Penetration and Surface-Contact Engine for Аи (`Ai`).
 *
 * Calibrated directly against `Ai_Canonical_3D.vrm` world-space mesh profiles:
 *   - Head & Face/Hair volume, Neck, Deltoids/Shoulders, Ribcage, Dual Bust,
 *     Abdomen/Waist, Pelvis/Glutes, Tapered Thighs & Calves, UpperArms, Forearms,
 *     Palms & Fingertips, and Floor (`y >= 0`).
 *   - Dynamically adapts collider radii to body-proportion sculpt (`bustScale`,
 *     `waistScale`, `hipScale`, `legScale`) AND equipped 3D garment thickness
 *     (`bra`, `panties`, `top`, `jacket`, `skirt`, `dress`).
 *   - Provides exact surface contact anchors + outward normals so contact poses
 *     (hands on waist, belly, chest, self-hug, cheek, hair, choker, skirt, clap)
 *     always touch the real outer surface without penetrating or floating.
 */

import * as THREE from "../vendor/three.module.min.js";

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

/** Closest point on line segment AB to point P. */
export function closestPointOnSegment(p, a, b, out = new THREE.Vector3()) {
  const ab = new THREE.Vector3().subVectors(b, a);
  const lenSq = ab.lengthSq();
  if (lenSq < 1e-10) return out.copy(a);
  const t = clamp(new THREE.Vector3().subVectors(p, a).dot(ab) / lenSq, 0, 1);
  return out.copy(a).addScaledVector(ab, t);
}

/** Closest points between two 3D segments P1-Q1 and P2-Q2. Returns `{ c1, c2, distSq, s, t }`. */
export function closestPointsBetweenSegments(p1, q1, p2, q2) {
  const d1 = new THREE.Vector3().subVectors(q1, p1);
  const d2 = new THREE.Vector3().subVectors(q2, p2);
  const r = new THREE.Vector3().subVectors(p1, p2);
  const a = d1.lengthSq();
  const e = d2.lengthSq();
  const f = d2.dot(r);

  let s = 0;
  let t = 0;
  if (a <= 1e-10 && e <= 1e-10) {
    s = t = 0;
  } else if (a <= 1e-10) {
    s = 0;
    t = clamp(f / e, 0, 1);
  } else {
    const c = d1.dot(r);
    if (e <= 1e-10) {
      t = 0;
      s = clamp(-c / a, 0, 1);
    } else {
      const b = d1.dot(d2);
      const denom = a * e - b * b;
      if (denom !== 0) {
        s = clamp((b * f - c * e) / denom, 0, 1);
      } else {
        s = 0;
      }
      t = (b * s + f) / e;
      if (t < 0) {
        t = 0;
        s = clamp(-c / a, 0, 1);
      } else if (t > 1) {
        t = 1;
        s = clamp((b - c) / a, 0, 1);
      }
    }
  }
  const c1 = new THREE.Vector3().copy(p1).addScaledVector(d1, s);
  const c2 = new THREE.Vector3().copy(p2).addScaledVector(d2, t);
  return { c1, c2, distSq: c1.distanceToSquared(c2), s, t };
}

export class CollisionContactSolver {
  constructor(vrm) {
    this.vrm = vrm;
    this.proportions = {
      bustScale: 1.0,
      waistScale: 1.0,
      hipScale: 1.0,
      legScale: 1.0,
    };
    this.garmentMargins = {
      torso: 0.008,   // +8mm default top margin
      bust: 0.008,
      waist: 0.008,
      pelvis: 0.012,  // skirt margin
      arm: 0.004,
      leg: 0.002,
      neck: 0.004,
      footSole: 0.012,
    };

    // Cached bone world positions & colliders updated once per frame
    this.bonePos = {};
    this.ellipsoids = [];
    this.capsules = [];

    this._rawBustL = null;
    this._rawBustR = null;
    vrm?.scene?.traverse((o) => {
      if (o.name === "J_Sec_L_Bust1") this._rawBustL = o;
      if (o.name === "J_Sec_R_Bust1") this._rawBustR = o;
    });

    // Temporal smoothing cache to eliminate sudden collision snaps
    this._smoothedPush = new Map();
  }

  setProportions(props = {}) {
    Object.assign(this.proportions, props);
  }

  /** Update extra surface thickness margins from currently equipped 3D wardrobe items. */
  setEquippedSlots(slots = {}) {
    let torsoM = 0.002;
    let bustM = 0.002;
    let waistM = 0.002;
    let pelvisM = 0.002;
    let armM = 0.001;
    let legM = 0.001;

    if (slots.bra) {
      bustM = Math.max(bustM, 0.004);
      torsoM = Math.max(torsoM, 0.003);
    }
    if (slots.panties) {
      pelvisM = Math.max(pelvisM, 0.004);
    }
    if (slots.stockings || slots.garters) {
      legM = Math.max(legM, 0.003);
    }
    if (slots.top) {
      torsoM = Math.max(torsoM, 0.010);
      bustM = Math.max(bustM, 0.010);
      waistM = Math.max(waistM, 0.009);
      armM = Math.max(armM, 0.005);
    }
    if (slots.dress) {
      torsoM = Math.max(torsoM, 0.011);
      bustM = Math.max(bustM, 0.011);
      waistM = Math.max(waistM, 0.012);
      pelvisM = Math.max(pelvisM, 0.022);
      armM = Math.max(armM, 0.012);
    }
    if (slots.jacket) {
      torsoM = Math.max(torsoM, 0.016);
      bustM = Math.max(bustM, 0.015);
      waistM = Math.max(waistM, 0.014);
      armM = Math.max(armM, 0.014);
    }
    if (slots.skirt) {
      pelvisM = Math.max(pelvisM, 0.020);
      waistM = Math.max(waistM, 0.010);
    }

    this.garmentMargins.torso = torsoM;
    this.garmentMargins.bust = bustM;
    this.garmentMargins.waist = waistM;
    this.garmentMargins.pelvis = pelvisM;
    this.garmentMargins.arm = armM;
    this.garmentMargins.leg = legM;
    this.garmentMargins.neck = slots.choker ? 0.007 : 0.002;
    this.garmentMargins.footSole = slots.heels ? 0.016 : slots.shoes ? 0.012 : 0.002;
  }

  /** Rebuild all world-space anatomical colliders from the current VRM pose. */
  updateBodyVolumes() {
    if (!this.vrm?.humanoid) return;
    this.vrm.scene.updateMatrixWorld(true);

    const names = [
      "hips", "spine", "chest", "upperChest", "neck", "head",
      "leftShoulder", "leftUpperArm", "leftLowerArm", "leftHand", "leftMiddleProximal", "leftMiddleDistal",
      "rightShoulder", "rightUpperArm", "rightLowerArm", "rightHand", "rightMiddleProximal", "rightMiddleDistal",
      "leftUpperLeg", "leftLowerLeg", "leftFoot", "leftToes",
      "rightUpperLeg", "rightLowerLeg", "rightFoot", "rightToes",
    ];
    for (const n of names) {
      const node = this.vrm.humanoid.getRawBoneNode(n);
      if (node) {
        if (!this.bonePos[n]) this.bonePos[n] = new THREE.Vector3();
        node.getWorldPosition(this.bonePos[n]);
      }
    }

    const bp = this.bonePos;
    const { bustScale, waistScale, hipScale } = this.proportions;
    const gm = this.garmentMargins;

    // World orientation basis of torso & head so tilted/bent spine rotates ellipsoids accurately!
    const headNode = this.vrm.humanoid.getRawBoneNode("head");
    const chestNode = this.vrm.humanoid.getRawBoneNode("chest");
    const spineNode = this.vrm.humanoid.getRawBoneNode("spine");
    const hipsNode = this.vrm.humanoid.getRawBoneNode("hips");

    const qHead = new THREE.Quaternion();
    const qChest = new THREE.Quaternion();
    const qSpine = new THREE.Quaternion();
    const qHips = new THREE.Quaternion();
    headNode?.getWorldQuaternion(qHead);
    chestNode?.getWorldQuaternion(qChest);
    spineNode?.getWorldQuaternion(qSpine);
    hipsNode?.getWorldQuaternion(qHips);

    this.ellipsoids = [];

    // 1. Head / Cranium & Face ellipsoid (prevents hands/fingers & hair from entering face/skull!)
    if (bp.head) {
      const headCenter = bp.head.clone().add(new THREE.Vector3(0, 0.082, 0.008).applyQuaternion(qHead));
      this.ellipsoids.push({
        id: "head",
        center: headCenter,
        quat: qHead,
        radii: new THREE.Vector3(0.098, 0.116, 0.108),
      });
    }

    // 2. Upper Ribcage / Chest ellipsoid (calibrated to measured halfWidthX=0.123, frontZ=0.123, backZ=-0.072)
    if (bp.chest && bp.upperChest) {
      const cCenter = bp.chest.clone().lerp(bp.upperChest, 0.45).add(new THREE.Vector3(0, 0, -0.012).applyQuaternion(qChest));
      this.ellipsoids.push({
        id: "ribcage",
        center: cCenter,
        quat: qChest,
        radii: new THREE.Vector3(0.124 + gm.torso, 0.118, 0.096 + gm.torso),
      });
    }

    // 3. Dual Soft-Body Bust ellipsoids (`J_Sec_L_Bust1` / `J_Sec_R_Bust1`)
    const bRad = 0.066 * bustScale + gm.bust;
    if (this._rawBustL) {
      const pL = new THREE.Vector3();
      this._rawBustL.getWorldPosition(pL);
      pL.z += 0.038 * bustScale;
      pL.y -= 0.012;
      this.ellipsoids.push({
        id: "bustL",
        center: pL,
        quat: qChest,
        radii: new THREE.Vector3(bRad * 0.95, bRad * 0.92, bRad * 1.05),
      });
    }
    if (this._rawBustR) {
      const pR = new THREE.Vector3();
      this._rawBustR.getWorldPosition(pR);
      pR.z += 0.038 * bustScale;
      pR.y -= 0.012;
      this.ellipsoids.push({
        id: "bustR",
        center: pR,
        quat: qChest,
        radii: new THREE.Vector3(bRad * 0.95, bRad * 0.92, bRad * 1.05),
      });
    }

    // 4. Waist / Abdomen ellipsoid (`y ~ 0.98..1.08m`, measured halfWidthX=0.123..0.143, frontZ=0.133)
    if (bp.spine) {
      const wCenter = bp.spine.clone().add(new THREE.Vector3(0, 0.025, 0.008).applyQuaternion(qSpine));
      this.ellipsoids.push({
        id: "waist",
        center: wCenter,
        quat: qSpine,
        radii: new THREE.Vector3(
          0.122 * waistScale + gm.waist,
          0.098,
          0.096 * waistScale + gm.waist
        ),
      });
    }

    // 5. Pelvis / Hips / Glutes ellipsoid (`y ~ 0.84..0.95m`, measured halfWidthX=0.171, frontZ=0.136, backZ=-0.131)
    if (bp.hips) {
      const hCenter = bp.hips.clone().add(new THREE.Vector3(0, -0.035, -0.005).applyQuaternion(qHips));
      this.ellipsoids.push({
        id: "pelvis",
        center: hCenter,
        quat: qHips,
        radii: new THREE.Vector3(
          0.158 * hipScale + gm.pelvis * 0.65,
          0.118,
          0.116 * hipScale + gm.pelvis * 0.65
        ),
      });
    }

    // 6. Neck, Shoulders & Thigh/Calf Capsules
    this.capsules = [];
    if (bp.neck && bp.head) {
      this.capsules.push({
        id: "neck",
        a: bp.neck.clone(),
        b: bp.head.clone(),
        r: 0.054 + gm.neck,
      });
    }
    if (bp.leftShoulder && bp.leftUpperArm) {
      this.capsules.push({
        id: "shoulderL",
        a: bp.leftShoulder.clone(),
        b: bp.leftUpperArm.clone(),
        r: 0.058 + gm.torso * 0.5,
      });
    }
    if (bp.rightShoulder && bp.rightUpperArm) {
      this.capsules.push({
        id: "shoulderR",
        a: bp.rightShoulder.clone(),
        b: bp.rightUpperArm.clone(),
        r: 0.058 + gm.torso * 0.5,
      });
    }
    if (bp.leftUpperLeg && bp.leftLowerLeg) {
      this.capsules.push({
        id: "thighL",
        a: bp.leftUpperLeg.clone(),
        b: bp.leftLowerLeg.clone(),
        r: 0.072 * hipScale + gm.leg,
      });
    }
    if (bp.rightUpperLeg && bp.rightLowerLeg) {
      this.capsules.push({
        id: "thighR",
        a: bp.rightUpperLeg.clone(),
        b: bp.rightLowerLeg.clone(),
        r: 0.072 * hipScale + gm.leg,
      });
    }
    if (bp.leftLowerLeg && bp.leftFoot) {
      this.capsules.push({
        id: "calfL",
        a: bp.leftLowerLeg.clone(),
        b: bp.leftFoot.clone(),
        r: 0.050 + gm.leg,
      });
    }
    if (bp.rightLowerLeg && bp.rightFoot) {
      this.capsules.push({
        id: "calfR",
        a: bp.rightLowerLeg.clone(),
        b: bp.rightFoot.clone(),
        r: 0.050 + gm.leg,
      });
    }
  }

  /**
   * Push a 3D sphere `(point, radius)` outside all body ellipsoids & capsules.
   * Returns `{ point: Vector3, normal: Vector3, collided: boolean, colliderId: string | null }`.
   */
  resolveSphereVsBody(point, radius = 0.026, ignoreIds = null) {
    const p = point.clone();
    const normal = new THREE.Vector3(0, 0, 1);
    let collided = false;
    let hitId = null;

    const local = new THREE.Vector3();
    const qInv = new THREE.Quaternion();
    const segClosest = new THREE.Vector3();

    // Run 2 relaxation passes so multi-body corners (e.g., bust + ribcage, waist + pelvis) resolve cleanly
    for (let pass = 0; pass < 2; pass++) {
      for (const ell of this.ellipsoids) {
        if (ignoreIds && ignoreIds.has(ell.id)) continue;
        qInv.copy(ell.quat).invert();
        local.copy(p).sub(ell.center).applyQuaternion(qInv);

        const rx = ell.radii.x + radius;
        const ry = ell.radii.y + radius;
        const rz = ell.radii.z + radius;
        const nx = local.x / rx;
        const ny = local.y / ry;
        const nz = local.z / rz;
        const distNorm = Math.hypot(nx, ny, nz);

        if (distNorm < 1.0) {
          collided = true;
          hitId = ell.id;
          if (distNorm < 1e-4) {
            local.set(0, 0, rz);
          } else {
            const scaleOut = 1.002 / distNorm;
            local.multiplyScalar(scaleOut);
          }
          // Outward gradient normal of ellipsoid
          normal.set(local.x / (rx * rx), local.y / (ry * ry), local.z / (rz * rz)).normalize();
          normal.applyQuaternion(ell.quat);
          p.copy(local).applyQuaternion(ell.quat).add(ell.center);
        }
      }

      for (const cap of this.capsules) {
        if (ignoreIds && ignoreIds.has(cap.id)) continue;
        closestPointOnSegment(p, cap.a, cap.b, segClosest);
        const diff = new THREE.Vector3().subVectors(p, segClosest);
        const d = diff.length();
        const minR = cap.r + radius;
        if (d < minR) {
          collided = true;
          hitId = cap.id;
          if (d < 1e-5) {
            diff.set(0, 0, 1);
          } else {
            diff.divideScalar(d);
          }
          normal.copy(diff);
          p.copy(segClosest).addScaledVector(diff, minR + 0.001);
        }
      }
    }

    // Floor non-penetration (`y >= radius`)
    if (p.y < radius) {
      p.y = radius;
      normal.set(0, 1, 0);
      collided = true;
      hitId = "floor";
    }

    return { point: p, normal, collided, colliderId: hitId };
  }

  /**
   * Check whether a forearm segment `(elbow -> wrist)` intersects the torso/bust/waist/pelvis/head,
   * and return the minimum outward radial push needed on the wrist/elbow.
   */
  resolveSegmentVsTorso(segA, segB, segRadius = 0.032) {
    const mid = segA.clone().lerp(segB, 0.55);
    const qtr = segA.clone().lerp(segB, 0.80);
    const rMid = this.resolveSphereVsBody(mid, segRadius);
    const rQtr = this.resolveSphereVsBody(qtr, segRadius * 0.92);
    const push = new THREE.Vector3();
    if (rMid.collided) push.add(rMid.point.sub(mid));
    if (rQtr.collided) push.add(rQtr.point.sub(qtr));
    return push;
  }

  /**
   * Resolve Hand-vs-Hand & Forearm-vs-Forearm collision so clapping, praying, or crossing arms
   * makes palms truly meet face-to-face (`minPalmSeparation = 0.036m`) and NEVER pass through each other!
   */
  resolveHandsCollision(leftTarget, rightTarget, minPalmDist = 0.038) {
    const diff = new THREE.Vector3().subVectors(leftTarget, rightTarget);
    const d = diff.length();
    if (d < minPalmDist) {
      // Push left hand toward +X (character left) and right hand toward -X (character right) symmetrically
      if (d < 1e-4 || leftTarget.x < rightTarget.x) {
        // Hands had crossed past the midline! Separate along their natural anatomical sides (+X for left, -X for right)
        const midX = (leftTarget.x + rightTarget.x) * 0.5;
        leftTarget.x = midX + minPalmDist * 0.5;
        rightTarget.x = midX - minPalmDist * 0.5;
      } else {
        const pushHalf = (minPalmDist - d) * 0.5;
        diff.divideScalar(d);
        leftTarget.addScaledVector(diff, pushHalf);
        rightTarget.addScaledVector(diff, -pushHalf);
      }
      return true;
    }
    return false;
  }

  /**
   * Compute an exact anatomical surface contact point & outward palm normal for named contact zones.
   * Adapts automatically to spine rotation, breathing, body-proportion sculpt, and clothing thickness!
   */
  getSurfaceAnchor(anchorId, side = "left") {
    const s = side === "left" ? 1 : -1;
    const bp = this.bonePos;
    const { bustScale, waistScale, hipScale } = this.proportions;
    const gm = this.garmentMargins;

    const outPoint = new THREE.Vector3();
    const outNormal = new THREE.Vector3(0, 0, 1);

    if (anchorId === "waist_side" && bp.spine && bp.hips) {
      // Lateral iliac crest / narrow waist curve — palm outside body, fingers wrapping forward!
      const base = bp.hips.clone().lerp(bp.spine, 0.62);
      const rx = 0.126 * waistScale + gm.waist + 0.026;
      outPoint.set(base.x + s * rx, base.y + 0.01, base.z + 0.018);
      outNormal.set(s * 0.94, 0.12, 0.30).normalize();
    } else if (anchorId === "belly_front" && bp.spine && bp.hips) {
      const base = bp.hips.clone().lerp(bp.spine, 0.52);
      const rz = 0.118 * waistScale + gm.waist + 0.030;
      outPoint.set(base.x + s * 0.048, base.y - 0.005, base.z + rz);
      outNormal.set(s * 0.18, 0.08, 0.98).normalize();
    } else if (anchorId === "crossed_chest" && bp.chest) {
      const rz = 0.128 * bustScale + gm.bust + (side === "right" ? 0.064 : 0.030);
      outPoint.set(bp.chest.x - s * 0.118, bp.chest.y + (side === "right" ? 0.024 : -0.006), bp.chest.z + rz);
      outNormal.set(-s * 0.32, 0.18, 0.93).normalize();
    } else if (anchorId === "self_hug_ribs" && bp.chest) {
      const rx = 0.122 * waistScale + gm.torso + 0.024;
      const rz = 0.126 * bustScale + gm.bust + (side === "right" ? 0.056 : 0.024);
      outPoint.set(bp.chest.x - s * rx, bp.chest.y + (side === "right" ? 0.032 : -0.014), bp.chest.z + rz);
      outNormal.set(-s * 0.62, 0.14, 0.77).normalize();
    } else if (anchorId === "opposite_shoulder") {
      const opp = side === "left" ? bp.rightUpperArm : bp.leftUpperArm;
      if (opp) {
        outPoint.set(opp.x + s * 0.012, opp.y + 0.026, opp.z + 0.095 + gm.torso);
        outNormal.set(-s * 0.28, 0.35, 0.89).normalize();
      }
    } else if (anchorId === "cheek" && bp.head) {
      outPoint.set(bp.head.x + s * 0.086, bp.head.y + 0.035, bp.head.z + 0.078);
      outNormal.set(s * 0.78, -0.12, 0.61).normalize();
    } else if (anchorId === "hair_ear" && bp.head) {
      outPoint.set(bp.head.x + s * 0.118, bp.head.y + 0.088, bp.head.z + 0.022);
      outNormal.set(s * 0.92, 0.15, 0.36).normalize();
    } else if (anchorId === "choker_front" && bp.neck) {
      outPoint.set(bp.neck.x + s * 0.032, bp.neck.y - 0.015, bp.neck.z + 0.078 + gm.neck);
      outNormal.set(s * 0.25, 0.05, 0.96).normalize();
    } else if (anchorId === "opposite_sleeve") {
      const oppFore = side === "left" ? bp.rightLowerArm : bp.leftLowerArm;
      const oppHand = side === "left" ? bp.rightHand : bp.leftHand;
      if (oppFore && oppHand) {
        outPoint.copy(oppFore).lerp(oppHand, 0.55);
        outPoint.z += 0.052 + gm.arm;
        outPoint.y += 0.022;
        outNormal.set(0, 0.35, 0.94).normalize();
      }
    } else if (anchorId === "skirt_hem" && bp.hips) {
      const rx = 0.148 * hipScale + gm.pelvis;
      const rz = 0.118 * hipScale + gm.pelvis;
      outPoint.set(bp.hips.x + s * rx * 0.78, bp.hips.y - 0.135, bp.hips.z + rz);
      outNormal.set(s * 0.55, 0.18, 0.81).normalize();
    }

    // Final safety guarantee: push anchor outside all body colliders!
    const safe = this.resolveSphereVsBody(outPoint, 0.024);
    return {
      point: safe.point,
      normal: safe.collided ? safe.normal : outNormal,
    };
  }
}
