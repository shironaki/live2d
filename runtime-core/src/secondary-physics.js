const finite = (value) => typeof value === "number" && Number.isFinite(value);
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

/**
 * Validate renderer-neutral secondary physics group definitions (from model/rig_spec.json)
 * against canonical parameter definitions.
 */
export function validatePhysicsGroups(physicsGroups, parameterDefinitions) {
  const errors = [];
  if (!Array.isArray(physicsGroups)) return ["physicsGroups must be an array"];
  if (!Array.isArray(parameterDefinitions)) return ["parameterDefinitions must be an array"];

  const definitions = new Map();
  for (const item of parameterDefinitions) {
    if (item && typeof item.id === "string") definitions.set(item.id, item);
  }

  const seenIds = new Set();
  for (const [index, group] of physicsGroups.entries()) {
    const label = `physicsGroup #${index + 1}`;
    if (!group || typeof group !== "object" || Array.isArray(group)) {
      errors.push(`${label} must be an object`);
      continue;
    }
    if (typeof group.id !== "string" || !group.id.trim()) {
      errors.push(`${label} requires a non-empty id`);
    } else if (seenIds.has(group.id)) {
      errors.push(`Duplicate physicsGroup id: ${group.id}`);
    } else {
      seenIds.add(group.id);
    }
    if (typeof group.input !== "string" || !definitions.has(group.input)) {
      errors.push(`${group.id ?? label} references unknown input parameter: ${String(group.input)}`);
    }
    if (typeof group.output !== "string" || !definitions.has(group.output)) {
      errors.push(`${group.id ?? label} references unknown output parameter: ${String(group.output)}`);
    }
    for (const field of ["stiffness", "damping", "delay"]) {
      if (!finite(group[field]) || group[field] < 0 || group[field] > 1) {
        errors.push(`${group.id ?? label} ${field} must be a finite number in [0, 1]`);
      }
    }
  }
  return errors;
}

/**
 * Deterministic damped spring-lag solver for secondary hair/cloth parameters.
 * Note: This is a renderer-neutral runtime fallback/preview solver driven by
 * model/rig_spec.json; it does not replace Cubism Editor's .physics3.json export.
 */
export function createSecondaryPhysicsSolver({ physicsGroups, parameterDefinitions }) {
  const errors = validatePhysicsGroups(physicsGroups, parameterDefinitions);
  if (errors.length) {
    throw new TypeError(`Invalid physicsGroups:\n- ${errors.join("\n- ")}`);
  }

  const definitions = new Map(parameterDefinitions.map((item) => [item.id, item]));
  const states = physicsGroups.map((group) => {
    const inputDef = definitions.get(group.input);
    const outputDef = definitions.get(group.output);
    const halfSpan = Math.max(1e-6, (inputDef.max - inputDef.min) / 2);
    const outHalfSpan = Math.max(1e-6, (outputDef.max - outputDef.min) / 2);
    return {
      group,
      inputDef,
      outputDef,
      halfSpan,
      outHalfSpan,
      laggedInput: 0,
      position: outputDef.default,
      velocity: 0,
    };
  });

  function stepSingle(state, rawInput, dtSec) {
    const { group, inputDef, outputDef, halfSpan, outHalfSpan } = state;
    const safeInput = finite(rawInput)
      ? clamp(rawInput, inputDef.min, inputDef.max)
      : inputDef.default;
    const normInput = (safeInput - inputDef.default) / halfSpan;

    const delayTau = 0.035 + group.delay * 0.28;
    const lagAlpha = 1 - Math.exp(-dtSec / delayTau);
    const impulse = -(normInput - state.laggedInput) * 1.45 * outHalfSpan;
    state.laggedInput += (normInput - state.laggedInput) * lagAlpha;

    const target = clamp(outputDef.default + impulse, outputDef.min, outputDef.max);
    const omega = 5 + group.stiffness * 14;
    const zeta = 0.72 + group.damping * 0.65;

    const accel = omega * omega * (target - state.position) - 2 * zeta * omega * state.velocity;
    state.velocity += accel * dtSec;
    state.position += state.velocity * dtSec;

    if (state.position < outputDef.min) {
      state.position = outputDef.min;
      if (state.velocity < 0) state.velocity = 0;
    } else if (state.position > outputDef.max) {
      state.position = outputDef.max;
      if (state.velocity > 0) state.velocity = 0;
    }

    if (
      Math.abs(normInput - state.laggedInput) < 1e-5 &&
      Math.abs(state.position - outputDef.default) < 1e-5 &&
      Math.abs(state.velocity) < 1e-5
    ) {
      state.position = outputDef.default;
      state.velocity = 0;
    }
  }

  function update(parameterFrame = {}, deltaMs = 16.67) {
    if (!parameterFrame || typeof parameterFrame !== "object" || Array.isArray(parameterFrame)) {
      throw new TypeError("parameterFrame must be an object keyed by parameter ID");
    }
    if (!finite(deltaMs) || deltaMs < 0) {
      throw new TypeError("deltaMs must be finite and non-negative");
    }

    if (deltaMs > 0) {
      const cappedMs = Math.min(deltaMs, 4000);
      const totalSec = cappedMs / 1000;
      const steps = Math.max(1, Math.ceil(totalSec / (1 / 120)));
      const subDt = totalSec / steps;
      for (let i = 0; i < steps; i += 1) {
        for (const state of states) {
          stepSingle(state, parameterFrame[state.group.input], subDt);
        }
      }
      if (deltaMs > 4000) {
        for (const state of states) {
          const safeInput = finite(parameterFrame[state.group.input])
            ? clamp(parameterFrame[state.group.input], state.inputDef.min, state.inputDef.max)
            : state.inputDef.default;
          state.laggedInput = (safeInput - state.inputDef.default) / state.halfSpan;
          state.position = state.outputDef.default;
          state.velocity = 0;
        }
      }
    }

    const output = {};
    for (const state of states) {
      output[state.group.output] = state.position;
    }
    return output;
  }

  function reset() {
    const output = {};
    for (const state of states) {
      state.laggedInput = 0;
      state.position = state.outputDef.default;
      state.velocity = 0;
      output[state.group.output] = state.position;
    }
    return output;
  }

  function getState() {
    return Object.fromEntries(states.map((state) => [state.group.output, state.position]));
  }

  return { update, reset, getState };
}
