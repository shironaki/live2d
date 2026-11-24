const finite = (value) => typeof value === "number" && Number.isFinite(value);
const clamp01 = (value) => Math.min(1, Math.max(0, value));
const smoothstep = (t) => t * t * (3 - 2 * t);

/**
 * Host-side automatic blink scheduler following Ai's expression/motion rules:
 * - Randomised interval between blinks (deterministic when a custom `random` fn is supplied).
 * - Smooth close -> brief hold -> smooth reopen curve.
 * - Never interrupts or forces open a deliberate closed/narrowed eye pose below `closedEyeThreshold`.
 */
export function createBlinkController({
  minIntervalMs = 2800,
  maxIntervalMs = 5600,
  closeMs = 75,
  holdMs = 45,
  openMs = 100,
  closedEyeThreshold = 0.25,
  random = Math.random,
} = {}) {
  if (![minIntervalMs, maxIntervalMs, closeMs, holdMs, openMs, closedEyeThreshold].every(finite)) {
    throw new TypeError("Blink timing and threshold options must be finite numbers");
  }
  if (minIntervalMs <= 0 || maxIntervalMs < minIntervalMs) {
    throw new RangeError("Blink interval range must satisfy 0 < minIntervalMs <= maxIntervalMs");
  }
  if (closeMs <= 0 || holdMs < 0 || openMs <= 0) {
    throw new RangeError("closeMs and openMs must be positive; holdMs must be non-negative");
  }
  if (closedEyeThreshold < 0 || closedEyeThreshold > 1) {
    throw new RangeError("closedEyeThreshold must be in [0, 1]");
  }
  if (typeof random !== "function") {
    throw new TypeError("random must be a function returning [0, 1)");
  }

  const totalBlinkMs = closeMs + holdMs + openMs;

  function sampleInterval() {
    const unit = clamp01(Number(random()) || 0);
    return minIntervalMs + unit * (maxIntervalMs - minIntervalMs);
  }

  let cooldownMs = sampleInterval();
  let blinkElapsedMs = null;

  function opennessAt(elapsed) {
    if (elapsed === null) return 1;
    if (elapsed < closeMs) {
      return 1 - smoothstep(clamp01(elapsed / closeMs));
    }
    if (elapsed < closeMs + holdMs) {
      return 0;
    }
    const openProgress = clamp01((elapsed - closeMs - holdMs) / openMs);
    return smoothstep(openProgress);
  }

  function triggerBlink() {
    blinkElapsedMs = 0;
    return true;
  }

  function update(deltaMs = 16.67, { leftEyeOpen = 1, rightEyeOpen = 1, enabled = true } = {}) {
    if (!finite(deltaMs) || deltaMs < 0) {
      throw new TypeError("deltaMs must be finite and non-negative");
    }
    const baseLeft = finite(leftEyeOpen) ? clamp01(leftEyeOpen) : 1;
    const baseRight = finite(rightEyeOpen) ? clamp01(rightEyeOpen) : 1;
    const eyesDeliberatelyClosed =
      baseLeft <= closedEyeThreshold && baseRight <= closedEyeThreshold;

    if (!enabled || eyesDeliberatelyClosed) {
      blinkElapsedMs = null;
      if (cooldownMs <= 0) cooldownMs = sampleInterval();
      return {
        blinking: false,
        openness: 1,
        ParamEyeLOpen: baseLeft,
        ParamEyeROpen: baseRight,
        nextBlinkInMs: cooldownMs,
      };
    }

    let remaining = deltaMs;
    if (blinkElapsedMs === null) {
      if (remaining >= cooldownMs) {
        remaining -= cooldownMs;
        cooldownMs = 0;
        blinkElapsedMs = 0;
      } else {
        cooldownMs -= remaining;
        remaining = 0;
      }
    }

    if (blinkElapsedMs !== null) {
      blinkElapsedMs += remaining;
      if (blinkElapsedMs >= totalBlinkMs) {
        blinkElapsedMs = null;
        cooldownMs = sampleInterval();
      }
    }

    const openness = opennessAt(blinkElapsedMs);
    return {
      blinking: blinkElapsedMs !== null,
      openness,
      ParamEyeLOpen: Math.min(baseLeft, baseLeft * openness),
      ParamEyeROpen: Math.min(baseRight, baseRight * openness),
      nextBlinkInMs: blinkElapsedMs === null ? cooldownMs : 0,
    };
  }

  function reset() {
    blinkElapsedMs = null;
    cooldownMs = sampleInterval();
  }

  return {
    update,
    triggerBlink,
    reset,
    isBlinking: () => blinkElapsedMs !== null,
  };
}
