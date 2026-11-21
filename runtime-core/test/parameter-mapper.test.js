import test from "node:test";
import assert from "node:assert/strict";
import {
  clamp,
  mapRange,
  smoothValue,
  mapCharacterInputs,
  resolveExpression,
  listPhysicsDrivers,
} from "../src/parameter-mapper.js";

const contract = {
  smoothing: { headMs: 120, gazeMs: 80, mouthMs: 45, bodyMs: 220, expressionMs: 180 },
  inputs: [
    { input: "head.yawDegrees", parameter: "ParamAngleX", inputRange: [-30, 30], parameterRange: [-30, 30] },
    { input: "gaze.x", parameter: "ParamEyeBallX", inputRange: [-1, 1], parameterRange: [-1, 1] },
    { input: "speech.mouthOpen", parameter: "ParamMouthOpenY", inputRange: [0, 1], parameterRange: [0, 1] },
  ],
  expressionTriggers: [{ event: "smile", file: "expressions/smile.exp3.json" }],
  physicsDrivers: [{ parameter: "ParamHairFront", source: "frontHairPhysics", range: [-1, 1] }],
};
const definitions = [
  { id: "ParamAngleX", min: -30, default: 0, max: 30 },
  { id: "ParamEyeBallX", min: -1, default: 0, max: 1 },
  { id: "ParamMouthOpenY", min: 0, default: 0, max: 1 },
];

test("clamp keeps values inside the declared range", () => {
  assert.equal(clamp(4, 0, 1), 1);
  assert.equal(clamp(-4, 0, 1), 0);
});

test("mapRange maps and clamps normalized input", () => {
  assert.equal(mapRange(0, [-1, 1], [0, 100]), 50);
  assert.equal(mapRange(2, [-1, 1], [0, 100]), 100);
});

test("smoothValue converges toward target", () => {
  const next = smoothValue(0, 1, 50, 100);
  assert.ok(next > 0 && next < 1);
  assert.equal(smoothValue(0, 1, 20, 0), 1);
});

test("mapCharacterInputs maps known channels to parameter frame", () => {
  const frame = mapCharacterInputs({
    contract, parameterDefinitions: definitions,
    input: { "head.yawDegrees": 15, "gaze.x": -0.5, "speech.mouthOpen": 0.8 },
    deltaMs: 10000,
  });
  assert.equal(frame.ParamAngleX, 15);
  assert.equal(frame.ParamEyeBallX, -0.5);
  assert.equal(frame.ParamMouthOpenY, 0.8);
});

test("missing channels ease back to model defaults", () => {
  const frame = mapCharacterInputs({
    contract, parameterDefinitions: definitions,
    input: {}, previous: { ParamAngleX: 20, ParamEyeBallX: 0.7, ParamMouthOpenY: 0.9 },
    deltaMs: 10000,
  });
  assert.equal(frame.ParamAngleX, 0);
  assert.equal(frame.ParamEyeBallX, 0);
  assert.equal(frame.ParamMouthOpenY, 0);
});

test("unknown/non-finite input falls back to default without throwing", () => {
  const frame = mapCharacterInputs({
    contract, parameterDefinitions: definitions,
    input: { "head.yawDegrees": Number.NaN }, deltaMs: 10000,
  });
  assert.equal(frame.ParamAngleX, 0);
});

test("expression lookup returns path or null", () => {
  assert.equal(resolveExpression(contract, "smile"), "expressions/smile.exp3.json");
  assert.equal(resolveExpression(contract, "not-an-expression"), null);
});

test("physics driver list is returned as a copy", () => {
  const drivers = listPhysicsDrivers(contract);
  assert.deepEqual(drivers, contract.physicsDrivers);
  assert.notEqual(drivers[0], contract.physicsDrivers[0]);
});

test("invalid definitions and unsafe ranges are rejected", () => {
  assert.throws(() => mapCharacterInputs({
    contract, parameterDefinitions: [{ id: "bad", min: 2, default: 1, max: 0 }],
  }));
  assert.throws(() => mapRange(1, [2, 1], [0, 1]));
});
