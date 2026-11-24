import * as THREE from "../vendor/three.module.min.js";
import { clamp, lerp } from "./body-math.js";

/**
 * Living 3D Full-Body Skeletal Pose, Locomotion, Wrist Articulation & 5-Finger Hand Controller.
 *
 * Bridges `runtime-core`'s 31 canonical parameters + 7 poses + full-body 3D locomotion clips
 * (`walk`, `spin_dance`, `jump`, `greeting`, `laugh`, `curious`, `farewell`) directly onto the
 * 59-bone `THREE.Skeleton` with true articulated wrists (`HandL/R`) and 20 finger phalanges!
 */

export const HAND_GESTURES = {
  natural: { label: "Естественная", curls: [0.18, 0.22, 0.30, 0.38, 0.46], spread: 0.04 },
  open: { label: "Раскрытая ладонь", curls: [0.02, 0.02, 0.02, 0.03, 0.04], spread: 0.14 },
  peace: { label: "Мир ✌️", curls: [0.68, 0.02, 0.02, 0.88, 0.92], spread: 0.18 },
  fist: { label: "Сжатый кулак", curls: [0.72, 0.95, 0.98, 0.98, 0.96], spread: 0.0 },
  heart_wave: { label: "Волна пальцами", curls: [0.12, 0.14, 0.18, 0.22, 0.26], spread: 0.11 },
};

export class CharacterMotion3DController {
  constructor(rig) {
    this.rig = rig;
    // Set ZYX order on forearms & hands so local X = pure pronation/supination twist!
    for (const name of ["ForearmL", "ForearmR", "HandL", "HandR", "UpperArmL", "UpperArmR"]) {
      if (rig.boneMap[name]) {
        rig.boneMap[name].rotation.order = "ZYX";
      }
    }

    this.time = 0;
    this.poseId = "neutral";
    this.handGestureId = "natural";

    // Active 3D locomotion / full-body action clip (`null` | `{ id, elapsed, duration, loop }`)
    this.locomotion = null;
  }

  setPose(poseId) {
    this.poseId = poseId || "neutral";
  }

  setHandGesture(gestureId) {
    if (HAND_GESTURES[gestureId]) {
      this.handGestureId = gestureId;
    }
  }

  playAction3D(actionId, opts = {}) {
    const loopDefault = actionId === "walk" || actionId === "spin_dance";
    const durations = {
      walk: 1.35,
      spin_dance: 2.6,
      jump: 1.45,
      greeting: 3.1,
      laugh: 2.6,
      curious: 2.8,
      farewell: 3.4,
    };
    if (!actionId || actionId === "stop" || actionId === "idle") {
      this.locomotion = null;
      return;
    }
    this.locomotion = {
      id: actionId,
      elapsed: 0,
      duration: opts.duration || durations[actionId] || 2.8,
      loop: opts.loop !== undefined ? opts.loop : loopDefault,
    };
  }

  getActiveActionId() {
    return this.locomotion ? this.locomotion.id : null;
  }

