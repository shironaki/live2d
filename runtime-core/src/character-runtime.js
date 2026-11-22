import { createCharacterMapper } from "./parameter-mapper.js";
import { validateCharacterContract } from "./contract-validator.js";
import { createMotionPlayer, evaluateMotionClip, validateMotionClip } from "./motion-player.js";

const finite = (value) => typeof value === "number" && Number.isFinite(value);
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const lerp = (from, to, weight) => from + (to - from) * weight;

function validateExpression(expression, definitions, name) {
  const errors = [];
  if (!expression || typeof expression !== "object" || Array.isArray(expression)) return ["expression must be an object"];
  if (!Array.isArray(expression.Parameters)) return ["expression.Parameters must be an array"];
  const seen = new Set();
  if (expression.Type !== "Live2D Expression") errors.push(`${name}: Type must be "Live2D Expression"`);
  for (const [index, parameter] of expression.Parameters.entries()) {
    if (!parameter || typeof parameter.Id !== "string" || !definitions.has(parameter.Id)) {
      errors.push(`${name}: parameter #${index + 1} references unknown ID`);
      continue;
    }
    if (seen.has(parameter.Id)) errors.push(`${name}: duplicate parameter ${parameter.Id}`);
    seen.add(parameter.Id);
    const definition = definitions.get(parameter.Id);
    if (!finite(parameter.Value) || parameter.Value < definition.min || parameter.Value > definition.max) {
      errors.push(`${name}: ${parameter.Id} value outside parameter range`);
    }
    if (!["Overwrite", "Add"].includes(parameter.Blend ?? "Overwrite")) {
      errors.push(`${name}: ${parameter.Id} has unsupported blend mode`);
    }
  }
  for (const field of ["FadeInTime", "FadeOutTime"]) {
    if (expression[field] !== undefined && (!finite(expression[field]) || expression[field] < 0)) {
      errors.push(`${name}: ${field} must be finite and non-negative`);
    }
  }
  return errors;
}

function expressionFrame(expression) {
  return Object.fromEntries(expression.Parameters.map((item) => [
    item.Id, { value: item.Value, blend: item.Blend ?? "Overwrite" },
  ]));
}

function applyWeightedLayer(frame, layer, definitions, weight) {
  if (!finite(weight) || weight <= 0) return frame;
  for (const [id, item] of Object.entries(layer)) {
    const definition = definitions.get(id);
    if (!definition) continue;
    const value = typeof item === "number" ? item : item.value;
    const mode = typeof item === "number" ? "Overwrite" : item.blend;
    if (!finite(value)) continue;
    const current = finite(frame[id]) ? frame[id] : definition.default;
    const next = mode === "Add"
      ? current + value * weight
      : lerp(current, value, weight);
    frame[id] = clamp(next, definition.min, definition.max);
  }
  return frame;
}

/**
 * SDK-independent character runtime. It produces a complete parameter frame;
 * a platform adapter is responsible for sending it to Cubism's model API.
 */
