import test from "node:test";
import assert from "node:assert/strict";
import {
  createVTubeStudioClient,
  createVTubeStudioFrameAdapter,
  validateVTubeStudioMapping,
} from "../src/vtube-studio.js";

class FakeSocket {
  constructor() { this.readyState = 0; this.listeners = new Map(); this.sent = []; }
  addEventListener(type, fn) {
    const list = this.listeners.get(type) ?? [];
    list.push(fn); this.listeners.set(type, list);
  }
  removeEventListener(type, fn) {
    this.listeners.set(type, (this.listeners.get(type) ?? []).filter((item) => item !== fn));
  }
  emit(type, event = {}) { for (const fn of this.listeners.get(type) ?? []) fn(event); }
  open() { this.readyState = 1; this.emit("open"); }
  send(raw) {
    const request = JSON.parse(raw); this.sent.push(request);
    let data = { injected: true };
    if (request.messageType === "APIStateRequest") data = { active: true, currentSessionAuthenticated: false };
    else if (request.messageType === "AuthenticationTokenRequest") data = { authenticationToken: "test-token" };
    else if (request.messageType === "AuthenticationRequest") data = { authenticated: true };
    else if (request.messageType === "CurrentModelRequest") data = { modelLoaded: true, modelName: "Ai" };
    else if (request.messageType === "InputParameterListRequest") {
      data = {
        defaultParameters: [{ name: "FaceAngleX", min: -30, max: 30 }],
        customParameters: [{ name: "AiHairFront", min: -1, max: 1 }],
      };
    } else if (request.messageType === "ParameterCreationRequest") {
      data = { parameterName: request.data.parameterName };
    } else if (request.messageType === "HotkeysInCurrentModelRequest") {
      data = { availableHotkeys: [{ hotkeyID: "hk-smile", name: "Smile" }] };
    } else if (request.messageType === "HotkeyTriggerRequest") {
      data = { hotkeyID: request.data.hotkeyID };
    }
    queueMicrotask(() => this.emit("message", {
      data: JSON.stringify({ requestID: request.requestID, messageType: "APIResponse", data }),
    }));
  }
  close() { this.readyState = 3; this.emit("close"); }
}

test("client connects, obtains token, authenticates, and injects parameters", async () => {
  const socket = new FakeSocket();
  const client = createVTubeStudioClient({ socketFactory: () => socket });
  const connecting = client.connect();
  socket.open();
  await connecting;
  const apiState = await client.getApiState();
  assert.equal(apiState.active, true);
  const token = await client.requestAuthenticationToken();
  assert.equal(token, "test-token");
  await client.authenticate(token);
  assert.equal(client.isAuthenticated(), true);
  const result = await client.injectParameters([{ id: "FaceAngleX", value: 12 }]);
  assert.equal(result.data.injected, true);
  assert.equal(socket.sent.at(-1).messageType, "InjectParameterDataRequest");
  client.disconnect();
  assert.equal(client.isConnected(), false);
});

test("client inspects loaded model, input parameters, custom parameters, and hotkeys", async () => {
  const socket = new FakeSocket();
  const client = createVTubeStudioClient({ socketFactory: () => socket });
  const connecting = client.connect(); socket.open(); await connecting;
  const token = await client.requestAuthenticationToken();
  await client.authenticate(token);

  const model = await client.getCurrentModel();
  assert.equal(model.modelLoaded, true);

  const params = await client.getInputParameterList();
  assert.equal(params.defaultParameters[0].name, "FaceAngleX");

  const created = await client.createCustomParameter({
    parameterName: "AiJacketSway",
    explanation: "Secondary jacket motion",
    min: -1,
    max: 1,
    defaultValue: 0,
  });
  assert.equal(created.parameterName, "AiJacketSway");
  await assert.rejects(
    client.createCustomParameter({ parameterName: "bad name!", min: -1, max: 1, defaultValue: 0 }),
    /parameterName/,
  );

  const hotkeys = await client.getHotkeys();
  assert.equal(hotkeys.availableHotkeys[0].hotkeyID, "hk-smile");
  const triggered = await client.triggerHotkey("hk-smile");
  assert.equal(triggered.hotkeyID, "hk-smile");
  client.disconnect();
});

test("client requires authentication and validates injected parameter payloads", async () => {
  const socket = new FakeSocket();
  const client = createVTubeStudioClient({ socketFactory: () => socket });
  const connecting = client.connect(); socket.open(); await connecting;
  await assert.rejects(client.injectParameters([{ id: "X", value: 1 }]), /Authenticate/);
  await assert.rejects(client.getCurrentModel(), /Authenticate/);
  const token = await client.requestAuthenticationToken(); await client.authenticate(token);
  await assert.rejects(client.injectParameters([]), /non-empty array/);
  await assert.rejects(client.injectParameters([{ id: "X", value: NaN }]), /finite value/);
  await assert.rejects(client.injectParameters([{ id: "X", value: 1 }, { id: "X", value: 2 }]), /Duplicate injected/);
  client.disconnect();
});

test("frame adapter requires explicit complete mappings and pushes mapped values", async () => {
  const calls = [];
  const adapter = createVTubeStudioFrameAdapter({
    client: { injectParameters: async (values, options) => calls.push({ values, options }) },
    mapping: { ParamAngleX: "FaceAngleX", ParamMouthOpenY: "MouthOpen" },
  });
  await adapter.pushFrame({ ParamAngleX: 10, ParamMouthOpenY: 0.4 }, { weight: 0.75 });
  assert.deepEqual(calls[0], {
    values: [
      { id: "FaceAngleX", value: 10, weight: 0.75 },
      { id: "MouthOpen", value: 0.4, weight: 0.75 },
    ],
    options: { mode: "set" },
  });
  await assert.rejects(adapter.pushFrame({ ParamAngleX: 1 }), /missing finite source/);
});

test("frame adapter rejects ambiguous target mappings and validateVTubeStudioMapping checks VTS ranges", () => {
  assert.throws(() => createVTubeStudioFrameAdapter({
    client: { injectParameters() {} },
    mapping: { ParamAngleX: "FaceAngleX", ParamAngleY: "FaceAngleX" },
  }), /Duplicate VTube Studio target/);

  const defs = [
    { id: "ParamAngleX", min: -30, default: 0, max: 30 },
    { id: "ParamMouthOpenY", min: 0, default: 0, max: 1 },
  ];
  const validErrors = validateVTubeStudioMapping({
    mapping: { ParamAngleX: "FaceAngleX", ParamMouthOpenY: "MouthOpen" },
    parameterDefinitions: defs,
    availableParameters: [
      { name: "FaceAngleX", min: -30, max: 30 },
      { name: "MouthOpen", min: 0, max: 1 },
    ],
  });
  assert.deepEqual(validErrors, []);

  const rangeErrors = validateVTubeStudioMapping({
    mapping: { ParamAngleX: "NarrowTarget", ParamMouthOpenY: "MissingTarget" },
    parameterDefinitions: defs,
    availableParameters: [{ name: "NarrowTarget", min: -10, max: 10 }],
  });
  assert.ok(rangeErrors.some((e) => e.includes("exceeds VTS target NarrowTarget")));
  assert.ok(rangeErrors.some((e) => e.includes("MissingTarget")));
});
