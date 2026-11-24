/**
 * Pose-Space Joint-Controlled Morph (JCM), Clavicle Auto-Coupling & Forearm Twist Solver for Аи (Ai).
 *
 * Implements the 3D anatomical deformation principles studied from:
 *  - IdaFaber UE5 Skeleton (`clavicle` auto-carry above 20°, `lowerarm_twist_01` anti-candy-wrapper
 *    gradient, flat vs heeled foot stance profiles),
 *  - Blender Studio Human Base Meshes v1.4.1 (olecranon & patella volume preservation, axillary release).
 */

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function smoothstep(edge0, edge1, x) {
  if (edge1 === edge0) return x < edge0 ? 0 : 1;
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

const DEFAULT_FOOT_PROFILES = {
  flat: { mode: "flat", legVMax: 1.0, heelLiftPx: 0.0, archPitchRad: 0.0 },
  boot_enclosed: { mode: "boot_enclosed", legVMax: 0.795, heelLiftPx: 0.0, archPitchRad: 0.0 },
  heeled: { mode: "heeled", legVMax: 0.955, heelLiftPx: -6.5, archPitchRad: (9.5 * Math.PI) / 180 },
};

export function createJcmSolver(anatomySpec = {}) {
  const jcmCfg = anatomySpec.poseSpaceJcmProfiles ?? {};
  const clavCfg = {
    activationStartDeg: 20.0,
    maxArmRaiseDeg: 130.0,
    clavicleCarryRatio: 0.32,
    maxLiftPx: 18.5,
    medialRetractPx: 6.0,
    ...(jcmCfg.clavicleCoupling ?? {}),
  };
  const axillaCfg = {
    activationStartDeg: 25.0,
    fullAtDeg: 115.0,
    axillaLiftPx: 14.0,
    deltoidRoundBulgePx: 5.5,
    ...(jcmCfg.armpitReleaseJcm ?? {}),
  };
  const elbowCfg = {
    activationStartDeg: 15.0,
    midKeyDeg: 90.0,
    fullAtDeg: 135.0,
    olecranonPeakPreserve: 1.0,
    brachioradialisBulgeRatio: 0.085,
    antecubitalCreasePinchGuard: 0.72,
    maxForeshortenRatio: 0.16,
    ...(jcmCfg.elbowFlexJcm ?? {}),
  };
  const twistCfg = {
    proximalCarry: 0.15,
    midForearmCarry: 0.52,
    distalWristCarry: 1.0,
    volumePreservationRatio: 0.96,
    ...(jcmCfg.forearmTwistJcm ?? {}),
  };

  /**
   * Evaluate shoulder-clavicle coupling, armpit release JCM, elbow olecranon/brachioradialis JCM,
   * and distributed forearm twist for either arm (`isLeft = true | false`).
   */
  function evaluateArmPose({
    isLeft = true,
    upperArmDeg = 0,
    forearmDeg = 0,
    wristRad = 0,
    isWaving = false,
  } = {}) {
    const sideSign = isLeft ? 1 : -1;

    let thUpper = (upperArmDeg * 0.68 * Math.PI) / 180;
    let thFore = (forearmDeg * 0.62 * Math.PI) / 180;

    if (!isLeft && isWaving) {
      thUpper = Math.max(thUpper, (32.0 * Math.PI) / 180);
      thFore = (102.0 * Math.PI) / 180;
    }

    const effUpperDeg = Math.abs((thUpper * 180) / Math.PI);
    const effForeDeg = Math.abs((thFore * 180) / Math.PI);

    // Outward/upward arm elevation triggers UE5-style Clavicle auto-elevation (`~32%` carry)
    // Character's Left arm (+X) abducts/raises when thUpper < 0 or high wave; Right arm (-X) when thUpper > 0.
    const outwardRaiseDeg = isLeft
      ? Math.max(0, -(thUpper * 180) / Math.PI)
      : Math.max(0, (thUpper * 180) / Math.PI);
    const totalElevationDeg = Math.max(
      outwardRaiseDeg + (effForeDeg > 55 ? (effForeDeg - 55) * 0.45 : 0),
      effUpperDeg * 0.75,
    );

    const jcmClavicle = smoothstep(clavCfg.activationStartDeg, clavCfg.maxArmRaiseDeg, totalElevationDeg);
    const jcmArmRaise = smoothstep(axillaCfg.activationStartDeg, axillaCfg.fullAtDeg, totalElevationDeg);

    // 2-stage Pose-Space Elbow JCM (`15° -> 90°` mid-key -> `135°` full flexion)
    const elbowMid = smoothstep(elbowCfg.activationStartDeg, elbowCfg.midKeyDeg, effForeDeg);
    const elbowDeep = smoothstep(elbowCfg.midKeyDeg, elbowCfg.fullAtDeg, effForeDeg);
    const jcmElbowFlex = clamp(elbowMid * 0.68 + elbowDeep * 0.32, 0, 1);

    // Clavicle socket shift: elevates shoulder & slightly retracts medially so deltoid never crushes into neck
    const clavicleLiftY = jcmClavicle > 0 ? -clavCfg.maxLiftPx * jcmClavicle : 0;
    const clavicleShiftX = jcmClavicle > 0 ? -sideSign * clavCfg.medialRetractPx * jcmClavicle : 0;
    const clavicleRotRad =
      jcmClavicle > 0
        ? -sideSign * ((totalElevationDeg * clavCfg.clavicleCarryRatio * 0.18 * Math.PI) / 180) * jcmClavicle
        : 0;

    // Armpit contour release & rounded superior deltoid cap
    const axillaLiftPx = jcmArmRaise > 0 ? -axillaCfg.axillaLiftPx * jcmArmRaise : 0;
    const deltoidBulgePx = jcmArmRaise > 0 ? sideSign * axillaCfg.deltoidRoundBulgePx * jcmArmRaise : 0;

    // Olecranon bony tip preservation on outer elbow + brachioradialis muscle fullness on proximal forearm
    const bendSign = thFore >= 0 ? 1 : -1;
    const olecranonOutwardPx =
      effForeDeg > 0
        ? sideSign * 5.6 * elbowCfg.olecranonPeakPreserve * Math.sin(clamp(effForeDeg / 120.0, 0, 1) * Math.PI * 0.68)
        : 0;
    const brachioradialisScale = 1.0 + elbowCfg.brachioradialisBulgeRatio * jcmElbowFlex;
    const antecubitalGuardPx = jcmElbowFlex > 0 ? 4.2 * elbowCfg.antecubitalCreasePinchGuard * jcmElbowFlex : 0;

    // Gentle perspective foreshortening bounded >= 0.84 (never squashes forearm into a stub!)
    const bothInward = isLeft ? upperArmDeg > 5 && forearmDeg > 16 : upperArmDeg < -5 && forearmDeg < -16;
    const foreShorten = bothInward
      ? 1.0 - elbowCfg.maxForeshortenRatio * smoothstep(14, 68, Math.abs(forearmDeg))
      : !isLeft && isWaving
        ? 0.85
        : 1.0 - 0.06 * elbowDeep;

    const crossLiftY = bothInward ? (isLeft ? -13.0 : 8.0) * clamp(Math.abs(forearmDeg) / 55, 0, 1) : 0;

    return {
      thUpper,
      thFore,
      effUpperDeg,
      effForeDeg,
      jcmClavicle,
      jcmArmRaise,
      jcmElbowFlex,
      clavicleShiftX,
      clavicleLiftY,
      clavicleRotRad,
      axillaLiftPx,
      deltoidBulgePx,
      olecranonOutwardPx,
      brachioradialisScale,
      antecubitalGuardPx,
      foreShorten,
      crossLiftY,
      bendSign,
      wristRad,
    };
  }

  /**
   * Distributed forearm twist (`lowerarm_twist_01` equivalent):
   * prevents candy-wrapper volume collapse when wrist rotates during waves/gestures.
   */
  function evaluateForearmTwist(tNorm, wristTwistRad = 0) {
    const t = clamp(tNorm, 0, 1);
    // Piecewise smooth blend: 0.15 at elbow -> 0.52 at mid-forearm -> 1.0 at wrist
    const carry =
      t < 0.5
        ? twistCfg.proximalCarry + (twistCfg.midForearmCarry - twistCfg.proximalCarry) * (t * 2)
        : twistCfg.midForearmCarry + (twistCfg.distalWristCarry - twistCfg.midForearmCarry) * ((t - 0.5) * 2);
    const twistAngle = wristTwistRad * carry;
    // Anti-candy-wrapper volume compensation peaks at mid-forearm when wrist twists
    const midBell = 1 - Math.abs(2 * t - 1);
    const widthScale = 1.0 + 0.048 * Math.abs(Math.sin(wristTwistRad)) * midBell;
    return {
      carry,
      twistAngle,
      widthScale,
    };
  }

  /**
   * Evaluate waist bend JCM, hip inguinal crease JCM, knee patella/calf JCM,
   * and flat vs heeled foot stance profile.
   */
  function evaluateTorsoAndLegJcm({
    bodyRollRad = 0,
    stride = 0,
    kneeFlexNorm = 0,
    footwearId = "none",
  } = {}) {
    const rollDeg = Math.abs((bodyRollRad * 180) / Math.PI);
    const jcmWaistBend = smoothstep(2.0, 16.0, rollDeg);
    const waistVolumeGuardScale = 1.0 + 0.032 * jcmWaistBend;

    const effKnee = clamp(Math.max(Math.abs(stride) * 0.75, kneeFlexNorm), 0, 1);
    const jcmHipFlex = smoothstep(0.08, 0.85, Math.max(0, stride));
    const jcmKneeFlex = smoothstep(0.08, 0.92, effKnee);
    const calfBulgeScale = 1.0 + 0.058 * jcmKneeFlex;
    const patellaPreservePx = 3.2 * jcmKneeFlex;

    let footKey = "flat";
    if (footwearId === "gothic_boots") footKey = "boot_enclosed";
    else if (footwearId === "strap_heels") footKey = "heeled";

    const specFoot = anatomySpec.footStanceProfiles?.[footKey];
    const footProfile = specFoot
      ? {
          mode: footKey,
          legVMax: specFoot.legVMax,
          heelLiftPx: specFoot.heelLiftPx,
          archPitchRad: ((specFoot.archPitchDeg ?? 0) * Math.PI) / 180,
        }
      : DEFAULT_FOOT_PROFILES[footKey];

    return {
      jcmWaistBend,
      waistVolumeGuardScale,
      jcmHipFlex,
      jcmKneeFlex,
      calfBulgeScale,
      patellaPreservePx,
      footProfile,
    };
  }

  return {
    evaluateArmPose,
    evaluateForearmTwist,
    evaluateTorsoAndLegJcm,
  };
}
