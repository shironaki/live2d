import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { createCharacterRuntime } from "../src/character-runtime.js";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../../");
const read = (path) => JSON.parse(readFileSync(resolve(root, path), "utf8"));
const contract = read("model/input_contract.json");
const parameterDefinitions = read("model/parameters.json").parameters;
const motions = Object.fromEntries(read("model/motions.json").clips.map(
  ({ id, file }) => [id, read(`model/${file}`)]
));
const expressions = Object.fromEntries(["neutral","smile","happy","shy","surprised","sad","annoyed","sleepy"].map(
  (name) => [name, read(`model/expressions/${name}.exp3.json`)]
));

test("runtime validates all real expressions and motions at construction", () => {
  assert.doesNotThrow(() => createCharacterRuntime({ contract, parameterDefinitions, motions, expressions }));
});
test("runtime returns a complete bounded frame from tracking inputs", () => {
  const runtime = createCharacterRuntime({ contract, parameterDefinitions, motions, expressions });
  const frame = runtime.update({ "head.yawDegrees": 12, "gaze.x": 0.5, "speech.mouthOpen": 0.7 }, 10000);
  assert.equal(frame.ParamAngleX, 12);
  assert.equal(frame.ParamEyeBallX, 0.5);
  assert.equal(frame.ParamMouthOpenY, 0.7);
  assert.equal(Object.keys(frame).length, parameterDefinitions.length);
});
test("expression crossfade reaches the target and unknown names are rejected", () => {
  const runtime = createCharacterRuntime({ contract, parameterDefinitions, motions, expressions });
  runtime.setExpression("smile", { fadeMs: 100 });
  const halfway = runtime.update({}, 50);
  assert.ok(halfway.ParamMouthForm > 0 && halfway.ParamMouthForm < 0.65);
  const finished = runtime.update({}, 50);
  assert.equal(finished.ParamMouthForm, 0.65);
  assert.throws(() => runtime.setExpression("missing"), /Unknown expression/);
  assert.throws(() => runtime.setExpression("smile", { fadeMs: -1 }), /fadeMs must be finite/);
  assert.equal(runtime.getStatus().expression, "smile");
});
test("idle motion fades in and contributes its breathing track", () => {
  const runtime = createCharacterRuntime({ contract, parameterDefinitions, motions, expressions });
  runtime.playMotion("idle");
  const halfway = runtime.update({}, 1000);
  assert.equal(runtime.getStatus().motion, "idle");
  assert.equal(runtime.getStatus().motionWeight, 1);
  assert.ok(halfway.ParamBreath > 0.12 && halfway.ParamBreath < 0.58);
});
test("one-shot greeting completes and fades out to the tracking baseline", () => {
  const runtime = createCharacterRuntime({ contract, parameterDefinitions, motions, expressions });
  runtime.playMotion("greeting");
  runtime.update({}, 2200);
  assert.equal(runtime.getStatus().motion, "greeting");
  runtime.update({}, 280);
  assert.equal(runtime.getStatus().motion, null);
  assert.equal(runtime.getState().ParamAngleZ, 0);
});
test("audio envelope and physics inputs are applied last and clamped", () => {
  const runtime = createCharacterRuntime({ contract, parameterDefinitions, motions, expressions });
  const frame = runtime.update({
    "audio.mouthOpen": 0.75, frontHairPhysics: 3, leftHairPhysics: -0.5,
  }, 10000);
  assert.equal(frame.ParamMouthOpenY, 0.75);
  assert.equal(frame.ParamHairFront, 1);
  assert.equal(frame.ParamHairSideL, -0.5);
});
test("reset clears motion, expression, and tracking state", () => {
  const runtime = createCharacterRuntime({ contract, parameterDefinitions, motions, expressions });
  runtime.setExpression("smile", { fadeMs: 0 });
  runtime.playMotion("greeting");
  runtime.update({ "head.yawDegrees": 15 }, 100);
  const reset = runtime.reset();
  assert.equal(reset.ParamAngleX, 0);
  assert.equal(reset.ParamMouthForm, 0);
  assert.equal(runtime.getStatus().motion, null);
  assert.equal(runtime.getStatus().expression, null);
});
test("invalid expression parameter IDs are rejected before runtime starts", () => {
  const bad = structuredClone(expressions);
  bad.smile.Parameters[0].Id = "ParamMissing";
  assert.throws(() => createCharacterRuntime({ contract, parameterDefinitions, motions, expressions: bad }), /unknown ID/);
});

test("expression validation rejects duplicate parameter IDs", () => {
  const bad = structuredClone(expressions);
  bad.smile.Parameters.push({ ...bad.smile.Parameters[0] });
  assert.throws(() => createCharacterRuntime({ contract, parameterDefinitions, motions, expressions: bad }), /duplicate parameter/);
});

test("all six motion templates validate and can be started", () => {
  const runtime = createCharacterRuntime({ contract, parameterDefinitions, motions, expressions });
  for (const name of Object.keys(motions)) {
    assert.doesNotThrow(() => runtime.playMotion(name));
    assert.equal(runtime.getStatus().motion, name);
  }
});
