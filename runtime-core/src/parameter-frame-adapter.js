const finite = (value) => typeof value === "number" && Number.isFinite(value);

/**
 * Push one complete renderer-neutral frame into a host-provided model adapter.
 * The adapter methods are an integration contract, not Live2D SDK methods.
 */
export function applyParameterFrame(adapter, frame, parameterDefinitions) {
  if (!adapter || typeof adapter !== "object" ||
      typeof adapter.setParameterValueById !== "function" ||
      typeof adapter.updateAndDraw !== "function") {
    throw new TypeError("adapter must provide setParameterValueById(id, value) and updateAndDraw()");
  }
  if (!frame || typeof frame !== "object" || Array.isArray(frame)) {
    throw new TypeError("frame must be an object keyed by parameter ID");
  }
  if (!Array.isArray(parameterDefinitions) || parameterDefinitions.length === 0) {
    throw new TypeError("parameterDefinitions must be a non-empty array");
  }

  const seen = new Set();
  for (const definition of parameterDefinitions) {
    if (!definition || typeof definition.id !== "string" || seen.has(definition.id) ||
        ![definition.min, definition.default, definition.max].every(finite) ||
        definition.min > definition.default || definition.default > definition.max) {
      throw new TypeError("parameterDefinitions contains an invalid or duplicate definition");
    }
    seen.add(definition.id);
  }

  for (const definition of parameterDefinitions) {
    const candidate = frame[definition.id];
    const value = finite(candidate)
      ? Math.min(definition.max, Math.max(definition.min, candidate))
      : definition.default;
    adapter.setParameterValueById(definition.id, value);
  }
  adapter.updateAndDraw();
  return { appliedParameters: parameterDefinitions.length };
}
