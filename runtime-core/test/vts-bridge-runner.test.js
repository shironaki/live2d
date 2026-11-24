import test from "node:test";
import assert from "node:assert/strict";
import { createAiVtsSession } from "../../platforms/vtube-studio/ai-vts-bridge.mjs";

class MockVtsSocket {
  constructor() {
    this.readyState = 0;
    this.listeners = new Map();
    this.sent = [];
    this.customParams = [];
  }
  addEventListener(type, fn) {
    const list = this.listeners.get(type) ?? [];
    list.push(fn);
    this.listeners.set(type, list);
  }
  removeEventListener(type, fn) {
    this.listeners.set(type, (this.listeners.get(type) ?? []).filter((f) => f !== fn));
  }
  emit(type, event = {}) {
    for (const fn of this.listeners.get(type) ?? []) fn(event);
  }
  send(raw) {
    const req = JSON.parse(raw);
    this.sent.push(req);
    let data = {};
    if (req.messageType === "AuthenticationTokenRequest") {
      data = { authenticationToken: "vts-tok-123" };
    } else if (req.messageType === "AuthenticationRequest") {
      data = { authenticated: true };
    } else if (req.messageType === "ParameterCreationRequest") {
      this.customParams.push({
        name: req.data.parameterName,
        min: req.data.min,
        max: req.data.max,
      });
      data = { parameterName: req.data.parameterName };
    } else if (req.messageType === "InputParameterListRequest") {
      data = {
        defaultParameters: [
          { name: "FaceAngleX", min: -30, max: 30 },
          { name: "FaceAngleY", min: -30, max: 30 },
          { name: "FaceAngleZ", min: -30, max: 30 },
          { name: "EyeOpenLeft", min: 0, max: 1 },
          { name: "EyeOpenRight", min: 0, max: 1 },
          { name: "EyeRightX", min: -1, max: 1 },
          { name: "EyeRightY", min: -1, max: 1 },
          { name: "Brows", min: -1, max: 1 },
          { name: "MouthSmile", min: -1, max: 1 },
          { name: "MouthOpen", min: 0, max: 1 },
        ],
        customParameters: this.customParams,
      };
    } else if (req.messageType === "CurrentModelRequest") {
      data = { modelLoaded: true, modelName: "Ai_Fullbody" };
    }
    queueMicrotask(() =>
      this.emit("message", {
        data: JSON.stringify({
          requestID: req.requestID,
          messageType: "APIResponse",
          data,
        }),
      }),
    );
  }
  close() {
    this.readyState = 3;
    this.emit("close");
  }
}

test("createAiVtsSession authenticates, registers custom physics params, validates ranges, and streams frames", async () => {
  let savedToken = null;
  const socket = new MockVtsSocket();

  const session = createAiVtsSession({
    socketFactory: () => {
      queueMicrotask(() => {
        socket.readyState = 1;
        socket.emit("open");
      });
      return socket;
    },
    tokenStore: {
      load: () => savedToken,
      save: (t) => {
        savedToken = t;
      },
    },
  });

  const info = await session.start();
  assert.equal(savedToken, "vts-tok-123");
  assert.equal(info.modelLoaded, true);
  assert.equal(info.modelName, "Ai_Fullbody");
  assert.equal(info.mappedCount, 16);

  session.runtime.setExpression("smile", { fadeMs: 0 });
  const frame = await session.step({ "head.yawDegrees": 10, "audio.mouthOpen": 0.6 }, 33);
  assert.ok(frame.ParamAngleX > 2 && frame.ParamAngleX <= 10);
  assert.equal(frame.ParamMouthOpenY, 0.6);

  const injectReq = socket.sent.findLast((m) => m.messageType === "InjectParameterDataRequest");
  assert.ok(injectReq);
  const mouthEntry = injectReq.data.parameterValues.find((p) => p.id === "MouthOpen");
  assert.equal(mouthEntry.value, 0.6);

  await session.stop();
});
