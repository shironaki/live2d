/**
 * HairPhysicsController — Depth-Graded Multi-Strand Hair Inertia, Head-Turn Lag,
 * Shoulder/Back/Garment Anti-Penetration & Touch-Brush Response for Аи (`Ai`) v11.0.
 *
 * Distinct physical material class (`Silky_Hair_Strands`):
 *   - Bangs: firmer root hold (`stiffness 0.52`), airy tip flutter (`0.32`), forehead collider guard
 *   - Side-locks: cheek & clavicle wrap (`stiffness 0.38 -> 0.25`, `dragForce 0.24`)
 *   - Back hair: long-pendulum follow-through lag on head turns (`stiffness 0.32 -> 0.22`, `dragForce 0.21`)
 *   - Dynamic garment-thickness offset on `UpperChest` & `Shoulder` colliders when Jacket/Top is worn!
 */

import * as THREE from "../vendor/three.module.min.js";

export class HairPhysicsController {
  constructor(vrm) {
    this.vrm = vrm;
    this.qualityTier = "high"; // 'high' (Windows/Desktop) | 'balanced' | 'mobile' (Android)
    this.windStrength = 0.18;

    this.hairJoints = [];
    this.headColliders = [];
    this.shoulderBackColliders = [];

    this._prevHeadQuat = new THREE.Quaternion();
    this._brushImpulse = new THREE.Vector3();
    this._time = 0;

    this._indexHairJointsAndColliders();
  }

  _indexHairJointsAndColliders() {
    const sbm = this.vrm?.springBoneManager;
    if (!sbm) return;

    const headNode = this.vrm.humanoid?.getRawBoneNode("head");
    if (headNode) headNode.getWorldQuaternion(this._prevHeadQuat);

    const headPos = new THREE.Vector3();
    if (headNode) headNode.getWorldPosition(headPos);

    for (const joint of sbm.joints) {
      const bname = joint.bone?.name || "";
      if (!bname.startsWith("HairJoint-") && !bname.includes("Hair")) continue;

      const wp = new THREE.Vector3();
      joint.bone.getWorldPosition(wp);
      // Classify strand group by rest position relative to head center (in rotated world: +Z front, -Z back)
      const relZ = wp.z - headPos.z;
      const relX = Math.abs(wp.x - headPos.x);
      const relY = wp.y - headPos.y;

      let group = "back";
      if (relZ > 0.045 && relY > 0.02) {
        group = "bangs";
      } else if (relX > 0.065 && relZ > -0.03) {
        group = "sidelock";
      }

      // Estimate depth down strand (`0` near crown `y~1.50`, `1` near tips `y~1.12`)
      const depth01 = THREE.MathUtils.clamp((1.48 - wp.y) / 0.36, 0, 1);

      let baseStiff = 0.34;
      let baseDrag = 0.22;
      let baseGrav = 0.065;
      let baseRadius = 0.025;

      if (group === "bangs") {
        baseStiff = THREE.MathUtils.lerp(0.54, 0.34, depth01);
        baseDrag = 0.26;
        baseGrav = 0.045;
        baseRadius = 0.020;
      } else if (group === "sidelock") {
        baseStiff = THREE.MathUtils.lerp(0.40, 0.25, depth01);
        baseDrag = 0.24;
        baseGrav = 0.060;
        baseRadius = 0.024;
      } else {
        baseStiff = THREE.MathUtils.lerp(0.35, 0.22, depth01);
        baseDrag = 0.21;
        baseGrav = 0.075;
        baseRadius = 0.027;
      }

      joint.settings.stiffness = baseStiff;
      joint.settings.dragForce = baseDrag;
      joint.settings.gravityPower = baseGrav;
      joint.settings.hitRadius = baseRadius;

      this.hairJoints.push({
        joint,
        group,
        depth01,
        sideSign: Math.sign(wp.x) || 1,
        baseStiff,
        baseDrag,
        baseGrav,
        baseRadius,
      });
    }

    for (const col of sbm.colliders) {
      const pname = col.parent?.name || "";
      const baseR = col.shape?.radius || 0.05;
      if (pname.includes("Head") || pname.includes("Neck")) {
        this.headColliders.push({ col, baseR });
      } else if (
        pname.includes("Chest") ||
        pname.includes("Spine") ||
        pname.includes("Shoulder") ||
        pname.includes("UpperArm")
      ) {
        this.shoulderBackColliders.push({ col, baseR });
      }
    }
  }

  setQualityTier(tier) {
    this.qualityTier = tier === "mobile" || tier === "balanced" ? tier : "high";
    return this.qualityTier;
  }

  /**
   * Trigger tactile strand deflection when user strokes hair or character adjusts hair!
   */
  applyBrushImpulse(worldDir, strength = 1.0) {
    this._brushImpulse.addScaledVector(worldDir, 0.32 * strength);
    if (this._brushImpulse.length() > 0.55) {
      this._brushImpulse.setLength(0.55);
    }
  }

  updateBeforeVrm(dt, garmentMargins) {
    if (!this.hairJoints.length) return;
    this._time += dt;

    // 1. Expand shoulder/back colliders dynamically when Jacket or Top is worn so hair drapes OVER clothes!
    const clothExtra = (garmentMargins?.torso || 0) * 0.85;
    for (const entry of this.shoulderBackColliders) {
      if (entry.col.shape) {
        entry.col.shape.radius = entry.baseR + clothExtra;
      }
    }

    // 2. Measure angular head-turn velocity for natural hair follow-through lag
    const headNode = this.vrm.humanoid?.getRawBoneNode("head");
    let headTurnX = 0;
    if (headNode && dt > 1e-4) {
      const curQ = new THREE.Quaternion();
      headNode.getWorldQuaternion(curQ);
      const dq = this._prevHeadQuat.clone().invert().multiply(curQ);
      const eul = new THREE.Euler().setFromQuaternion(dq, "YXZ");
      headTurnX = THREE.MathUtils.clamp((-eul.y / dt) * 0.045, -0.26, 0.26);
      this._prevHeadQuat.copy(curQ);
    }

    // Decay brush impulse smoothly
    this._brushImpulse.multiplyScalar(Math.exp(-5.5 * dt));

    const t = this._time;
    const isMobile = this.qualityTier === "mobile";
    const wind = this.windStrength;

    for (let i = 0; i < this.hairJoints.length; i++) {
      const h = this.hairJoints[i];
      const s = h.joint.settings;

      // Gentle multi-harmonic breeze + head-turn rotational lag + back-clearance push (-Z -> slightly -Z/outward)
      const phase = isMobile ? t * 1.6 : t * 1.9 + i * 0.37;
      const breezeX = Math.sin(phase) * 0.16 * wind + headTurnX * (0.4 + 0.6 * h.depth01) + this._brushImpulse.x;
      const breezeZ =
        (h.group === "back" ? -0.14 : 0.04) +
        Math.cos(phase * 0.73) * 0.09 * wind +
        this._brushImpulse.z;

      s.gravityDir.set(breezeX, -1.0, breezeZ).normalize();
      s.gravityPower = h.baseGrav + wind * 0.04 + this._brushImpulse.length() * 0.08;
      s.dragForce = isMobile ? h.baseDrag + 0.05 : h.baseDrag;
    }
  }
}
