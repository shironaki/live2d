/**
 * Biological 3-Tier Look-At & Full-Body Kinematic Follow Controller.
 *
 * Drives eyes (fast saccadic lock), head (smooth yaw/pitch/roll), and
 * full articulated torso/hips (natural contrapposto follow-through) toward
 * mouse cursor, touchpad gesture, touch point, or any game/UI world target.
 */
function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function damp(current, target, lambda, dt) {
  return current + (target - current) * (1 - Math.exp(-lambda * dt));
}

export function createLookAtController(options = {}) {
  let enabled = options.enabled !== false;
  // Normalized target in [-1..1, -1..1] relative to character gaze origin (eyes)
  // +x = viewer right (character left), +y = up
  let targetX = 0;
  let targetY = 0;
  let targetWeight = 0;
  let lastMoveTime = 0;
  let clock = 0;

  const state = {
    eyeX: 0,
    eyeY: 0,
    headX: 0,
    headY: 0,
    headZ: 0,
    bodyX: 0,
    bodyY: 0,
    bodyZ: 0,
    hipSway: 0,
    saccadeX: 0,
    saccadeY: 0,
    nextSaccadeAt: 1.4,
  };

  /**
   * Set look target in normalized [-1, 1] space (+x right, +y up).
   */
  function setTarget(nx, ny, weight = 1.0) {
    targetX = clamp(Number(nx) || 0, -1.25, 1.25);
    targetY = clamp(Number(ny) || 0, -1.25, 1.25);
    targetWeight = clamp(Number(weight) || 0, 0, 1);
    lastMoveTime = clock;
  }

  /**
   * Convenience helper: convert logical canvas coordinates (e.g. 1500x2500)
   * relative to eye center (750, 324) into normalized look-at vector.
   */
  function setTargetFromCanvasPoint(worldX, worldY, eyeCenterX = 750, eyeCenterY = 324) {
    const nx = clamp((worldX - eyeCenterX) / 420, -1.15, 1.15);
    const ny = clamp((eyeCenterY - worldY) / 460, -1.15, 1.15);
    setTarget(nx, ny, 1.0);
  }

  function clearTarget() {
    targetWeight = 0;
  }

  function setEnabled(flag) {
    enabled = Boolean(flag);
    if (!enabled) clearTarget();
  }

  function step(dtSeconds) {
    const dt = clamp(dtSeconds, 0.001, 0.1);
    clock += dt;

    // Subtle organic micro-saccades so her gaze feels genuinely alive even when still
    if (clock >= state.nextSaccadeAt) {
      const s1 = Math.sin(clock * 12.9898) * 43758.5453;
      const s2 = Math.cos(clock * 78.233) * 19341.123;
      const r1 = (s1 - Math.floor(s1)) * 2 - 1;
      const r2 = (s2 - Math.floor(s2)) * 2 - 1;
      state.saccadeX = r1 * 0.045;
      state.saccadeY = r2 * 0.032;
      state.nextSaccadeAt = clock + 1.2 + Math.abs(r1) * 2.1;
    }

    const activeW = enabled ? targetWeight : 0;
    const tx = targetX * activeW;
    const ty = targetY * activeW;

    // Tier 1: Eyes lock onto cursor almost immediately (~35ms)
    state.eyeX = damp(state.eyeX, clamp(tx * 0.96 + state.saccadeX, -1, 1), 26.0, dt);
    state.eyeY = damp(state.eyeY, clamp(ty * 0.92 + state.saccadeY, -1, 1), 24.0, dt);

    // Tier 2: Head follows smoothly (~140ms) with natural roll coupling
    state.headX = damp(state.headX, clamp(tx * 24.0, -28, 28), 8.5, dt);
    state.headY = damp(state.headY, clamp(ty * 19.0, -24, 24), 7.8, dt);
    state.headZ = damp(state.headZ, clamp(tx * 7.5 - ty * tx * 2.5, -16, 16), 6.5, dt);

    // Tier 3: Full upper & lower body follow-through (~280ms) + contrapposto hip shift
    state.bodyX = damp(state.bodyX, clamp(tx * 7.8, -10, 10), 4.2, dt);
    state.bodyY = damp(state.bodyY, clamp(ty * 5.4, -10, 10), 3.8, dt);
    state.bodyZ = damp(state.bodyZ, clamp(tx * 3.8, -10, 10), 3.6, dt);
    state.hipSway = damp(state.hipSway, clamp(-tx * 6.2, -14, 14), 3.2, dt);

    return {
      trackingInputs: {
        "gaze.x": state.eyeX,
        "gaze.y": state.eyeY,
        "head.yawDegrees": state.headX,
        "head.pitchDegrees": state.headY,
        "head.rollDegrees": state.headZ,
        "body.yawNormalized": state.bodyX / 10,
        "body.pitchNormalized": state.bodyY / 10,
        "body.rollNormalized": state.bodyZ / 10,
      },
      extraParameters: {
        ParamHipSway: state.hipSway,
      },
      idleSeconds: clock - lastMoveTime,
    };
  }

  return {
    setTarget,
    setTargetFromCanvasPoint,
    clearTarget,
    setEnabled,
    isEnabled: () => enabled,
    step,
    getState: () => ({ ...state, enabled, targetX, targetY, targetWeight }),
  };
}