  /**
   * Apply canonical 31 parameters + active pose + active 3D locomotion + wrist/finger articulation.
   */
  update(dtRaw, params = {}) {
    const dt = clamp(dtRaw, 0, 0.1);
    this.time += dt;

    if (this.locomotion) {
      this.locomotion.elapsed += dt;
      if (!this.locomotion.loop && this.locomotion.elapsed >= this.locomotion.duration) {
        this.locomotion = null;
      }
    }

    const { boneMap, restPos } = this.rig;

    // Reset bone rotations & Hips rest position before layering pose + params + locomotion
    for (const [name, bone] of Object.entries(boneMap)) {
      // Leave spring-physics bones (`Bust*`, `Hair*`, `Skirt*`) to `SoftBodyRigPhysics`!
      if (name.startsWith("Bust") || name.startsWith("Hair") || name.startsWith("Skirt")) continue;
      bone.rotation.set(0, 0, 0);
      if (restPos[name]) {
        bone.position.copy(restPos[name]);
      }
    }

    const deg = Math.PI / 180;
    const t = this.time;

    // --- 1. Living Idle Contrapposto + Breathing + Runtime-Core Parameters ---
    const breath = num(params.ParamBreath, 0.5 + 0.5 * Math.sin(t * 1.9));
    const idleSway = Math.sin(t * 1.15);
    const idleShift = Math.cos(t * 0.58);

    const headYaw = num(params.ParamAngleX, 0) * 0.75 * deg;
    const headPitch = -num(params.ParamAngleY, 0) * 0.65 * deg; // ParamAngleY > 0 = look UP (-x)!
    const headRoll = -num(params.ParamAngleZ, 0) * 0.72 * deg;

    const bodyYaw = num(params.ParamBodyAngleX, 0) * 1.15 * deg;
    const bodyPitch = -num(params.ParamBodyAngleY, 0) * 0.85 * deg;
    const bodyRoll = -num(params.ParamBodyAngleZ, 0) * 0.85 * deg;

    const hipSwayParam = num(params.ParamHipSway, 0);      // -15..15
    const legShiftParam = num(params.ParamLegShift, 0);    // -15..15

    // Subtle living contrapposto hip shift + canonical ParamHipSway / ParamLegShift
    boneMap.Hips.position.x = idleSway * 0.011 + hipSwayParam * 0.0028;
    boneMap.Hips.position.y = restPos.Hips.y + breath * 0.004 - Math.abs(idleSway) * 0.002;
    boneMap.Hips.rotation.set(
      0.015,
      bodyYaw * 0.45 + idleShift * 0.035,
      idleSway * 0.032 + bodyRoll * 0.35 + hipSwayParam * 0.006
    );

    boneMap.Spine.rotation.set(bodyPitch * 0.35 - breath * 0.015, bodyYaw * 0.30, -idleSway * 0.022 + bodyRoll * 0.35);
    boneMap.Chest.rotation.set(bodyPitch * 0.35 - breath * 0.024, bodyYaw * 0.25, bodyRoll * 0.30);
    boneMap.UpperChest.rotation.set(-breath * 0.018, 0, 0);

    boneMap.Neck.rotation.set(headPitch * 0.35, headYaw * 0.35, headRoll * 0.32);
    boneMap.Head.rotation.set(headPitch * 0.65, headYaw * 0.65, headRoll * 0.68);

    // Base natural relaxed feminine A-stance arms (down along sides, gentle elbow bend, soft wrist curve!)
    // Left arm (+X bind): z < 0 lowers down; y < 0 bends forward (+Z)
    // Right arm (-X bind): z > 0 lowers down; y > 0 bends forward (+Z)
    let armL = {
      clavZ: -0.05 + breath * 0.016,
      upX: 0.08,
      upY: -0.06,
      upZ: -1.19 + Math.sin(t * 1.3 + 0.4) * 0.018,
      foreX: -0.22,
      foreY: -0.20,
      foreZ: -0.06,
      handX: 0,
      handY: 0.04 * Math.sin(t * 1.5),
      handZ: -0.08,
    };
    let armR = {
      clavZ: 0.05 - breath * 0.016,
      upX: 0.08,
      upY: 0.06,
      upZ: 1.19 - Math.sin(t * 1.3) * 0.018,
      foreX: -0.22,
      foreY: 0.20,
      foreZ: 0.06,
      handX: 0,
      handY: -0.04 * Math.sin(t * 1.5 + 0.6),
      handZ: 0.08,
    };

    // Base relaxed legs (subtle feminine stance + ParamLegShift)
    let legL = {
      upX: -0.02,
      upY: 0.03,
      upZ: 0.028 - idleSway * 0.025 + legShiftParam * 0.004,
      lowX: 0.04 + Math.max(0, legShiftParam) * 0.012,
      footX: -0.02,
      footZ: -0.02,
      toesX: 0,
    };
    let legR = {
      upX: 0.01,
      upY: -0.03,
      upZ: -0.028 - idleSway * 0.025 + legShiftParam * 0.004,
      lowX: 0.03 + Math.max(0, -legShiftParam) * 0.012,
      footX: -0.03,
      footZ: 0.02,
      toesX: 0,
    };

    // Map canonical 31-parameter limb channels (`ParamArmLAngle`, `ParamArmRAngle`, `ParamForearmLAngle`, `ParamForearmRAngle`)!
    // Note: in `greeting.json` / `poses.json`, `ParamArmRAngle > 25` & `ParamForearmRAngle > 35` = raised waving right arm!
    const armLDeg = num(params.ParamArmLAngle, 0);
    const armRDeg = num(params.ParamArmRAngle, 0);
    const foreLDeg = num(params.ParamForearmLAngle, 0);
    const foreRDeg = num(params.ParamForearmRAngle, 0);

    let waveFingerRipple = 0;

    // Only apply raw degree channels when we are in `natural_idle` or a runtime motion clip is driving arms
    if (this.poseId === "natural_idle" || this.poseId === "neutral" || Math.abs(armRDeg) > 18 || Math.abs(armLDeg) > 18) {
      if (armRDeg > 22 && foreRDeg > 25 && this.poseId !== "morning_stretch") {
        // Canonical `greeting.json` wave! Smoothly raise right arm beside cheek with lively articulated wrist + 5 fingers!
        const w = clamp((armRDeg - 15) / 25, 0, 1);
        const waveOsc = (foreRDeg - 45) / 20;
        armR.clavZ = lerp(armR.clavZ, -0.10, w);
        armR.upZ = lerp(armR.upZ, 0.54, w);
        armR.upY = lerp(armR.upY, 0.38, w);
        armR.foreX = lerp(armR.foreX, -1.52, w);
        armR.foreZ = lerp(armR.foreZ, -1.80 + waveOsc * 0.18, w);
        armR.handY = waveOsc * 0.38 + Math.sin(t * 9.2) * 0.34 * w;
        armR.handZ = Math.cos(t * 9.2) * 0.14 * w;
        waveFingerRipple = w;
      } else if (this.poseId === "natural_idle" || this.poseId === "neutral") {
        // Subtle idle/curious/laugh/farewell arm modulation from runtime-core motion clips!
        armL.upZ += -armLDeg * 0.011;
        armR.upZ += -armRDeg * 0.011;
        armL.foreY += -Math.max(0, foreLDeg) * 0.012;
        armR.foreY += Math.max(0, -foreRDeg) * 0.012;
      }
    }

    // --- 2. Apply All 7 Canonical Studio Poses (`model/poses.json`) ---
    const poseRes = this._applyStudioPose(this.poseId, t, { boneMap, armL, armR, legL, legR });
    if (poseRes && poseRes.waveRipple) waveFingerRipple = Math.max(waveFingerRipple, poseRes.waveRipple);

    // --- 3. Apply Active Full-Body 3D Locomotion / Gesture Clip ---
    if (this.locomotion) {
      const res = this._applyLocomotion3D(this.locomotion, { boneMap, restPos, armL, armR, legL, legR });
      if (res && res.waveRipple) waveFingerRipple = Math.max(waveFingerRipple, res.waveRipple);
    }

    // Auto-couple Clavicle elevation gently with raised UpperArm so deltoids always look sculpted & natural!
    if (armL.upZ > -0.6) armL.clavZ += (armL.upZ + 0.6) * 0.16;
    if (armR.upZ < 0.6) armR.clavZ += (armR.upZ - 0.6) * 0.16;

    // Write Arm + Wrist Rotations
    boneMap.ClavicleL.rotation.set(0, 0, armL.clavZ);
    boneMap.UpperArmL.rotation.set(armL.upX, armL.upY, armL.upZ);
    boneMap.ForearmL.rotation.set(armL.foreX, armL.foreY, armL.foreZ);
    boneMap.HandL.rotation.set(armL.handX, armL.handY, armL.handZ);

    boneMap.ClavicleR.rotation.set(0, 0, armR.clavZ);
    boneMap.UpperArmR.rotation.set(armR.upX, armR.upY, armR.upZ);
    boneMap.ForearmR.rotation.set(armR.foreX, armR.foreY, armR.foreZ);
    boneMap.HandR.rotation.set(armR.handX, armR.handY, armR.handZ);

    // Write Leg + Ankle + Toe Rotations
    boneMap.UpperLegL.rotation.set(legL.upX, legL.upY, legL.upZ);
    boneMap.LowerLegL.rotation.set(legL.lowX, 0, 0);
    boneMap.FootL.rotation.set(legL.footX, 0, legL.footZ);
    boneMap.ToesL.rotation.set(legL.toesX, 0, 0);

    boneMap.UpperLegR.rotation.set(legR.upX, legR.upY, legR.upZ);
    boneMap.LowerLegR.rotation.set(legR.lowX, 0, 0);
    boneMap.FootR.rotation.set(legR.footX, 0, legR.footZ);
    boneMap.ToesR.rotation.set(legR.toesX, 0, 0);

    // --- 4. Articulated 20-Bone Finger Posing + Sequential Wave Fan Ripple! ---
    this._applyFingerArticulation(+1, this.handGestureId, t, 0);
    this._applyFingerArticulation(-1, waveFingerRipple > 0.1 ? "open" : this.handGestureId, t, waveFingerRipple);

    this.rig.rootBone.updateWorldMatrix(true, true);
  }

