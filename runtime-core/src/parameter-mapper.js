/**
 * Renderer-neutral input mapping for Ai.
 *
 * This module intentionally has no Cubism SDK dependency. A host adapter can
 * pass the returned parameter frame to the SDK after the PSD has been rigged
 * and a real Cubism model has been exported.
 */

const SMOOTHING_KEY_BY_INPUT = {
  head: "headMs",
  body: "bodyMs",
  gaze: "gazeMs",
  blink: "gazeMs",
  face: "expressionMs",
  emotion: "expressionMs",
  speech: "mouthMs",
  idle: "bodyMs",
};

export function clamp(value, min, max) {
  if (!Number.isFinite(value) || !Number.isFinite(min) || !Number.isFinite(max) || min > max) {
    throw new TypeError("clamp expects finite values and min <= max");
  }
  return Math.min(max, Math.max(min, value));
}

export function mapRange(value, inputRange, outputRange) {
  if (!Array.isArray(inputRange) || inputRange.length !== 2 ||
      !Array.isArray(outputRange) || outputRange.length !== 2) {
    throw new TypeError("Ranges must be two-element arrays");
  }
  const [inMin, inMax] = inputRange;
  const [outMin, outMax] = outputRange;
  if (![inMin, inMax, outMin, outMax, value].every(Number.isFinite) ||
      inMin > inMax || outMin > outMax) {
    throw new TypeError("Ranges and value must be finite and ordered");
  }
  if (inMin === inMax) return outMin;
  const ratio = (clamp(value, inMin, inMax) - inMin) / (inMax - inMin);
  return outMin + ratio * (outMax - outMin);
}

export function smoothValue(previous, target, deltaMs, timeConstantMs) {
  if (![previous, target, deltaMs, timeConstantMs].every(Number.isFinite) ||
      deltaMs < 0 || timeConstantMs < 0) {
    throw new TypeError("Smoothing inputs must be finite and non-negative where applicable");
  }
  if (deltaMs === 0) return previous;
  if (timeConstantMs === 0) return target;
  const alpha = 1 - Math.exp(-deltaMs / timeConstantMs);
  return previous + (target - previous) * alpha;
}

function assertDefinitions(parameterDefinitions) {
  if (!Array.isArray(parameterDefinitions)) {
    throw new TypeError("parameterDefinitions must be an array");
  }
  const byId = new Map();
  for (const definition of parameterDefinitions) {
    if (!definition || typeof definition.id !== "string" ||
        ![definition.min, definition.default, definition.max].every(Number.isFinite) ||
        definition.min > definition.default || definition.default > definition.max) {
      throw new TypeError("Invalid parameter definition");
    }
    if (byId.has(definition.id)) throw new TypeError(`Duplicate parameter definition: ${definition.id}`);
    byId.set(definition.id, definition);
  }
  return byId;
}

/**
 * Convert a partial input frame to model parameter values.
 * Missing or invalid inputs ease back toward each parameter's declared default.
 */
export function mapCharacterInputs({
  contract,
  parameterDefinitions,
  input = {},
  previous = {},
  deltaMs = 16.67,
}) {
  if (!contract || !Array.isArray(contract.inputs) || !contract.smoothing) {
    throw new TypeError("A valid input contract is required");
  }
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new TypeError("input must be an object keyed by contract input names");
  }
  if (!previous || typeof previous !== "object" || Array.isArray(previous)) {
    throw new TypeError("previous must be an object keyed by parameter IDs");
  }

  const definitions = assertDefinitions(parameterDefinitions);
  const output = {};
  for (const mapping of contract.inputs) {
    const definition = definitions.get(mapping.parameter);
    if (!definition) throw new Error(`Unknown mapped parameter: ${mapping.parameter}`);
    const raw = input[mapping.input];
    const target = Number.isFinite(raw)
      ? mapRange(raw, mapping.inputRange, mapping.parameterRange)
      : definition.default;
    const prefix = mapping.input.split(".")[0];
    const smoothingKey = SMOOTHING_KEY_BY_INPUT[prefix];
    const configuredMs = smoothingKey ? contract.smoothing[smoothingKey] : 0;
    const timeConstantMs = Number.isFinite(configuredMs) ? configuredMs : 0;
    const prior = Number.isFinite(previous[mapping.parameter])
      ? clamp(previous[mapping.parameter], definition.min, definition.max)
      : definition.default;
    output[mapping.parameter] = clamp(
      smoothValue(prior, target, deltaMs, timeConstantMs),
      definition.min,
      definition.max,
    );
  }
  return output;
}

export function resolveExpression(contract, eventName) {
  if (!contract || !Array.isArray(contract.expressionTriggers)) {
    throw new TypeError("A valid expression trigger list is required");
  }
  const entry = contract.expressionTriggers.find((item) => item.event === eventName);
  return entry ? entry.file : null;
}

export function listPhysicsDrivers(contract) {
  if (!contract || !Array.isArray(contract.physicsDrivers)) {
    throw new TypeError("A valid physics driver list is required");
  }
  return contract.physicsDrivers.map((driver) => ({ ...driver }));
}
