import test from "node:test";
import assert from "node:assert/strict";
import { createVTubeStudioClient, createVTubeStudioFrameAdapter } from "../src/vtube-studio.js";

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
    const data = request.messageType === "AuthenticationTokenRequest"
      ? { authenticationToken: "test-token" }
      : request.messageType === "AuthenticationRequest"
        ? { authenticated: true }
        : { injected: true };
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

test("client requires authentication and validates injected parameter payloads", async () => {
  const socket = new FakeSocket();
  const client = createVTubeStudioClient({ socketFactory: () => socket });
  const connecting = client.connect(); socket.open(); await connecting;
  await assert.rejects(client.injectParameters([{ id: "X", value: 1 }]), /Authenticate/);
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

test("frame adapter rejects ambiguous target mappings", () => {
  assert.throws(() => createVTubeStudioFrameAdapter({
    client: { injectParameters() {} },
    mapping: { ParamAngleX: "FaceAngleX", ParamAngleY: "FaceAngleX" },
  }), /Duplicate VTube Studio target/);
});
