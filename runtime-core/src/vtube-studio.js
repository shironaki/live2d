const API_NAME = "VTubeStudioPublicAPI";
const API_VERSION = "1.0";
const finite = (value) => typeof value === "number" && Number.isFinite(value);

export class VTubeStudioError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = "VTubeStudioError";
    this.details = details;
  }
}

/**
 * Minimal VTube Studio public-API client.
 * Supply a WebSocket-compatible constructor/factory; no token is stored by this module.
 */
export function createVTubeStudioClient({
  socketFactory,
  url = "ws://localhost:8001",
  pluginName = "Ai Living Character",
  pluginDeveloper = "AI Living Character",
  requestTimeoutMs = 10000,
} = {}) {
  if (typeof socketFactory !== "function") throw new TypeError("socketFactory is required");
  if (typeof url !== "string" || !/^wss?:\/\//.test(url)) throw new TypeError("url must be a ws:// or wss:// URL");
  if (!finite(requestTimeoutMs) || requestTimeoutMs <= 0) throw new TypeError("requestTimeoutMs must be positive");
  let socket = null;
  let authenticated = false;
  let sequence = 0;
  const pending = new Map();

  function sendRaw(message) {
    if (!socket || socket.readyState !== 1) throw new VTubeStudioError("VTube Studio socket is not open");
    socket.send(JSON.stringify(message));
  }

  function rejectPending(error) {
    for (const item of pending.values()) {
      clearTimeout(item.timer);
      item.reject(error);
    }
    pending.clear();
  }

  function onMessage(event) {
    let payload;
    try {
      payload = JSON.parse(typeof event?.data === "string" ? event.data : String(event?.data ?? ""));
    } catch {
      return;
    }
    const id = payload?.requestID;
    if (!id || !pending.has(id)) return;
    const item = pending.get(id);
    pending.delete(id);
    clearTimeout(item.timer);
    if (payload.messageType === "APIError" || payload.data?.errorID) {
      item.reject(new VTubeStudioError(payload.data?.message ?? "VTube Studio API request failed", payload.data ?? {}));
    } else {
      item.resolve(payload);
    }
  }

  function request(messageType, data = {}) {
    if (!socket || socket.readyState !== 1) return Promise.reject(new VTubeStudioError("VTube Studio socket is not open"));
    const requestID = `ai-living-character-${++sequence}`;
    const payload = { apiName: API_NAME, apiVersion: API_VERSION, requestID, messageType, data };
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(requestID);
        reject(new VTubeStudioError(`VTube Studio request timed out: ${messageType}`));
      }, requestTimeoutMs);
      pending.set(requestID, { resolve, reject, timer });
      try {
        sendRaw(payload);
      } catch (error) {
        clearTimeout(timer);
        pending.delete(requestID);
        reject(error);
      }
    });
  }

  function requireAuth() {
    if (!authenticated) {
      throw new VTubeStudioError("Authenticate with VTube Studio before calling protected endpoints");
    }
  }

  async function connect() {
    if (socket?.readyState === 1) return;
    if (socket && socket.readyState === 0) throw new VTubeStudioError("Connection is already opening");
    socket = socketFactory(url);
    await new Promise((resolve, reject) => {
      const onOpen = () => { cleanup(); resolve(); };
      const onError = () => { cleanup(); reject(new VTubeStudioError("Could not connect to VTube Studio")); };
      const cleanup = () => {
        if (typeof socket.removeEventListener === "function") {
          socket.removeEventListener("open", onOpen);
          socket.removeEventListener("error", onError);
        } else {
          socket.onopen = null;
          socket.onerror = null;
        }
      };
      if (typeof socket.addEventListener === "function") {
        socket.addEventListener("open", onOpen, { once: true });
        socket.addEventListener("error", onError, { once: true });
      } else {
        socket.onopen = onOpen;
        socket.onerror = onError;
      }
    });
    const messageHandler = (event) => onMessage(event);
    const closeHandler = () => {
      authenticated = false;
      rejectPending(new VTubeStudioError("VTube Studio connection closed"));
      socket = null;
    };
    if (typeof socket.addEventListener === "function") {
      socket.addEventListener("message", messageHandler);
      socket.addEventListener("close", closeHandler);
    } else {
      socket.onmessage = messageHandler;
      socket.onclose = closeHandler;
    }
  }

  async function getApiState() {
    const response = await request("APIStateRequest", {});
    return response.data ?? {};
  }

  async function requestAuthenticationToken() {
    const response = await request("AuthenticationTokenRequest", {
      pluginName, pluginDeveloper,
    });
    const token = response.data?.authenticationToken;
    if (typeof token !== "string" || !token) throw new VTubeStudioError("VTube Studio did not return an authentication token");
    return token;
  }

  async function authenticate(authenticationToken) {
    if (typeof authenticationToken !== "string" || !authenticationToken.trim()) {
      throw new TypeError("authenticationToken must be a non-empty string");
    }
    const response = await request("AuthenticationRequest", {
      pluginName, pluginDeveloper, authenticationToken,
    });
    authenticated = response.data?.authenticated === true;
    if (!authenticated) throw new VTubeStudioError("VTube Studio authentication was not accepted", response.data ?? {});
    return { authenticated: true };
  }

  async function getCurrentModel() {
    requireAuth();
    const response = await request("CurrentModelRequest", {});
    return response.data ?? {};
  }

  async function getInputParameterList() {
    requireAuth();
    const response = await request("InputParameterListRequest", {});
    return response.data ?? {};
  }

  async function createCustomParameter({
    parameterName,
    explanation = "",
    min,
    max,
    defaultValue,
  }) {
    requireAuth();
    if (typeof parameterName !== "string" || !/^[A-Za-z0-9_]{4,32}$/.test(parameterName)) {
      throw new TypeError("parameterName must be 4-32 ASCII alphanumeric/underscore characters");
    }
    if (typeof explanation !== "string" || explanation.length > 256) {
      throw new TypeError("explanation must be a string of at most 256 characters");
    }
    if (![min, max, defaultValue].every(finite) || min > defaultValue || defaultValue > max || min === max) {
      throw new TypeError("min, defaultValue, and max must be finite numbers with min <= defaultValue <= max and min < max");
    }
    const response = await request("ParameterCreationRequest", {
      parameterName,
      explanation,
      min,
      max,
      defaultValue,
    });
    return response.data ?? {};
  }

  async function getHotkeys() {
    requireAuth();
    const response = await request("HotkeysInCurrentModelRequest", {});
    return response.data ?? {};
  }

  async function triggerHotkey(hotkeyID) {
    requireAuth();
    if (typeof hotkeyID !== "string" || !hotkeyID.trim()) {
      throw new TypeError("hotkeyID must be a non-empty string");
    }
    const response = await request("HotkeyTriggerRequest", { hotkeyID });
    return response.data ?? {};
  }

  async function injectParameters(parameterValues, { mode = "set", faceFound } = {}) {
    if (!authenticated) throw new VTubeStudioError("Authenticate with VTube Studio before injecting parameters");
    if (!Array.isArray(parameterValues) || parameterValues.length === 0) {
      throw new TypeError("parameterValues must be a non-empty array");
    }
    if (!["set", "add", "multiply"].includes(mode)) throw new TypeError("Unsupported injection mode");
    if (faceFound !== undefined && typeof faceFound !== "boolean") {
      throw new TypeError("faceFound must be boolean when provided");
    }
    const seen = new Set();
    const values = parameterValues.map((item) => {
      if (!item || typeof item.id !== "string" || !item.id.trim() ||
          !finite(item.value) || !finite(item.weight ?? 1) ||
          (item.weight ?? 1) < 0 || (item.weight ?? 1) > 1) {
        throw new TypeError("Each injected parameter needs id, finite value, and weight in [0, 1]");
      }
      if (seen.has(item.id)) throw new TypeError(`Duplicate injected parameter: ${item.id}`);
      seen.add(item.id);
      return { id: item.id, value: item.value, weight: item.weight ?? 1 };
    });
    const payload = { mode, parameterValues: values };
    if (faceFound !== undefined) payload.faceFound = faceFound;
    return request("InjectParameterDataRequest", payload);
  }

  function disconnect() {
    authenticated = false;
    if (socket && socket.readyState < 2) socket.close();
    socket = null;
    rejectPending(new VTubeStudioError("VTube Studio client disconnected"));
  }

  return {
    connect,
    getApiState,
    requestAuthenticationToken,
    authenticate,
    getCurrentModel,
    getInputParameterList,
    createCustomParameter,
    getHotkeys,
    triggerHotkey,
    injectParameters,
    disconnect,
    isConnected: () => socket?.readyState === 1,
    isAuthenticated: () => authenticated,
  };
}