  _applyStudioPose(poseId, t, { boneMap, armL, armR, legL, legR }) {
    if (poseId === "hand_on_hip" || poseId === "hands_on_hips") {
      // Model contrapposto: left hand on hip, right arm gracefully relaxed (or both on `hands_on_hips`)!
      boneMap.Hips.rotation.z += 0.065;
      boneMap.Spine.rotation.z -= 0.05;
      boneMap.Chest.rotation.x -= 0.04;
      boneMap.Head.rotation.z -= 0.06;

      armL.upZ = -0.84;
      armL.upY = 0.22;
      armL.foreZ = -1.28;
      armL.foreY = -0.36;
      armL.handZ = 0.42;

      if (poseId === "hands_on_hips") {
        armR.upZ = 0.84;
        armR.upY = -0.22;
        armR.foreZ = 1.28;
        armR.foreY = 0.36;
        armR.handZ = -0.42;
      } else {
        armR.upZ = 1.16;
        armR.foreY = 0.25;
        armR.handZ = 0.14;
      }

      legL.upZ = 0.055;
      legR.upZ = -0.045;
      legR.lowX = 0.12;
      return null;
    }

    if (poseId === "confident_open") {
      // Both hands akimbo on hips + proud chest lift!
      boneMap.Hips.rotation.z -= 0.055;
      boneMap.Chest.rotation.x -= 0.06;
      boneMap.Head.rotation.x -= 0.05;

      armL.upZ = -0.84;
      armL.upY = 0.22;
      armL.foreZ = -1.28;
      armL.foreY = -0.36;
      armL.handZ = 0.42;

      armR.upZ = 0.84;
      armR.upY = -0.22;
      armR.foreZ = 1.28;
      armR.foreY = 0.36;
      armR.handZ = -0.42;

      legL.upZ = 0.065;
      legR.upZ = -0.065;
      return null;
    }

    if (poseId === "shy_demure" || poseId === "shy_fidget") {
      boneMap.Head.rotation.x += 0.12;
      boneMap.Head.rotation.z += 0.09;
      boneMap.UpperChest.rotation.x += 0.05;
      armL.upZ = -1.08;
      armL.upY = -0.38;
      armL.foreY = -0.78;
      armL.foreZ = 0.22;
      armL.handY = Math.sin(t * 3.5) * 0.12;

      armR.upZ = 1.08;
      armR.upY = 0.38;
      armR.foreY = 0.78;
      armR.foreZ = -0.22;
      armR.handY = -Math.sin(t * 3.5) * 0.12;

      legL.upY = -0.14;
      legR.upY = 0.14;
      return null;
    }

    if (poseId === "protective_cover" || poseId === "arms_crossed") {
      boneMap.Chest.rotation.x += 0.04;
      boneMap.Head.rotation.z -= 0.07;
      armL.upZ = -1.02;
      armL.upY = -0.52;
      armL.foreY = -1.18;
      armL.foreZ = 0.24;

      armR.upZ = 1.00;
      armR.upY = 0.56;
      armR.foreY = 1.22;
      armR.foreZ = -0.28;
      legL.upY = -0.10;
      legR.upY = 0.10;
      return null;
    }

    if (poseId === "friendly_wave" || poseId === "wave_hi") {
      boneMap.Head.rotation.z += 0.11;
      armR.clavZ = -0.10;
      armR.upZ = 0.54;
      armR.upY = 0.38;
      armR.foreX = -1.52;
      armR.foreZ = -1.80 + Math.sin(t * 6.5) * 0.18;
      armR.handY = Math.sin(t * 6.5 - 0.5) * 0.46; // live continuous wrist wave!
      armR.handZ = Math.cos(t * 6.5) * 0.12;
      return { waveRipple: 1.0 };
    }

    if (poseId === "morning_stretch") {
      // Graceful overhead stretch with arched back & flexed wrists!
      boneMap.Spine.rotation.x -= 0.08;
      boneMap.Chest.rotation.x -= 0.10;
      boneMap.Head.rotation.x -= 0.10;
      boneMap.Head.rotation.z += 0.06;

      armL.clavZ = 0.20;
      armL.upZ = 0.38;
      armL.upY = -0.20;
      armL.foreZ = 0.88;
      armL.handZ = -0.35;

      armR.clavZ = -0.20;
      armR.upZ = -0.38;
      armR.upY = 0.20;
      armR.foreZ = -0.88;
      armR.handZ = 0.35;
      return { waveRipple: 0.4 };
    }

    return null;
  }