export function createCharacterRuntime({
  contract, parameterDefinitions, motions = {}, expressions = {},
}) {
  const contractErrors = validateCharacterContract(contract, parameterDefinitions);
  if (contractErrors.length) throw new TypeError(`Invalid runtime contract:\n- ${contractErrors.join("\n- ")}`);
  if (!Array.isArray(parameterDefinitions)) throw new TypeError("parameterDefinitions must be an array");
  const definitions = new Map(parameterDefinitions.map((item) => [item.id, item]));
  const mapper = createCharacterMapper({ contract, parameterDefinitions });

  if (!motions || typeof motions !== "object" || Array.isArray(motions)) throw new TypeError("motions must be an object keyed by clip name");
  if (!expressions || typeof expressions !== "object" || Array.isArray(expressions)) throw new TypeError("expressions must be an object keyed by expression name");

  for (const [name, clip] of Object.entries(motions)) {
    const errors = validateMotionClip(clip, parameterDefinitions);
    if (errors.length) throw new TypeError(`Invalid motion ${name}:\n- ${errors.join("\n- ")}`);
  }
  for (const [name, expression] of Object.entries(expressions)) {
    const errors = validateExpression(expression, definitions, name);
    if (errors.length) throw new TypeError(`Invalid expression:\n- ${errors.join("\n- ")}`);
  }

  let activeMotion = null;
  let motionWeight = 0;
  let motionFadeOut = false;
  let expressionFrom = {};
  let expressionTo = {};
  let expressionWeight = 1;
  let expressionElapsed = 0;
  let expressionDuration = 0;
  let expressionName = null;
  let lastFrame = Object.fromEntries(parameterDefinitions.map((item) => [item.id, item.default]));

  function currentExpressionLayer() {
    const layer = {};
    const ids = new Set([...Object.keys(expressionFrom), ...Object.keys(expressionTo)]);
    for (const id of ids) {
      const from = expressionFrom[id] ?? { value: definitions.get(id).default, blend: "Overwrite" };
      const to = expressionTo[id] ?? { value: definitions.get(id).default, blend: "Overwrite" };
      layer[id] = { value: lerp(from.value, to.value, expressionWeight), blend: to.blend };
    }
    return layer;
  }

  function setExpression(name, { fadeMs } = {}) {
    if (!Object.hasOwn(expressions, name)) throw new RangeError(`Unknown expression: ${name}`);
    const defaultFade = expressions[name].FadeInTime ?? 0.25;
    const nextDuration = fadeMs === undefined ? defaultFade * 1000 : fadeMs;
    if (!finite(nextDuration) || nextDuration < 0) throw new TypeError("fadeMs must be finite and non-negative");
    const current = currentExpressionLayer();
    expressionFrom = current;
    expressionTo = expressionFrame(expressions[name]);
    expressionElapsed = 0;
    expressionDuration = nextDuration;
    expressionWeight = expressionDuration === 0 ? 1 : 0;
    expressionName = name;
    return name;
  }

  function playMotion(name, { restart = true } = {}) {
    if (!Object.hasOwn(motions, name)) throw new RangeError(`Unknown motion: ${name}`);
    if (activeMotion?.name === name && !restart) return activeMotion.player.getFrame();
    const clip = motions[name];
    const player = createMotionPlayer({ clip, parameterDefinitions });
    player.play();
    activeMotion = { name, clip, player, fadeElapsed: 0, weight: clip.fadeInMs > 0 ? 0 : 1 };
    motionWeight = activeMotion.weight;
    motionFadeOut = false;
    return player.getFrame();
  }

  function stopMotion() {
    if (!activeMotion) return false;
    motionFadeOut = true;
    activeMotion.player.pause();
    activeMotion.fadeElapsed = 0;
    return true;
  }

  function update(input = {}, deltaMs = 16.67) {
    if (!finite(deltaMs) || deltaMs < 0) throw new TypeError("deltaMs must be finite and non-negative");
    const frame = Object.fromEntries(parameterDefinitions.map((item) => [item.id, item.default]));
    Object.assign(frame, mapper.update(input, deltaMs));

    if (activeMotion) {
      const clip = activeMotion.clip;
      if (!motionFadeOut) {
        activeMotion.player.update(deltaMs);
        activeMotion.fadeElapsed += deltaMs;
        activeMotion.weight = clip.fadeInMs > 0
          ? Math.min(1, activeMotion.fadeElapsed / clip.fadeInMs) : 1;
        if (!clip.loop && !activeMotion.player.isPlaying()) {
          motionFadeOut = true;
          activeMotion.fadeElapsed = 0;
        }
      } else {
        activeMotion.fadeElapsed += deltaMs;
        const fadeOutMs = clip.fadeOutMs ?? 0;
        activeMotion.weight = fadeOutMs > 0
          ? Math.max(0, 1 - activeMotion.fadeElapsed / fadeOutMs) : 0;
        if (activeMotion.weight === 0) activeMotion = null;
      }
      if (activeMotion) {
        motionWeight = activeMotion.weight;
        applyWeightedLayer(frame, activeMotion.player.getFrame(), definitions, motionWeight);
      } else {
        motionWeight = 0;
      }
    }

    if (expressionDuration > 0 && expressionWeight < 1) {
      expressionElapsed += deltaMs;
      expressionWeight = Math.min(1, expressionElapsed / expressionDuration);
    }
    applyWeightedLayer(frame, currentExpressionLayer(), definitions, 1);

    if (contract.audio) {
      const raw = input[contract.audio.input ?? "audio.mouthOpen"];
      if (finite(raw)) {
        const range = contract.audio.range ?? [0, 1];
        const definition = definitions.get(contract.audio.parameter);
        const normalized = clamp(raw, range[0], range[1]);
        frame[contract.audio.parameter] = clamp(normalized, definition.min, definition.max);
      }
    }

    for (const driver of contract.physicsDrivers) {
      const raw = input[driver.source];
      if (finite(raw)) {
        const definition = definitions.get(driver.parameter);
        frame[driver.parameter] = clamp(raw, definition.min, definition.max);
      }
    }

    lastFrame = frame;
    return { ...frame };
  }

  function reset() {
    mapper.reset();
    activeMotion = null;
    motionWeight = 0;
    motionFadeOut = false;
    expressionFrom = {};
    expressionTo = {};
    expressionWeight = 1;
    expressionElapsed = 0;
    expressionDuration = 0;
    expressionName = null;
    lastFrame = Object.fromEntries(parameterDefinitions.map((item) => [item.id, item.default]));
    return { ...lastFrame };
  }

  return {
    update,
    playMotion,
    stopMotion,
    setExpression,
    reset,
    getState: () => ({ ...lastFrame }),
    getStatus: () => ({
      motion: activeMotion?.name ?? null,
      motionWeight,
      motionPlaying: activeMotion?.player.isPlaying() ?? false,
      expression: expressionName,
      expressionWeight,
    }),
  };
}
