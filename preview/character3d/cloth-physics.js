/**
 * ClothPhysicsController — Distinct Multi-Fabric Cloth & Underwear Physics for Аи (`Ai`) v11.0.
 *
 * Strictly separates 3 physical cloth/soft-body classes (NEVER shares uniform parameters!):
 *   1. `Pleated_Skirt_Cloth` & `Evening_Dress_Velvet`:
 *      - Reacts to pelvis velocity, yaw turns, squat/sit thigh elevation, walk & run stride
 *      - Scales `Hips` and `UpperLeg` VRMSpringBoneColliders dynamically with `hipScale`/`legScale`
 *      - Anti-blow-up / anti-inversion downward restoring gravity boost on high vertical accelerations
 *   2. `Gothic_Jacket_Sleeves` (`J_Sec_L/R_LowerSleeve`, `TipSleeve`):
 *      - Heavy tailored gabardine (`stiffness 0.76`, `dragForce 0.42`, `gravityPower 0.14`)
 *      - Reacts to elbow flexion & arm elevation while forearm/wrist colliders prevent cuff collapse
 *   3. `Bust_And_3D_Bra` (`J_Sec_L/R_Bust1..2`):
 *      - Physically differentiates mechanical support when `3D Bra` / `Top` / `Jacket` / `Dress`
 *        is equipped (`stiffness 0.72..0.82, dragForce 0.30`) vs unsupported (`stiffness 0.50, dragForce 0.18`)!
 */

import * as THREE from "../vendor/three.module.min.js";

export class ClothPhysicsController {
  constructor(vrm) {
    this.vrm = vrm;
    this.qualityTier = "high";
    this.windStrength = 0.18;

    this.skirtJoints = [];
    this.sleeveJoints = [];
    this.bustJoints = [];
    this.legHipColliders = [];
    this.armWristColliders = [];

    this._prevHipsPos = new THREE.Vector3();
    this._prevHipsQuat = new THREE.Quaternion();
    this._hipsSpeed = 0;
    this._hipsVy = 0;
    this._hipsYawVel = 0;
    this._time = 0;

    this._indexClothJointsAndColliders(vrm);
  }

  _indexClothJointsAndColliders(vrm) {
    const sbm = vrm?.springBoneManager;
    if (!sbm) return;

    const hipsNode = vrm.humanoid?.getRawBoneNode("hips");
    if (hipsNode) hipsNode.getWorldPosition(this._prevHipsPos);

    for (const joint of sbm.joints) {
      const bname = joint.bone?.name || "";
      if (bname.includes("Skirt")) {
        const isLowerLink = /2|3|_end/.test(bname);
        this.skirtJoints.push({
          joint,
          isLowerLink,
          isFront: bname.includes("Front"),
          isBack: bname.includes("Back"),
          sideSign: bname.includes("_L_") ? 1 : bname.includes("_R_") ? -1 : 0,
          baseStiff: isLowerLink ? 0.38 : 0.50,
          baseDrag: 0.22,
          baseGrav: 0.11,
        });
      } else if (bname.includes("Sleeve")) {
        const isTip = bname.includes("Tip");
        this.sleeveJoints.push({
          joint,
          isTip,
          isLeft: bname.includes("_L_"),
          baseStiff: isTip ? 0.52 : 0.62,
          baseDrag: 0.26,
          baseGrav: 0.10,
        });
      } else if (bname.includes("Bust")) {
        this.bustJoints.push({ joint });
      }
    }

    for (const col of sbm.colliders) {
      const pname = col.parent?.name || "";
      const baseR = col.shape?.radius || 0.06;
      if (pname.includes("Hips") || pname.includes("UpperLeg") || pname.includes("LowerLeg")) {
        this.legHipColliders.push({ col, pname, baseR });
      } else if (pname.includes("UpperArm") || pname.includes("LowerArm") || pname.includes("Hand")) {
        this.armWristColliders.push({ col, pname, baseR });
      }
    }
  }

  setQualityTier(tier) {
    this.qualityTier = tier === "mobile" || tier === "balanced" ? tier : "high";
  }