  _applyLocomotion3D(loc, { boneMap, restPos, armL, armR, legL, legR }) {
    const { id, elapsed, duration } = loc;
    const u = (elapsed % duration) / duration;
    const ph = u * Math.PI * 2;

    if (id === "walk") {
      // Full 3D Feminine Runway / Stride Cycle!
      const s = Math.sin(ph);
      const c = Math.cos(ph);

      // Double-frequency vertical hip bounce + single-frequency lateral contrapposto sway
      boneMap.Hips.position.y = restPos.Hips.y - 0.016 + Math.abs(c) * 0.022;
      boneMap.Hips.position.x = s * 0.024;
      boneMap.Hips.rotation.y = s * 0.13;  // pelvic stride twist
      boneMap.Hips.rotation.z = -s * 0.065; // feminine hip sway!

      // Torso & shoulders counter-rotate smoothly against pelvis!
      boneMap.Spine.rotation.y = -s * 0.08;
      boneMap.Spine.rotation.z = s * 0.045;
      boneMap.Chest.rotation.y = -s * 0.09;
      boneMap.Head.rotation.y += s * 0.03; // keep gaze steady toward viewer!

      // Left & Right Leg Stride (opposite phase!)
      const evalStrideLeg = (phaseAngle) => {
        const sp = Math.sin(phaseAngle);
        const cp = Math.cos(phaseAngle);
        // sp > 0: leg swinging forward (`upX < 0`); sp < 0: leg pushing back (`upX > 0`)
        const upX = -sp * 0.38 + 0.04;
        // Knee bends smoothly during forward swing lift AND cushioned heel-strike!
        const swingKnee = Math.max(0, cp) * 0.62;
        const stanceKnee = Math.max(0, -cp) * 0.12;
        const lowX = swingKnee + stanceKnee;
        // Ankle dorsiflexes on heel strike, plantarflexes on push-off!
        const footX = sp * 0.22 - swingKnee * 0.35;
        const toesX = sp < -0.2 ? (sp + 0.2) * 0.45 : 0;
        return { upX, lowX, footX, toesX };
      };

      const stL = evalStrideLeg(ph);
      const stR = evalStrideLeg(ph + Math.PI);
      legL.upX = stL.upX;
      legL.lowX = stL.lowX;
      legL.footX = stL.footX;
      legL.toesX = stL.toesX;
      legL.upZ = 0.016; // graceful runway track alignment

      legR.upX = stR.upX;
      legR.lowX = stR.lowX;
      legR.footX = stR.footX;
      legR.toesX = stR.toesX;
      legR.upZ = -0.016;

      // Graceful Arm & Wrist Counter-Swing!
      // When Left leg swings forward (s > 0), Right arm swings forward (`armR.upY > 0`) and Left arm swings back (`armL.upY > 0`)!
      armL.upZ = -1.16;
      armL.upY = s * 0.28 - 0.04;
      armL.foreY = -0.22 - Math.max(0, -s) * 0.24;
      armL.handZ = -0.08 + c * 0.12;

      armR.upZ = 1.16;
      armR.upY = s * 0.28 + 0.04;
      armR.foreY = 0.22 + Math.max(0, s) * 0.24;
      armR.handZ = 0.08 - c * 0.12;
      return null;
    }

    if (id === "spin_dance") {
      // Smooth 360° Idol Pirouette Turn (`ease-in-out` + constant spin option) -> flares 3D skirt & hair!
      const env = Math.sin(u * Math.PI);
      const turnAngle = u * Math.PI * 2;
      boneMap.Hips.rotation.y = turnAngle;
      boneMap.Hips.position.y = restPos.Hips.y + env * 0.018;

      // Balletic lifted arms with supple curved wrists!
      armL.clavZ = 0.08 * env;
      armL.upZ = lerp(-1.18, -0.52, env);
      armL.upY = -0.24 * env;
      armL.foreZ = -0.45 * env;
      armL.handZ = -0.25 * env;
      armL.handY = 0.18 * env;

      armR.clavZ = -0.08 * env;
      armR.upZ = lerp(1.18, 0.48, env);
      armR.upY = 0.24 * env;
      armR.foreZ = 0.45 * env;
      armR.handZ = 0.25 * env;
      armR.handY = -0.18 * env;

      // Slight relevé on toes + trailing leg bend!
      legL.footX = 0.22 * env;
      legR.upX = 0.12 * env;
      legR.lowX = 0.34 * env;
      legR.footX = 0.28 * env;
      return { waveRipple: env * 0.5 };
    }

    if (id === "jump") {
      // Anticipation crouch (0..0.24) -> Airborne arc (0.24..0.74) -> Cushioned landing (0.74..1.0)!
      let hipDY = 0;
      let kneeBend = 0;
      let armLift = 0;
      if (u < 0.24) {
        const k = Math.sin((u / 0.24) * Math.PI);
        hipDY = -0.075 * k;
        kneeBend = 0.52 * k;
        armLift = -0.18 * k;
      } else if (u < 0.74) {
        const air = (u - 0.24) / 0.50;
        const arc = Math.sin(air * Math.PI);
        hipDY = 0.165 * arc;
        kneeBend = 0.28 * arc;
        armLift = arc;
      } else {
        const land = Math.sin(((u - 0.74) / 0.26) * Math.PI);
        hipDY = -0.055 * land;
        kneeBend = 0.42 * land;
        armLift = 0.15 * (1 - land);
      }

      boneMap.Hips.position.y = restPos.Hips.y + hipDY;
      legL.upX = -kneeBend * 0.52;
      legL.lowX = kneeBend;
      legL.footX = hipDY > 0.02 ? 0.35 : -kneeBend * 0.42;

      legR.upX = -kneeBend * 0.48;
      legR.lowX = kneeBend * 1.06;
      legR.footX = hipDY > 0.02 ? 0.38 : -kneeBend * 0.42;

      // Joyful raised cheering hands at apex!
      const liftPos = Math.max(0, armLift);
      armL.clavZ = liftPos * 0.16;
      armL.upZ = lerp(-1.18, -0.18, liftPos);
      armL.foreX = lerp(-0.22, -1.40, liftPos);
      armL.foreZ = lerp(-0.06, 0.95, liftPos);
      armL.handY = liftPos * 0.24;

      armR.clavZ = -liftPos * 0.16;
      armR.upZ = lerp(1.18, 0.18, liftPos);
      armR.foreX = lerp(-0.22, -1.40, liftPos);
      armR.foreZ = lerp(0.06, -0.95, liftPos);
      armR.handY = -liftPos * 0.24;
      return { waveRipple: liftPos };
    }

    if (id === "greeting" || id === "farewell") {
      // Smooth raise/lower envelope + articulated multi-joint shoulder/elbow/WRIST/5-FINGER wave!
      const env = u < 0.16 ? u / 0.16 : u > 0.82 ? (1 - u) / 0.18 : 1.0;
      const ease = env * env * (3 - 2 * env);
      const freq = id === "greeting" ? 3.0 : 2.0;
      const waveSin = Math.sin(u * Math.PI * 2 * freq);
      const wristLagSin = Math.sin(u * Math.PI * 2 * freq - 0.65); // natural phase lag in the wrist!

      if (id === "farewell") {
        // Gentle respectful anime bow at beginning!
        const bow = Math.sin(Math.min(1, u * 2.2) * Math.PI) * 0.22;
        boneMap.Spine.rotation.x += bow * 0.55;
        boneMap.Chest.rotation.x += bow * 0.45;
      } else {
        boneMap.Head.rotation.z += 0.12 * ease;
        boneMap.Hips.rotation.z += 0.045 * ease;
      }

      armR.clavZ = lerp(armR.clavZ, -0.10, ease);
      armR.upZ = lerp(armR.upZ, 0.54, ease);
      armR.upY = lerp(armR.upY, 0.38, ease);
      armR.foreX = lerp(armR.foreX, -1.52, ease);
      armR.foreZ = lerp(armR.foreZ, -1.80 + waveSin * 0.22, ease);
      // Lively supple wrist flexion & radial/ulnar wave!
      armR.handY = wristLagSin * 0.48 * ease;
      armR.handZ = Math.cos(u * Math.PI * 2 * freq) * 0.15 * ease;
      return { waveRipple: ease };
    }

    if (id === "laugh") {
      const env = u < 0.15 ? u / 0.15 : u > 0.85 ? (1 - u) / 0.15 : 1.0;
      const giggle = Math.abs(Math.sin(u * Math.PI * 6));
      boneMap.Chest.rotation.x -= giggle * 0.06 * env;
      boneMap.UpperChest.position.y = restPos.UpperChest.y + giggle * 0.008 * env;
      boneMap.Head.rotation.x -= 0.08 * env;
      boneMap.Head.rotation.z += Math.sin(u * Math.PI * 3) * 0.08 * env;

      // Dainty anime hand raised politely near cheek/lips!
      armR.upZ = lerp(armR.upZ, 0.82, env);
      armR.upY = lerp(armR.upY, 0.52, env);
      armR.foreY = lerp(armR.foreY, 1.38, env);
      armR.foreZ = lerp(armR.foreZ, -0.88, env);
      armR.handZ = -0.22 * env;
      return null;
    }

    if (id === "curious") {
      const env = Math.sin(u * Math.PI);
      // Lean forward curiously toward the viewer (`+Z`) with hands clasped behind back!
      boneMap.Spine.rotation.x += 0.16 * env;
      boneMap.Chest.rotation.x += 0.12 * env;
      boneMap.Head.rotation.x -= 0.22 * env; // look up at viewer!
      boneMap.Head.rotation.z -= 0.20 * env; // adorable inquisitive head tilt!

      armL.upZ = lerp(armL.upZ, -1.12, env);
      armL.upY = lerp(armL.upY, 0.38, env);
      armL.foreY = lerp(armL.foreY, 0.65, env);

      armR.upZ = lerp(armR.upZ, 1.12, env);
      armR.upY = lerp(armR.upY, -0.38, env);
      armR.foreY = lerp(armR.foreY, -0.65, env);
      return null;
    }

    return null;
  }