/**
 * Validate an explicit Cubism -> VTS parameter mapping against canonical parameter
 * definitions and the parameter list returned by VTS InputParameterListRequest.
 */
export function validateVTubeStudioMapping({
  mapping,
  parameterDefinitions,
  availableParameters = [],
}) {
  const errors = [];
  if (!mapping || typeof mapping !== "object" || Array.isArray(mapping) || !Object.keys(mapping).length) {
    return ["mapping must be a non-empty object"];
  }
  if (!Array.isArray(parameterDefinitions)) {
    return ["parameterDefinitions must be an array"];
  }
  if (!Array.isArray(availableParameters)) {
    return ["availableParameters must be an array"];
  }

  const sources = new Map(parameterDefinitions.map((item) => [item?.id, item]));
  const targets = new Map();
  for (const item of availableParameters) {
    if (item && typeof item.name === "string") targets.set(item.name, item);
  }

  const usedTargets = new Set();
  for (const [sourceId, targetName] of Object.entries(mapping)) {
    if (!sources.has(sourceId)) {
      errors.push(`Unknown source parameter ID: ${sourceId}`);
      continue;
    }
    if (typeof targetName !== "string" || !targetName.trim()) {
      errors.push(`Invalid target parameter for ${sourceId}`);
      continue;
    }
    if (usedTargets.has(targetName)) {
      errors.push(`Duplicate VTube Studio target parameter: ${targetName}`);
    }
    usedTargets.add(targetName);

    if (targets.size > 0) {
      const targetDef = targets.get(targetName);
      if (!targetDef) {
        errors.push(`Target parameter not available in loaded VTS model: ${targetName}`);
      } else if (finite(targetDef.min) && finite(targetDef.max)) {
        const src = sources.get(sourceId);
        if (src.min < targetDef.min || src.max > targetDef.max) {
          errors.push(
            `Source ${sourceId} [${src.min}, ${src.max}] exceeds VTS target ${targetName} [${targetDef.min}, ${targetDef.max}]`,
          );
        }
      }
    }
  }
  return errors;
}