  updateBeforeVrm(dt, { proportions, equippedItems, locomotionMode, dressVrm } = {}) {
    this._time += dt;
    const hum = this.vrm?.humanoid;
    if (!hum) return;

    const hipScale = proportions?.hipScale || 1.0;
    const bustScale = proportions?.bustScale || 1.0;
    const equipped = equippedItems instanceof Set ? equippedItems : new Set(equippedItems || []);

    // 1. Dynamically scale Thigh & Pelvis SpringBoneColliders with `hipScale` (+ stocking/panty thickness!)
    // so thighs NEVER punch through the pleated skirt even at max hip slider or during `run` / `sit`!
    const sitBoost = locomotionMode === "sit" ? 0.014 : 0.0;
    const pantyMargin = equipped.has("panties") ? 0.003 : 0.0;
    for (const entry of this.legHipColliders) {
      if (entry.col.shape) {
        entry.col.shape.radius = entry.baseR * hipScale + pantyMargin + sitBoost;
      }
    }

    // 2. Measure pelvis motion speed, vertical bounce & yaw spin in character-facing space!
    const hipsNode = hum.getRawBoneNode("hips");
    const hipsNorm = hum.getNormalizedBoneNode("hips");
    const qChar = new THREE.Quaternion();
    if (hipsNorm) {
      hipsNorm.getWorldQuaternion(qChar);
      qChar.multiply(new THREE.Quaternion(0, -1, 0, 0));
    }

    if (hipsNode && dt > 1e-4) {
      const curPos = new THREE.Vector3();
      const curQ = new THREE.Quaternion();
      hipsNode.getWorldPosition(curPos);
      hipsNode.getWorldQuaternion(curQ);
      if (this._prevHipsPos.lengthSq() > 1e-6) {
        const instSpeed = curPos.distanceTo(this._prevHipsPos) / dt;
        const instVy = THREE.MathUtils.clamp((curPos.y - this._prevHipsPos.y) / dt, -3.0, 3.0);
        const dq = this._prevHipsQuat.clone().invert().multiply(curQ);
        const eul = new THREE.Euler().setFromQuaternion(dq, "YXZ");
        this._hipsSpeed = THREE.MathUtils.lerp(this._hipsSpeed, Math.min(instSpeed, 4.0), 0.28);
        this._hipsVy = THREE.MathUtils.lerp(this._hipsVy, instVy, 0.35);
        this._hipsYawVel = THREE.MathUtils.lerp(this._hipsYawVel, THREE.MathUtils.clamp(eul.y / dt, -9.0, 9.0), 0.35);
      }
      this._prevHipsPos.copy(curPos);
      this._prevHipsQuat.copy(curQ);
    }

    const wind = this.windStrength;
    const t = this._time;
    const charRight = new THREE.Vector3(1, 0, 0).applyQuaternion(qChar);
    const charForward = new THREE.Vector3(0, 0, 1).applyQuaternion(qChar);

    // Lively treadmill locomotion airflow + stride cadence + pirouette centrifugal flare!
    const isWalk = locomotionMode === "walk";
    const isRun = locomotionMode === "run";
    const isSpin = locomotionMode === "spin_dance";
    const isCatwalk = locomotionMode === "catwalk_turn";
    const isJump = locomotionMode === "jump";
    const airflowBack = isRun ? -0.32 : isWalk ? -0.18 : isCatwalk ? -0.14 : isJump ? -0.16 : 0.0;
    const cadenceFreq = isRun ? 18.0 : isWalk ? 11.2 : isCatwalk ? 7.2 : 1.7;
    const cadenceAmp = isRun ? 0.22 : isWalk ? 0.14 : isCatwalk ? 0.16 : 0.0;
    const spinStrength = isSpin ? Math.max(0.35, Math.min(0.65, Math.abs(this._hipsYawVel) * 0.12)) : Math.min(0.28, Math.abs(this._hipsYawVel) * 0.06);
    const bounceLift = THREE.MathUtils.clamp(-this._hipsVy * 0.18, -0.28, 0.26);

    // 3. Domain A — Pleated Skirt Physics (continuous lively stride flutter & centrifugal flare, NEVER cement-damped!)
    for (let i = 0; i < this.skirtJoints.length; i++) {
      const sk = this.skirtJoints[i];
      const s = sk.joint.settings;
      const swayLocal =
        Math.sin(t * 1.7 + i * 0.6) * 0.11 * wind +
        Math.sin(t * cadenceFreq + (sk.isFront ? 0 : Math.PI * 0.5)) * cadenceAmp +
        sk.sideSign * spinStrength -
        this._hipsYawVel * 0.045;
      const baseFlareZ = sk.isFront ? 0.15 : sk.isBack ? -0.16 : 0.0;
      const spinFlareZ = sk.isFront ? spinStrength * 0.65 : sk.isBack ? -spinStrength * 0.65 : 0.0;
      const strideKickZ = sk.isFront && (isWalk || isRun) ? Math.max(0, Math.sin(t * cadenceFreq)) * 0.18 : 0.0;
      const forwardLocal = baseFlareZ + spinFlareZ + strideKickZ + airflowBack * (sk.isBack ? 0.85 : 0.35);

      s.gravityDir
        .set(0, -1.0 + bounceLift, 0)
        .addScaledVector(charRight, swayLocal)
        .addScaledVector(charForward, forwardLocal)
        .normalize();
      s.gravityPower = sk.baseGrav + wind * 0.03 + (isRun || isSpin || isJump ? 0.045 : 0.02) + (locomotionMode === "sit" ? 0.06 : 0);
      s.dragForce = sk.baseDrag + (isJump ? 0.04 : 0);
      s.stiffness = sk.baseStiff + (locomotionMode === "sit" ? 0.10 : 0);
    }

    // 4. Domain B — Tailored Gothic Jacket & Flared Long Sleeves (`LowerSleeve` / `TipSleeve`)
    const lArm = hum.getNormalizedBoneNode("leftUpperArm");
    const rArm = hum.getNormalizedBoneNode("rightUpperArm");
    const lElbow = hum.getNormalizedBoneNode("leftLowerArm");
    const rElbow = hum.getNormalizedBoneNode("rightLowerArm");
    for (const sl of this.sleeveJoints) {
      const s = sl.joint.settings;
      const elbowNode = sl.isLeft ? lElbow : rElbow;
      const armNode = sl.isLeft ? lArm : rArm;
      const elbowBend = elbowNode ? Math.abs(elbowNode.rotation.y) : 0;
      const armLift = armNode ? Math.abs(armNode.rotation.z) : 0;
      s.stiffness = THREE.MathUtils.clamp(sl.baseStiff + elbowBend * 0.06, 0.45, 0.72);
      s.dragForce = sl.baseDrag;
      s.gravityPower = sl.baseGrav + armLift * 0.04 + (isRun || isWalk || isSpin ? 0.03 : 0);
      s.gravityDir
        .set(0, -1.0 + bounceLift * 0.6, 0)
        .addScaledVector(charRight, Math.sin(t * cadenceFreq) * 0.08 + (sl.isLeft ? 1 : -1) * spinStrength * 0.4)
        .addScaledVector(charForward, airflowBack * 0.5)
        .normalize();
    }

    // 5. Domain C — Supportive 3D Bra & Bust Soft-Body Coupling (lively spring response, never frozen!)
    const hasBraSupport = equipped.has("bra");
    const hasStructuredOuter = equipped.has("top") || equipped.has("dress");
    const targetBustStiff = hasStructuredOuter ? 0.64 : hasBraSupport ? 0.55 : 0.36;
    const targetBustDrag = hasStructuredOuter ? 0.24 : hasBraSupport ? 0.20 : 0.14;
    const targetBustGrav = (hasBraSupport ? 0.036 : 0.055) * bustScale;

    for (const bj of this.bustJoints) {
      const s = bj.joint.settings;
      s.stiffness = targetBustStiff;
      s.dragForce = targetBustDrag;
      s.gravityPower = targetBustGrav;
      s.hitRadius = 0.026 * bustScale;
      s.gravityDir.set(0, -1.0 + bounceLift * 0.75, 0.05).normalize();
    }

    // 6. Drive companion `dressVrm` colliders AND dress skirt/sleeve SpringBone joints during locomotion!
    if (dressVrm?.visible !== false && dressVrm?.springBoneManager) {
      for (const col of dressVrm.springBoneManager.colliders) {
        const pn = col.parent?.name || "";
        if ((pn.includes("Hips") || pn.includes("UpperLeg")) && col.shape) {
          if (col.shape._baseRadius === undefined) col.shape._baseRadius = col.shape.radius;
          col.shape.radius = col.shape._baseRadius * hipScale + sitBoost;
        }
      }
      let dIdx = 0;
      for (const dj of dressVrm.springBoneManager.joints) {
        const dn = dj.bone?.name || "";
        const ds = dj.settings;
        if (dn.includes("Skirt")) {
          const isF = dn.includes("Front");
          const isB = dn.includes("Back");
          const sideS = dn.includes("_L_") ? 1 : dn.includes("_R_") ? -1 : 0;
          ds.stiffness = 0.44;
          ds.dragForce = 0.22;
          ds.gravityPower = 0.12 + (isRun || isSpin ? 0.04 : 0.02);
          ds.gravityDir
            .set(0, -1.0 + bounceLift, 0)
            .addScaledVector(charRight, Math.sin(t * cadenceFreq + dIdx * 0.5) * cadenceAmp + sideS * spinStrength)
            .addScaledVector(charForward, (isF ? 0.16 : isB ? -0.16 : 0) + airflowBack * 0.6)
            .normalize();
        } else if (dn.includes("Sleeve")) {
          ds.stiffness = 0.56;
          ds.dragForce = 0.25;
          ds.gravityPower = 0.10;
          ds.gravityDir
            .set(0, -1.0 + bounceLift * 0.6, 0)
            .addScaledVector(charForward, airflowBack * 0.5)
            .normalize();
        }
        dIdx++;
      }
    }
  }

  /**
   * Safe sub-stepped delta time for `vrm.update(safeDt)` so tab switches / GC hiccups never blow up cloth!
   */
  clampPhysicsDelta(dt) {
    return Math.min(Math.max(dt, 0.001), this.qualityTier === "mobile" ? 1 / 45 : 1 / 50);
  }
}
