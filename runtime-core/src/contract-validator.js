const isFiniteNumber = (value) => typeof value === "number" && Number.isFinite(value);

function isRange(value) {
  return Array.isArray(value) && value.length === 2 &&
    value.every(isFiniteNumber) && value[0] <= value[1];
}

/** Validate the complete renderer-neutral contract against parameter definitions. */
export function validateCharacterContract(contract, parameterDefinitions) {
  const errors = [];
  if (!contract || typeof contract !== "object" || Array.isArray(contract)) {
    return ["Contract must be an object"];
  }
  if (!Array.isArray(parameterDefinitions)) return ["Parameter definitions must be an array"];

  const parameters = new Map();
  for (const [index, parameter] of parameterDefinitions.entries()) {
    if (!parameter || typeof parameter.id !== "string" || !parameter.id.trim()) {
      errors.push(`Parameter #${index + 1} has an invalid ID`);
      continue;
    }
    if (parameters.has(parameter.id)) {
      errors.push(`Duplicate parameter ID: ${parameter.id}`);
      continue;
    }
    if (![parameter.min, parameter.default, parameter.max].every(isFiniteNumber) ||
        parameter.min > parameter.default || parameter.default > parameter.max) {
      errors.push(`Invalid parameter range/default: ${parameter.id}`);
      continue;
    }
    parameters.set(parameter.id, parameter);
  }

  if (!Array.isArray(contract.inputs)) {
    errors.push("Contract inputs must be an array");
  } else {
    const inputNames = new Set();
    const mappedParameters = new Set();
    for (const [index, mapping] of contract.inputs.entries()) {
      if (!mapping || typeof mapping !== "object") {
        errors.push(`Input mapping #${index + 1} must be an object`);
        continue;
      }
      const { input, parameter, inputRange, parameterRange } = mapping;
      if (typeof input !== "string" || !input.trim()) {
        errors.push(`Input mapping #${index + 1} has an invalid input name`);
      } else if (inputNames.has(input)) {
        errors.push(`Duplicate runtime input: ${input}`);
      } else {
        inputNames.add(input);
      }
      if (typeof parameter !== "string" || !parameters.has(parameter)) {
        errors.push(`Input ${String(input)} references unknown parameter: ${String(parameter)}`);
      } else if (mappedParameters.has(parameter)) {
        errors.push(`Duplicate parameter mapping: ${parameter}`);
      } else {
        mappedParameters.add(parameter);
      }
      if (!isRange(inputRange)) errors.push(`Input ${String(input)} has an invalid inputRange`);
      if (!isRange(parameterRange)) {
        errors.push(`Input ${String(input)} has an invalid parameterRange`);
      } else if (typeof parameter === "string" && parameters.has(parameter)) {
        const definition = parameters.get(parameter);
        if (parameterRange[0] < definition.min || parameterRange[1] > definition.max) {
          errors.push(`Input ${String(input)} exceeds parameter range: ${parameter}`);
        }
      }
    }
  }

  if (!contract.smoothing || typeof contract.smoothing !== "object" ||
      Array.isArray(contract.smoothing)) {
    errors.push("Contract smoothing must be an object");
  } else {
    for (const [key, value] of Object.entries(contract.smoothing)) {
      if (!isFiniteNumber(value) || value < 0) errors.push(`Invalid smoothing time constant: ${key}`);
    }
  }

  if (!Array.isArray(contract.expressionTriggers)) {
    errors.push("Expression triggers must be an array");
  } else {
    const events = new Set();
    for (const [index, trigger] of contract.expressionTriggers.entries()) {
      if (!trigger || typeof trigger !== "object" ||
          typeof trigger.event !== "string" || !trigger.event.trim()) {
        errors.push(`Expression trigger #${index + 1} has an invalid event`);
        continue;
      }
      if (events.has(trigger.event)) errors.push(`Duplicate expression event: ${trigger.event}`);
      events.add(trigger.event);
      const file = trigger.file;
      if (typeof file !== "string" || !file.endsWith(".exp3.json") ||
          file.startsWith("/") || file.split(/[\\/]/).includes("..")) {
        errors.push(`Unsafe expression file for event: ${trigger.event}`);
      }
    }
  }

  if (!Array.isArray(contract.physicsDrivers)) {
    errors.push("Physics drivers must be an array");
  } else {
    const physicsIds = new Set();
    for (const [index, driver] of contract.physicsDrivers.entries()) {
      if (!driver || typeof driver !== "object") {
        errors.push(`Physics driver #${index + 1} must be an object`);
        continue;
      }
      if (typeof driver.parameter !== "string" || !parameters.has(driver.parameter)) {
        errors.push(`Physics driver references unknown parameter: ${String(driver.parameter)}`);
      }
      if (typeof driver.source !== "string" || !driver.source.trim()) {
        errors.push(`Physics driver #${index + 1} has an invalid source`);
      }
      if (driver.parameter && physicsIds.has(driver.parameter)) {
        errors.push(`Duplicate physics parameter: ${driver.parameter}`);
      }
      if (driver.parameter) physicsIds.add(driver.parameter);
      const definition = parameters.get(driver.parameter);
      if (!isRange(driver.range)) {
        errors.push(`Physics driver #${index + 1} has an invalid range`);
      } else if (definition &&
          (driver.range[0] < definition.min || driver.range[1] > definition.max)) {
        errors.push(`Physics driver exceeds parameter range: ${driver.parameter}`);
      }
    }
  }

  if (contract.audio !== undefined) {
    const audio = contract.audio;
    if (!audio || typeof audio !== "object" ||
        typeof audio.parameter !== "string" || !parameters.has(audio.parameter)) {
      errors.push("Audio mapping references an unknown parameter");
    }
    if (audio && audio.input !== undefined && (typeof audio.input !== "string" || !audio.input.trim())) {
      errors.push("Audio mapping has an invalid input name");
    }
    if (audio && audio.range !== undefined && !isRange(audio.range)) {
      errors.push("Audio mapping has an invalid range");
    }
    if (audio && isRange(audio.range) && parameters.has(audio.parameter)) {
      const definition = parameters.get(audio.parameter);
      if (audio.range[0] < definition.min || audio.range[1] > definition.max) {
        errors.push("Audio mapping exceeds its parameter range");
      }
    }
  }
  return errors;
}
