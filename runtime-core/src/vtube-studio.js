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

  async function injectParameters(parameterValues, { mode = "set" } = {}) {
    if (!authenticated) throw new VTubeStudioError("Authenticate with VTube Studio before injecting parameters");
    if (!Array.isArray(parameterValues) || parameterValues.length === 0) {
      throw new TypeError("parameterValues must be a non-empty array");
    }
    if (!["set", "add", "multiply"].includes(mode)) throw new TypeError("Unsupported injection mode");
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
    return request("InjectParameterDataRequest", { mode, parameterValues: values });
  }

  function disconnect() {
    authenticated = false;
    if (socket && socket.readyState < 2) socket.close();
    socket = null;
    rejectPending(new VTubeStudioError("VTube Studio client disconnected"));
  }

  return {
    connect,
    requestAuthenticationToken,
    authenticate,
    injectParameters,
    disconnect,
    isConnected: () => socket?.readyState === 1,
    isAuthenticated: () => authenticated,
  };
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
    async pushFrame(frame, { weight = 1, mode = "set" } = {}) {
      if (!frame || typeof frame !== "object" || Array.isArray(frame)) throw new TypeError("frame must be a parameter object");
      if (!finite(weight) || weight < 0 || weight > 1) throw new TypeError("weight must be in [0, 1]");
      const values = [];
      for (const [source, target] of pairs) {
        if (!finite(frame[source])) throw new TypeError(`Frame is missing finite source parameter: ${source}`);
        values.push({ id: target, value: frame[source], weight });
      }
      return client.injectParameters(values, { mode });
    },
  };
}
