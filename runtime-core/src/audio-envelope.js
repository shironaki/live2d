const finite = (value) => typeof value === "number" && Number.isFinite(value);
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

/**
 * Compute normalized root-mean-square (RMS) amplitude of a PCM sample buffer.
 * Supports Float32Array / Array in [-1, 1] or Int16Array in [-32768, 32767].
 */
export function computeRmsEnvelope(samples) {
  if (!samples || typeof samples.length !== "number") {
    throw new TypeError("samples must be an array-like PCM buffer");
  }
  if (samples.length === 0) return 0;

  const isInt16 = samples instanceof Int16Array;
  const scale = isInt16 ? 1 / 32768 : 1;

  let sumSq = 0;
  let validCount = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const raw = samples[i];
    if (!finite(raw)) continue;
    const norm = clamp(raw * scale, -1, 1);
    sumSq += norm * norm;
    validCount += 1;
  }

  if (validCount === 0) return 0;
  return Math.sqrt(sumSq / validCount);
}

/**
 * Stateful real-time voice envelope follower producing [0, 1] `audio.mouthOpen`
 * values suitable for `createCharacterRuntime`. Never stores or logs raw audio.
 */
export function createAudioLipSyncDetector({
  noiseFloor = 0.018,
  ceiling = 0.24,
  attackMs = 35,
  releaseMs = 120,
  curveExponent = 0.8,
} = {}) {
  if (!finite(noiseFloor) || noiseFloor < 0 || noiseFloor >= 1) {
    throw new TypeError("noiseFloor must be in [0, 1)");
  }
  if (!finite(ceiling) || ceiling <= noiseFloor || ceiling > 1) {
    throw new TypeError("ceiling must be > noiseFloor and <= 1");
  }
  if (!finite(attackMs) || attackMs <= 0 || !finite(releaseMs) || releaseMs <= 0) {
    throw new TypeError("attackMs and releaseMs must be positive finite numbers");
  }
  if (!finite(curveExponent) || curveExponent <= 0) {
    throw new TypeError("curveExponent must be a positive finite number");
  }

  let envelope = 0;

  function updateFromRms(rms, deltaMs = 16.67) {
    if (!finite(rms) || rms < 0) throw new TypeError("rms must be a non-negative finite number");
    if (!finite(deltaMs) || deltaMs < 0) throw new TypeError("deltaMs must be a non-negative finite number");

    const gated = rms <= noiseFloor ? 0 : clamp((rms - noiseFloor) / (ceiling - noiseFloor), 0, 1);
    const shaped = gated > 0 ? Math.pow(gated, curveExponent) : 0;

    if (deltaMs === 0) {
      envelope = shaped;
      return envelope;
    }

    const tau = shaped > envelope ? attackMs : releaseMs;
    const alpha = 1 - Math.exp(-deltaMs / tau);
    envelope = clamp(envelope + (shaped - envelope) * alpha, 0, 1);
    if (envelope < 0.002 && shaped === 0) envelope = 0;
    return envelope;
  }

  function updateFromSamples(samples, deltaMs = 16.67) {
    return updateFromRms(computeRmsEnvelope(samples), deltaMs);
  }

  function reset() {
    envelope = 0;
    return envelope;
  }

  return {
    updateFromRms,
    updateFromSamples,
    getValue: () => envelope,
    reset,
  };
}
