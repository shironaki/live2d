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
    this._prevHipsPos = new THREE.Vector3();
    this._hipsVy = 0;
    this._brushImpulse = new THREE.Vector3();
    this._time = 0;
    this._spinPoseHairLocked = false;
    this._spinPoseHairJoints = [];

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

  /**
   * Hold spring strands at their bind pose during the high-angular-velocity pirouette.
   * The source spin clip rotates the head rapidly; fully simulated tips can fold through
   * the face and self-intersect. Keeping the strand joints attached to their animated
   * parents preserves the hairstyle silhouette while the head turns, then re-seeds spring
   * history on exit so the next clip resumes without a stale-position snap.
   */
  _setSpinPoseHairLock(active) {
    const shouldLock = Boolean(active);
    if (shouldLock === this._spinPoseHairLocked) return;
    const manager = this.vrm?.springBoneManager;
    if (!manager) return;

    if (shouldLock) {
      this._spinPoseHairJoints = [];
      for (const entry of this.hairJoints) {
        const joint = entry.joint;
        if (!manager.joints.has(joint)) continue;
        joint.reset();
        manager.deleteJoint(joint);
        this._spinPoseHairJoints.push(joint);
      }
      this._spinPoseHairLocked = this._spinPoseHairJoints.length > 0;
      return;
    }

    for (const joint of this._spinPoseHairJoints) {
      joint.setInitState();
      manager.addJoint(joint);
    }
    this._spinPoseHairJoints = [];
    this._spinPoseHairLocked = false;
  }

  updateBeforeVrm(dt, garmentMargins, { locomotionMode = "idle" } = {}) {
    if (!this.hairJoints.length) return;
    this._setSpinPoseHairLock(locomotionMode === "spin_dance");
    this._time += dt;

    // 1. Expand shoulder/back colliders dynamically when Jacket or Top is worn so hair drapes OVER clothes!
    const clothExtra = (garmentMargins?.torso || 0) * 0.85;
    for (const entry of this.shoulderBackColliders) {
      if (entry.col.shape) {
        entry.col.shape.radius = entry.baseR + clothExtra;
      }
    }

    // 2. Measure angular head-turn velocity & pelvis stride bounce in character-facing space!
    const headNode = this.vrm.humanoid?.getRawBoneNode("head");
    const chestNorm = this.vrm.humanoid?.getNormalizedBoneNode("chest");
    const hipsNode = this.vrm.humanoid?.getRawBoneNode("hips");
    const qChar = new THREE.Quaternion();
    if (chestNorm) {
      chestNorm.getWorldQuaternion(qChar);
      qChar.multiply(new THREE.Quaternion(0, -1, 0, 0));
    }

    let headTurnYaw = 0;
    if (headNode && dt > 1e-4) {
      const curQ = new THREE.Quaternion();
      headNode.getWorldQuaternion(curQ);
      const dq = this._prevHeadQuat.clone().invert().multiply(curQ);
      const eul = new THREE.Euler().setFromQuaternion(dq, "YXZ");
      headTurnYaw = THREE.MathUtils.clamp((-eul.y / dt) * 0.065, -0.42, 0.42);
      this._prevHeadQuat.copy(curQ);
    }

    if (hipsNode && dt > 1e-4) {
      const hp = new THREE.Vector3();
      hipsNode.getWorldPosition(hp);
      if (this._prevHipsPos.lengthSq() > 1e-6) {
        const instVy = THREE.MathUtils.clamp((hp.y - this._prevHipsPos.y) / dt, -2.5, 2.5);
        this._hipsVy = THREE.MathUtils.lerp(this._hipsVy, instVy, 0.35);
      }
      this._prevHipsPos.copy(hp);
    }

    // Locomotion forward windstream (treadmill `.vrma` walk/run/catwalk/spin/jump compensation!)
    const locoAirflowBack =
      locomotionMode === "run"
        ? -0.34
        : locomotionMode === "walk"
          ? -0.19
          : locomotionMode === "catwalk_turn"
            ? -0.15
            : locomotionMode === "jump"
              ? -0.22
              : 0.0;
    const isSpin = locomotionMode === "spin_dance";
    const cadenceFreq = locomotionMode === "run" ? 18.0 : locomotionMode === "walk" ? 11.2 : 1.9;
    const cadenceAmp = locomotionMode === "run" ? 0.16 : locomotionMode === "walk" ? 0.09 : 0.0;

    // Decay brush impulse smoothly
    this._brushImpulse.multiplyScalar(Math.exp(-5.5 * dt));

    const t = this._time;
    const isMobile = this.qualityTier === "mobile";
    const wind = this.windStrength;
    const charRight = new THREE.Vector3(1, 0, 0).applyQuaternion(qChar);
    const charForward = new THREE.Vector3(0, 0, 1).applyQuaternion(qChar);

    for (let i = 0; i < this.hairJoints.length; i++) {
      const h = this.hairJoints[i];
      const s = h.joint.settings;

      const phase = isMobile ? t * 1.6 : t * 1.9 + i * 0.37;
      const lateralLocal =
        Math.sin(phase) * 0.15 * wind +
        Math.sin(t * cadenceFreq + i * 0.25) * cadenceAmp * (0.4 + 0.6 * h.depth01) +
        headTurnYaw * (0.45 + 0.65 * h.depth01) +
        (isSpin ? h.sideSign * 0.32 * h.depth01 : 0);
      const forwardLocal =
        (h.group === "back" ? -0.14 + locoAirflowBack : 0.04 + locoAirflowBack * 0.45) +
        (isSpin ? (h.group === "back" ? -0.24 : 0.14) * h.depth01 : 0) +
        Math.cos(phase * 0.73) * 0.09 * wind;

      // Vertical bounce inertia: rising pelvis trails hair down, falling pelvis floats tips up!
      const bounceLift = THREE.MathUtils.clamp(-this._hipsVy * 0.22 * h.depth01, -0.35, 0.38);

      const gVec = new THREE.Vector3(0, -1.0 + bounceLift, 0)
        .addScaledVector(charRight, lateralLocal)
        .addScaledVector(charForward, forwardLocal)
        .add(this._brushImpulse)
        .normalize();

      s.gravityDir.copy(gVec);
      const locoBoost = locoAirflowBack !== 0 || isSpin ? 0.032 : 0.0;
      s.gravityPower = h.baseGrav + wind * 0.04 + locoBoost + this._brushImpulse.length() * 0.08;
      s.dragForce = isMobile ? h.baseDrag + 0.03 : Math.max(0.16, h.baseDrag - (locoBoost > 0 ? 0.03 : 0));
    }
  }
}