  /**
   * Articulate all 10 finger bones on Left (`side = +1`) or Right (`side = -1`) hand!
   */
  _applyFingerArticulation(side, gestureId, time, waveRipple = 0) {
    const preset = HAND_GESTURES[gestureId] || HAND_GESTURES.natural;
    const prefix = side > 0 ? "L" : "R";
    const { boneMap } = this.rig;

    // Sign convention:
    // Left fingers (+X bind) curl into -Y palm with rotation.z < 0 (curlSign = -1)
    // Right fingers (-X bind) curl into -Y palm with rotation.z > 0 (curlSign = +1)
    const curlSign = side > 0 ? -1 : +1;

    const fingerNames = ["Thumb", "Index", "Middle", "Ring", "Pinky"];
    const spreadFactors = [-0.8, -0.9, -0.25, 0.45, 1.15];

    for (let i = 0; i < 5; i++) {
      const name = fingerNames[i];
      const b1 = boneMap[`${name}${prefix}1`];
      const b2 = boneMap[`${name}${prefix}2`];
      if (!b1 || !b2) continue;

      // Subtle living micro-breathing + sequential wave fan ripple when waving!
      const micro = Math.sin(time * 2.1 + i * 0.55) * 0.035;
      const ripple = waveRipple > 0 ? (0.5 + 0.5 * Math.sin(time * 9.5 - i * 0.48)) * 0.26 * waveRipple : 0;

      const curlAmt = clamp(preset.curls[i] + micro + ripple, 0, 1.15);
      const spreadAmt = (preset.spread + waveRipple * 0.08) * spreadFactors[i] * side;

      if (i === 0) {
        // Thumb opposes obliquely into palm!
        b1.rotation.set(0, -curlSign * curlAmt * 0.55, curlSign * curlAmt * 0.45);
        b2.rotation.set(0, -curlSign * curlAmt * 0.65, curlSign * curlAmt * 0.35);
      } else {
        b1.rotation.set(0, spreadAmt, curlSign * curlAmt * 1.12);
        b2.rotation.set(0, 0, curlSign * curlAmt * 1.25);
      }
    }
  }
}

function num(v, fallback) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}