/**
 * Map this project's Cubism parameter IDs to VTube Studio input parameter IDs.
 * Mapping is intentionally explicit: validate IDs against the actual VTS model.
 */
export function createVTubeStudioFrameAdapter({ client, mapping }) {
  if (!client || typeof client.injectParameters !== "function") throw new TypeError("A VTube Studio client is required");
  if (!mapping || typeof mapping !== "object" || Array.isArray(mapping) || !Object.keys(mapping).length) {
    throw new TypeError("mapping must map Cubism parameter IDs to VTube Studio parameter IDs");
  }
  const pairs = Object.entries(mapping);
  const targets = new Set();
  for (const [source, target] of pairs) {
    if (!source.trim() || typeof target !== "string" || !target.trim()) throw new TypeError("VTube Studio mapping entries must be non-empty strings");
    if (targets.has(target)) throw new TypeError(`Duplicate VTube Studio target parameter: ${target}`);
    targets.add(target);
  }
  return {
    async pushFrame(frame, { weight = 1, mode = "set", faceFound } = {}) {
      if (!frame || typeof frame !== "object" || Array.isArray(frame)) throw new TypeError("frame must be a parameter object");
      if (!finite(weight) || weight < 0 || weight > 1) throw new TypeError("weight must be in [0, 1]");
      const values = [];
      for (const [source, target] of pairs) {
        if (!finite(frame[source])) throw new TypeError(`Frame is missing finite source parameter: ${source}`);
        values.push({ id: target, value: frame[source], weight });
      }
      const options = { mode };
      if (faceFound !== undefined) options.faceFound = faceFound;
      return client.injectParameters(values, options);
    },
  };
}
