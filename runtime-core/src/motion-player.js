const EASINGS = new Set(["linear", "smoothstep", "hold"]);
const finite = (value) => typeof value === "number" && Number.isFinite(value);

export function validateMotionClip(clip, parameterDefinitions) {
  const errors = [];
  if (!clip || typeof clip !== "object" || Array.isArray(clip)) return ["Motion clip must be an object"];
  if (typeof clip.id !== "string" || !clip.id.trim()) errors.push("Motion clip requires an id");
  if (!finite(clip.durationMs) || clip.durationMs <= 0) errors.push("durationMs must be a positive finite number");
  if (typeof clip.loop !== "boolean") errors.push("loop must be a boolean");
  if (!Array.isArray(parameterDefinitions)) return [...errors, "Parameter definitions must be an array"];
  const definitions = new Map(parameterDefinitions.map((item) => [item?.id, item]));
  if (!Array.isArray(clip.tracks) || clip.tracks.length === 0) {
    errors.push("Motion clip must contain at least one track");
    return errors;
  }
  const seen = new Set();
  for (const [index, track] of clip.tracks.entries()) {
    if (!track || typeof track !== "object") {
      errors.push(`Track #${index + 1} must be an object`);
      continue;
    }
    if (typeof track.parameter !== "string" || !definitions.has(track.parameter)) {
      errors.push(`Track #${index + 1} references unknown parameter: ${String(track.parameter)}`);
      continue;
    }
    if (seen.has(track.parameter)) errors.push(`Duplicate motion track: ${track.parameter}`);
    seen.add(track.parameter);
    const definition = definitions.get(track.parameter);
    if (!Array.isArray(track.keyframes) || track.keyframes.length < 2) {
      errors.push(`Track ${track.parameter} must contain at least two keyframes`);
      continue;
    }
    let previousTime = -Infinity;
    for (const [frameIndex, frame] of track.keyframes.entries()) {
      if (!frame || !finite(frame.timeMs) || !finite(frame.value)) {
        errors.push(`Track ${track.parameter} keyframe #${frameIndex + 1} must have finite timeMs/value`);
        continue;
      }
      if (frame.timeMs <= previousTime) errors.push(`Track ${track.parameter} keyframe times must strictly increase`);
      if (frame.timeMs < 0 || frame.timeMs > clip.durationMs) errors.push(`Track ${track.parameter} keyframe time is outside clip duration`);
      if (frame.value < definition.min || frame.value > definition.max) errors.push(`Track ${track.parameter} value exceeds parameter range`);
      if (frame.easing !== undefined && !EASINGS.has(frame.easing)) errors.push(`Track ${track.parameter} has unsupported easing: ${String(frame.easing)}`);
      previousTime = frame.timeMs;
    }
    if (track.keyframes[0]?.timeMs !== 0) errors.push(`Track ${track.parameter} must start at 0ms`);
    if (finite(clip.durationMs) && track.keyframes.at(-1)?.timeMs !== clip.durationMs) errors.push(`Track ${track.parameter} must end at durationMs`);
  }
  return errors;
}

function ease(progress, mode = "linear") {
  if (mode === "hold") return 0;
  if (mode === "smoothstep") return progress * progress * (3 - 2 * progress);
  return progress;
}

export function evaluateMotionClip(clip, elapsedMs, parameterDefinitions) {
  const errors = validateMotionClip(clip, parameterDefinitions);
  if (errors.length) throw new TypeError(`Invalid motion clip:\\n- ${errors.join("\\n- ")}`);
  if (!finite(elapsedMs) || elapsedMs < 0) throw new TypeError("elapsedMs must be finite and non-negative");
  const time = clip.loop ? elapsedMs % clip.durationMs : Math.min(elapsedMs, clip.durationMs);
  const frame = {};
  for (const track of clip.tracks) {
    const keys = track.keyframes;
    let left = keys[0];
    let right = keys[1];
    for (let index = 1; index < keys.length; index += 1) {
      if (time <= keys[index].timeMs) {
        left = keys[index - 1];
        right = keys[index];
        break;
      }
      left = keys[index - 1];
      right = keys[index];
    }
    const span = right.timeMs - left.timeMs;
    const progress = span === 0 ? 1 : (time - left.timeMs) / span;
    const amount = ease(Math.max(0, Math.min(1, progress)), left.easing);
    frame[track.parameter] = left.value + (right.value - left.value) * amount;
  }
  return frame;
}

export function createMotionPlayer({ clip, parameterDefinitions }) {
  const errors = validateMotionClip(clip, parameterDefinitions);
  if (errors.length) throw new TypeError(`Invalid motion clip:\\n- ${errors.join("\\n- ")}`);
  let positionMs = 0;
  let playing = false;
  return {
    play({ restart = true } = {}) {
      if (restart) positionMs = 0;
      playing = true;
      return evaluateMotionClip(clip, positionMs, parameterDefinitions);
    },
    pause() { playing = false; return this.getFrame(); },
    stop() { playing = false; positionMs = 0; return this.getFrame(); },
    seek(timeMs) {
      if (!finite(timeMs) || timeMs < 0) throw new TypeError("seek time must be finite and non-negative");
      positionMs = clip.loop ? timeMs % clip.durationMs : Math.min(timeMs, clip.durationMs);
      return this.getFrame();
    },
    update(deltaMs) {
      if (!finite(deltaMs) || deltaMs < 0) throw new TypeError("deltaMs must be finite and non-negative");
      if (playing) {
        positionMs += deltaMs;
        if (!clip.loop && positionMs >= clip.durationMs) {
          positionMs = clip.durationMs;
          playing = false;
        } else if (clip.loop) {
          positionMs %= clip.durationMs;
        }
      }
      return this.getFrame();
    },
    getFrame() { return evaluateMotionClip(clip, positionMs, parameterDefinitions); },
    getTime() { return positionMs; },
    isPlaying() { return playing; },
  };
}
