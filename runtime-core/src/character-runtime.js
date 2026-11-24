import { createBlinkController } from "./blink-controller.js";
import { validateCharacterContract } from "./contract-validator.js";
import { createMotionPlayer, validateMotionClip } from "./motion-player.js";
import { createCharacterMapper } from "./parameter-mapper.js";
import { createSecondaryPhysicsSolver } from "./secondary-physics.js";

const finite = (value) => typeof value === "number" && Number.isFinite(value);
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const lerp = (from, to, weight) => from + (to - from) * weight;

const GAZE_IDS = ["ParamEyeBallX", "ParamEyeBallY"];
const EYE_OPEN_IDS = ["ParamEyeLOpen", "ParamEyeROpen"];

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
  contract,
  parameterDefinitions,
  motions = {},
  expressions = {},
  autoBlink = false,
  physicsGroups = null,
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

  const blinkController = autoBlink
    ? createBlinkController(typeof autoBlink === "object" ? autoBlink : {})
    : null;
  const physicsSolver = physicsGroups
    ? createSecondaryPhysicsSolver({ physicsGroups, parameterDefinitions })
    : null;

  let idleMotion = null;
  let activeMotion = null;
  let motionWeight = 0;

  let baseExpressionName = null;
  let expressionFrom = {};
  let expressionTo = {};
  let expressionWeight = 1;
  let expressionElapsed = 0;
  let expressionDuration = 0;
  let expressionName = null;
  let temporaryHold = null;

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

  function startExpressionTransition(targetName, targetLayer, durationMs) {
    expressionFrom = currentExpressionLayer();
    expressionTo = targetLayer;
    expressionElapsed = 0;
    expressionDuration = durationMs;
    expressionWeight = durationMs === 0 ? 1 : 0;
    expressionName = targetName;
  }

  function setExpression(name, { fadeMs, holdMs, fadeOutMs } = {}) {
    if (!Object.hasOwn(expressions, name)) throw new RangeError(`Unknown expression: ${name}`);
    const defaultFadeIn = (expressions[name].FadeInTime ?? 0.25) * 1000;
    const nextDuration = fadeMs === undefined ? defaultFadeIn : fadeMs;
    if (!finite(nextDuration) || nextDuration < 0) throw new TypeError("fadeMs must be finite and non-negative");

    if (holdMs !== undefined) {
      if (!finite(holdMs) || holdMs < 0) throw new TypeError("holdMs must be finite and non-negative");
      const resolvedFadeOut = fadeOutMs === undefined
        ? (expressions[name].FadeOutTime ?? 0.35) * 1000
        : fadeOutMs;
      if (!finite(resolvedFadeOut) || resolvedFadeOut < 0) {
        throw new TypeError("fadeOutMs must be finite and non-negative");
      }
      temporaryHold = {
        remainingMs: holdMs,
        fadeOutMs: resolvedFadeOut,
        returnExpression: baseExpressionName,
      };
    } else {
      baseExpressionName = name;
      temporaryHold = null;
    }

    startExpressionTransition(name, expressionFrame(expressions[name]), nextDuration);
    return name;
  }

  function createSlot(name, clip) {
    const player = createMotionPlayer({ clip, parameterDefinitions });
    player.play();
    return {
      name,
      clip,
      player,
      fadeElapsed: 0,
      weight: clip.fadeInMs > 0 ? 0 : 1,
      fadeOut: false,
    };
  }

  function setIdleMotion(name) {
    if (name === null) {
      idleMotion = null;
      return null;
    }
    if (!Object.hasOwn(motions, name)) throw new RangeError(`Unknown motion: ${name}`);
    const clip = motions[name];
    if (!clip.loop) throw new TypeError(`Idle motion ${name} must be a looping clip`);
    idleMotion = createSlot(name, clip);
    if (!activeMotion) motionWeight = idleMotion.weight;
    return idleMotion.player.getFrame();
  }

  function playMotion(name, { restart = true, respectPriority = false } = {}) {
    if (!Object.hasOwn(motions, name)) throw new RangeError(`Unknown motion: ${name}`);
    const clip = motions[name];
    const nextPriority = clip.priority ?? 0;

    if (respectPriority && activeMotion && !activeMotion.fadeOut) {
      const currentPriority = activeMotion.clip.priority ?? 0;
      if (currentPriority > nextPriority) {
        if (clip.loop && idleMotion?.name !== name) {
          idleMotion = createSlot(name, clip);
        }
        return null;
      }
    }

    if (clip.loop) {
      if (idleMotion?.name === name && !activeMotion && !restart) {
        return idleMotion.player.getFrame();
      }
      idleMotion = createSlot(name, clip);
      activeMotion = null;
      motionWeight = idleMotion.weight;
      return idleMotion.player.getFrame();
    }

    if (activeMotion?.name === name && !restart) return activeMotion.player.getFrame();
    activeMotion = createSlot(name, clip);
    motionWeight = activeMotion.weight;
    return activeMotion.player.getFrame();
  }

  function stopMotion({ includeIdle = true } = {}) {
    let stopped = false;
    if (activeMotion) {
      activeMotion.fadeOut = true;
      activeMotion.player.pause();
      activeMotion.fadeElapsed = 0;
      stopped = true;
    }
    if (includeIdle && idleMotion) {
      idleMotion.fadeOut = true;
      idleMotion.player.pause();
      idleMotion.fadeElapsed = 0;
      stopped = true;
    }
    return stopped;
  }

  function advanceMotionSlot(slot, deltaMs) {
    if (!slot) return null;
    const { clip } = slot;
    if (!slot.fadeOut) {
      slot.player.update(deltaMs);
      slot.fadeElapsed += deltaMs;
      slot.weight = clip.fadeInMs > 0 ? Math.min(1, slot.fadeElapsed / clip.fadeInMs) : 1;
      if (!clip.loop && !slot.player.isPlaying()) {
        slot.fadeOut = true;
        slot.fadeElapsed = 0;
      }
    } else {
      slot.fadeElapsed += deltaMs;
      const fadeOutMs = clip.fadeOutMs ?? 0;
      slot.weight = fadeOutMs > 0 ? Math.max(0, 1 - slot.fadeElapsed / fadeOutMs) : 0;
      if (slot.weight === 0) return null;
    }
    return slot;
  }

  function update(input = {}, deltaMs = 16.67) {
    if (!finite(deltaMs) || deltaMs < 0) throw new TypeError("deltaMs must be finite and non-negative");
    const frame = Object.fromEntries(parameterDefinitions.map((item) => [item.id, item.default]));
    const trackedFrame = mapper.update(input, deltaMs);
    Object.assign(frame, trackedFrame);

    idleMotion = advanceMotionSlot(idleMotion, deltaMs);
    activeMotion = advanceMotionSlot(activeMotion, deltaMs);

    const foregroundWeight = activeMotion ? activeMotion.weight : 0;
    if (idleMotion) {
      const effectiveIdleWeight = idleMotion.weight * (1 - foregroundWeight);
      applyWeightedLayer(frame, idleMotion.player.getFrame(), definitions, effectiveIdleWeight);
    }

    if (expressionDuration > 0 && expressionWeight < 1) {
      expressionElapsed += deltaMs;
      expressionWeight = Math.min(1, expressionElapsed / expressionDuration);
    } else if (temporaryHold && expressionWeight >= 1) {
      temporaryHold.remainingMs -= deltaMs;
      if (temporaryHold.remainingMs <= 0) {
        const returnName = temporaryHold.returnExpression;
        const returnFadeMs = temporaryHold.fadeOutMs;
        temporaryHold = null;
        const returnLayer = returnName ? expressionFrame(expressions[returnName]) : {};
        startExpressionTransition(returnName, returnLayer, returnFadeMs);
      }
    }

    const expLayer = currentExpressionLayer();
    applyWeightedLayer(frame, expLayer, definitions, 1);

    // Apply foreground one-shot motion AFTER base expression so deliberate animations
    // (`greeting`, `laugh`, `blink`, `curious`, `farewell`) express their full facial
    // and body choreography even when `neutral` (Overwrite) is active!
    if (activeMotion) {
      applyWeightedLayer(frame, activeMotion.player.getFrame(), definitions, activeMotion.weight);
    }
    motionWeight = activeMotion ? activeMotion.weight : (idleMotion ? idleMotion.weight : 0);

    // Preserve live gaze, live blink closure, and live speech opening alongside expressions
    for (const gazeId of GAZE_IDS) {
      if (definitions.has(gazeId) && Object.hasOwn(expLayer, gazeId) && finite(trackedFrame[gazeId])) {
        const def = definitions.get(gazeId);
        const liveOffset = trackedFrame[gazeId] - def.default;
        if (liveOffset !== 0) {
          frame[gazeId] = clamp(frame[gazeId] + liveOffset, def.min, def.max);
        }
      }
    }
    for (const eyeId of EYE_OPEN_IDS) {
      if (definitions.has(eyeId) && finite(trackedFrame[eyeId])) {
        const def = definitions.get(eyeId);
        frame[eyeId] = clamp(Math.min(frame[eyeId], trackedFrame[eyeId]), def.min, def.max);
      }
    }
    if (definitions.has("ParamMouthOpenY") && finite(trackedFrame.ParamMouthOpenY)) {
      const def = definitions.get("ParamMouthOpenY");
      frame.ParamMouthOpenY = clamp(Math.max(frame.ParamMouthOpenY, trackedFrame.ParamMouthOpenY), def.min, def.max);
    }

    if (blinkController) {
      const blinkState = blinkController.update(deltaMs, {
        leftEyeOpen: frame.ParamEyeLOpen ?? 1,
        rightEyeOpen: frame.ParamEyeROpen ?? 1,
      });
      if (definitions.has("ParamEyeLOpen")) frame.ParamEyeLOpen = blinkState.ParamEyeLOpen;
      if (definitions.has("ParamEyeROpen")) frame.ParamEyeROpen = blinkState.ParamEyeROpen;
    }

    if (contract.audio) {
      const raw = input[contract.audio.input ?? "audio.mouthOpen"];
      if (finite(raw)) {
        const range = contract.audio.range ?? [0, 1];
        const definition = definitions.get(contract.audio.parameter);
        const normalized = clamp(raw, range[0], range[1]);
        frame[contract.audio.parameter] = clamp(normalized, definition.min, definition.max);
      }
    }

    const simulatedPhysics = physicsSolver ? physicsSolver.update(frame, deltaMs) : null;
    if (simulatedPhysics) {
      for (const [paramId, simValue] of Object.entries(simulatedPhysics)) {
        const definition = definitions.get(paramId);
        if (definition && finite(simValue)) {
          frame[paramId] = clamp(simValue, definition.min, definition.max);
        }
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
    blinkController?.reset();
    physicsSolver?.reset();
    idleMotion = null;
    activeMotion = null;
    motionWeight = 0;
    baseExpressionName = null;
    expressionFrom = {};
    expressionTo = {};
    expressionWeight = 1;
    expressionElapsed = 0;
    expressionDuration = 0;
    expressionName = null;
    temporaryHold = null;
    lastFrame = Object.fromEntries(parameterDefinitions.map((item) => [item.id, item.default]));
    return { ...lastFrame };
  }

  return {
    update,
    playMotion,
    setIdleMotion,
    stopMotion,
    setExpression,
    triggerBlink: () => blinkController?.triggerBlink() ?? false,
    reset,
    getState: () => ({ ...lastFrame }),
    getStatus: () => ({
      motion: activeMotion?.name ?? idleMotion?.name ?? null,
      idleMotion: idleMotion?.name ?? null,
      motionWeight,
      motionPlaying: activeMotion
        ? activeMotion.player.isPlaying()
        : (idleMotion?.player.isPlaying() ?? false),
      expression: expressionName,
      baseExpression: baseExpressionName,
      expressionWeight,
      blinking: blinkController?.isBlinking() ?? false,
    }),
  };
}
