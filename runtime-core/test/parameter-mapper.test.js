import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import {
  clamp, mapRange, smoothValue, mapCharacterInputs,
  resolveExpression, listPhysicsDrivers,
} from "../src/parameter-mapper.js";
import { validateCharacterContract } from "../src/contract-validator.js";
import { createCharacterMapper } from "../src/parameter-mapper.js";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../../");
const contract = JSON.parse(readFileSync(resolve(root, "model/input_contract.json"), "utf8"));
const definitions = JSON.parse(readFileSync(resolve(root, "model/parameters.json"), "utf8")).parameters;

const smallContract = {
  smoothing: { headMs: 120, gazeMs: 80, mouthMs: 45, bodyMs: 220, expressionMs: 180 },
  inputs: [
    { input: "head.yawDegrees", parameter: "ParamAngleX", inputRange: [-30, 30], parameterRange: [-30, 30] },
    { input: "gaze.x", parameter: "ParamEyeBallX", inputRange: [-1, 1], parameterRange: [-1, 1] },
    { input: "speech.mouthOpen", parameter: "ParamMouthOpenY", inputRange: [0, 1], parameterRange: [0, 1] },
  ],
  expressionTriggers: [{ event: "smile", file: "expressions/smile.exp3.json" }],
  physicsDrivers: [{ parameter: "ParamHairFront", source: "frontHairPhysics", range: [-1, 1] }],
};
const smallDefinitions = [
  { id: "ParamAngleX", min: -30, default: 0, max: 30 },
  { id: "ParamEyeBallX", min: -1, default: 0, max: 1 },
  { id: "ParamMouthOpenY", min: 0, default: 0, max: 1 },
  { id: "ParamHairFront", min: -1, default: 0, max: 1 },
];

test("repository contract validates against the actual model parameter manifest", () => {
  assert.deepEqual(validateCharacterContract(contract, definitions), []);
});

test("validator detects duplicate inputs, unknown IDs and out-of-range mappings", () => {
  const bad = structuredClone(smallContract);
  bad.inputs.push({ ...bad.inputs[0], parameter: "ParamMissing" });
  bad.inputs[1].parameterRange = [-2, 2];
  const errors = validateCharacterContract(bad, smallDefinitions);
  assert.ok(errors.some((error) => error.includes("Duplicate runtime input")));
  assert.ok(errors.some((error) => error.includes("unknown parameter")));
  assert.ok(errors.some((error) => error.includes("exceeds parameter range")));
});

test("validator rejects path traversal and duplicate expression triggers", () => {
  const bad = structuredClone(smallContract);
  bad.expressionTriggers = [
    { event: "smile", file: "../outside.exp3.json" },
    { event: "smile", file: "expressions/second.exp3.json" },
  ];
  const errors = validateCharacterContract(bad, smallDefinitions);
  assert.ok(errors.some((error) => error.includes("Unsafe expression file")));
  assert.ok(errors.some((error) => error.includes("Duplicate expression event")));
});

test("validator checks physics and audio parameter ranges", () => {
  const bad = structuredClone(smallContract);
  bad.physicsDrivers[0].range = [-2, 2];
  bad.audio = { parameter: "ParamMissing", range: [0, 1] };
  const errors = validateCharacterContract(bad, smallDefinitions);
  assert.ok(errors.some((error) => error.includes("Physics driver exceeds")));
  assert.ok(errors.some((error) => error.includes("Audio mapping references")));
});

test("stateful mapper retains frame state and reset restores defaults", () => {
  const mapper = createCharacterMapper({ contract, parameterDefinitions: definitions });
  const moved = mapper.update({ "head.yawDegrees": 20 }, 10000);
  assert.equal(moved.ParamAngleX, 20);
  assert.equal(mapper.getState().ParamAngleX, 20);
  const reset = mapper.reset();
  assert.equal(reset.ParamAngleX, 0);
  assert.equal(reset.ParamEyeLOpen, 1);
});

test("stateful mapper refuses an invalid contract before runtime use", () => {
  const bad = structuredClone(contract);
  bad.inputs[1].parameter = bad.inputs[0].parameter;
  assert.throws(
    () => createCharacterMapper({ contract: bad, parameterDefinitions: definitions }),
    /Duplicate parameter mapping/,
  );
});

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
    contract: smallContract, parameterDefinitions: smallDefinitions,
    input: { "head.yawDegrees": 15, "gaze.x": -0.5, "speech.mouthOpen": 0.8 },
    deltaMs: 10000,
  });
  assert.equal(frame.ParamAngleX, 15);
  assert.equal(frame.ParamEyeBallX, -0.5);
  assert.equal(frame.ParamMouthOpenY, 0.8);
});

test("repository contract maps head, gaze, blink, body and speech channels", () => {
  const frame = mapCharacterInputs({
    contract, parameterDefinitions: definitions,
    input: {
      "head.yawDegrees": 12,
      "gaze.x": 0.4,
      "blink.leftOpen": 0,
      "body.yawNormalized": -0.5,
      "speech.mouthOpen": 0.7,
    },
    deltaMs: 10000,
  });
  assert.equal(frame.ParamAngleX, 12);
  assert.equal(frame.ParamEyeBallX, 0.4);
  assert.equal(frame.ParamEyeLOpen, 0);
  assert.equal(frame.ParamBodyAngleX, -5);
  assert.equal(frame.ParamMouthOpenY, 0.7);
});

test("missing channels ease back to model defaults", () => {
  const frame = mapCharacterInputs({
    contract: smallContract, parameterDefinitions: smallDefinitions,
    input: {}, previous: { ParamAngleX: 20, ParamEyeBallX: 0.7, ParamMouthOpenY: 0.9 },
    deltaMs: 10000,
  });
  assert.equal(frame.ParamAngleX, 0);
  assert.equal(frame.ParamEyeBallX, 0);
  assert.equal(frame.ParamMouthOpenY, 0);
});

test("unknown/non-finite input falls back to default without throwing", () => {
  const frame = mapCharacterInputs({
    contract: smallContract, parameterDefinitions: smallDefinitions,
    input: { "head.yawDegrees": Number.NaN }, deltaMs: 10000,
  });
  assert.equal(frame.ParamAngleX, 0);
});

test("expression lookup returns path or null", () => {
  assert.equal(resolveExpression(smallContract, "smile"), "expressions/smile.exp3.json");
  assert.equal(resolveExpression(smallContract, "not-an-expression"), null);
});

test("physics driver list is returned as a copy", () => {
  const drivers = listPhysicsDrivers(smallContract);
  assert.deepEqual(drivers, smallContract.physicsDrivers);
  assert.notEqual(drivers[0], smallContract.physicsDrivers[0]);
});

test("invalid definitions and unsafe ranges are rejected", () => {
  assert.throws(() => mapCharacterInputs({
    contract: smallContract,
    parameterDefinitions: [{ id: "bad", min: 2, default: 1, max: 0 }],
  }));
  assert.throws(() => mapRange(1, [2, 1], [0, 1]));
});
