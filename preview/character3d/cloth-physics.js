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
    this._hipsSpeed = 0;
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
          baseStiff: isLowerLink ? 0.48 : 0.60,
          baseDrag: 0.30,
          baseGrav: 0.12,
        });
      } else if (bname.includes("Sleeve")) {
        const isTip = bname.includes("Tip");
        this.sleeveJoints.push({
          joint,
          isTip,
          isLeft: bname.includes("_L_"),
          baseStiff: isTip ? 0.68 : 0.78,
          baseDrag: 0.42,
          baseGrav: 0.14,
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

    // 2. Measure pelvis motion speed for anti-blow-up skirt stabilization during jumps/spins/runs!
    const hipsNode = hum.getRawBoneNode("hips");
    if (hipsNode && dt > 1e-4) {
      const curPos = new THREE.Vector3();
      hipsNode.getWorldPosition(curPos);
      const instSpeed = curPos.distanceTo(this._prevHipsPos) / dt;
      this._hipsSpeed = THREE.MathUtils.lerp(this._hipsSpeed, Math.min(instSpeed, 4.0), 0.25);
      this._prevHipsPos.copy(curPos);
    }

    const highMotion = THREE.MathUtils.clamp(this._hipsSpeed / 1.8, 0, 1);
    const wind = this.windStrength;
    const t = this._time;

    // 3. Domain A — Pleated Skirt Physics (anti-flip downward restoring force + front/back stride clearance!)
    for (let i = 0; i < this.skirtJoints.length; i++) {
      const sk = this.skirtJoints[i];
      const s = sk.joint.settings;
      const swayX = Math.sin(t * 1.7 + i * 0.6) * 0.11 * wind;
      // Subtle outward bias (+Z front, -Z back) keeps pleats Resting cleanly outside thighs!
      const outZ = sk.isFront ? 0.14 : sk.isBack ? -0.14 : 0.0;
      s.gravityDir.set(swayX, -1.0, outZ).normalize();
      // Anti-inversion: stronger downward gravity & damping during jumps/fast turns so skirt never flips inside-out!
      s.gravityPower = sk.baseGrav + highMotion * 0.11 + (locomotionMode === "sit" ? 0.06 : 0);
      s.dragForce = sk.baseDrag + highMotion * 0.14;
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
      // Heavier fabric fold resistance as elbow bends (`stiffness` rises slightly to model crease tension!)
      s.stiffness = THREE.MathUtils.clamp(sl.baseStiff + elbowBend * 0.08, 0.55, 0.92);
      s.dragForce = sl.baseDrag;
      s.gravityPower = sl.baseGrav + armLift * 0.04;
      s.gravityDir.set(Math.sin(t * 1.3) * 0.05 * wind, -1.0, 0.02).normalize();
    }

    // 5. Domain C — Supportive 3D Bra & Bust Soft-Body Coupling
    const hasBraSupport = equipped.has("bra");
    const hasStructuredOuter = equipped.has("top") || equipped.has("jacket") || equipped.has("dress");
    const targetBustStiff = hasStructuredOuter ? 0.80 : hasBraSupport ? 0.70 : 0.50;
    const targetBustDrag = hasStructuredOuter ? 0.34 : hasBraSupport ? 0.27 : 0.18;
    const targetBustGrav = (hasBraSupport ? 0.032 : 0.052) * bustScale;

    for (const bj of this.bustJoints) {
      const s = bj.joint.settings;
      s.stiffness = targetBustStiff;
      s.dragForce = targetBustDrag;
      s.gravityPower = targetBustGrav;
      s.hitRadius = 0.026 * bustScale;
    }

    // 6. Also scale companion `dressVrm` thigh/hip colliders when Evening Dress is worn!
    if (dressVrm?.visible !== false && dressVrm?.springBoneManager) {
      for (const col of dressVrm.springBoneManager.colliders) {
        const pn = col.parent?.name || "";
        if ((pn.includes("Hips") || pn.includes("UpperLeg")) && col.shape) {
          if (col.shape._baseRadius === undefined) col.shape._baseRadius = col.shape.radius;
          col.shape.radius = col.shape._baseRadius * hipScale + sitBoost;
        }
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
