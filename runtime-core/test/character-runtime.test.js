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
const rigSpec = read("model/rig_spec.json");
const motions = Object.fromEntries(read("model/motions.json").clips.map(
  ({ id, file }) => [id, read(`model/${file}`)],
));
const expressions = Object.fromEntries(read("model/expressions.json").expressions.map(
  ({ name, file }) => [name, read(`model/${file}`)],
));

test("runtime validates all real expressions and motions at construction", () => {
  assert.equal(Object.keys(expressions).length, 11);
  for (const required of ["neutral", "smile", "shy", "curious", "laugh", "surprised", "sad", "angry"]) {
    assert.ok(Object.hasOwn(expressions, required), `missing expression ${required}`);
  }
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

test("background idle loop resumes automatically after one-shot motion completes", () => {
  const runtime = createCharacterRuntime({ contract, parameterDefinitions, motions, expressions });
  runtime.playMotion("idle");
  runtime.update({}, 800);
  assert.equal(runtime.getStatus().motion, "idle");

  runtime.playMotion("greeting");
  assert.equal(runtime.getStatus().motion, "greeting");
  assert.equal(runtime.getStatus().idleMotion, "idle");

  runtime.update({}, 2200);
  runtime.update({}, 280);
  assert.equal(runtime.getStatus().motion, "idle");
  const resumed = runtime.update({}, 500);
  assert.ok(resumed.ParamBreath > 0.12);
});

test("respectPriority prevents lower-priority motion from interrupting active higher-priority clip", () => {
  const runtime = createCharacterRuntime({ contract, parameterDefinitions, motions, expressions });
  runtime.playMotion("laugh");
  runtime.update({}, 200);
  const rejected = runtime.playMotion("curious", { respectPriority: true });
  assert.equal(rejected, null);
  assert.equal(runtime.getStatus().motion, "laugh");
});

test("temporary expression holds and automatically crossfades back to base expression", () => {
  const runtime = createCharacterRuntime({ contract, parameterDefinitions, motions, expressions });
  runtime.setExpression("smile", { fadeMs: 0 });
  runtime.update({}, 16);
  assert.equal(runtime.getState().ParamMouthForm, 0.65);

  runtime.setExpression("surprised", { fadeMs: 50, holdMs: 200, fadeOutMs: 100 });
  runtime.update({}, 50);
  assert.equal(runtime.getState().ParamMouthOpenY, 0.75);
  assert.equal(runtime.getStatus().expression, "surprised");
  assert.equal(runtime.getStatus().baseExpression, "smile");

  runtime.update({}, 200);
  runtime.update({}, 100);
  assert.equal(runtime.getStatus().expression, "smile");
  assert.equal(runtime.getState().ParamMouthForm, 0.65);
  assert.equal(runtime.getState().ParamMouthOpenY, 0);
});

test("live gaze, blink closure, and speech remain active while neutral or sleepy expression is set", () => {
  const runtime = createCharacterRuntime({ contract, parameterDefinitions, motions, expressions });
  runtime.setExpression("neutral", { fadeMs: 0 });
  const liveNeutral = runtime.update({
    "gaze.x": 0.6,
    "blink.leftOpen": 0,
    "speech.mouthOpen": 0.55,
  }, 10000);
  assert.equal(liveNeutral.ParamEyeBallX, 0.6);
  assert.equal(liveNeutral.ParamEyeLOpen, 0);
  assert.equal(liveNeutral.ParamEyeROpen, 1);
  assert.equal(liveNeutral.ParamMouthOpenY, 0.55);

  runtime.setExpression("sleepy", { fadeMs: 0 });
  const liveSleepyOpen = runtime.update({ "blink.leftOpen": 1 }, 10000);
  assert.equal(liveSleepyOpen.ParamEyeLOpen, 0.35);
});

test("runtime integrates optional autoBlink and secondary physicsGroups cleanly", () => {
  const runtime = createCharacterRuntime({
    contract,
    parameterDefinitions,
    motions,
    expressions,
    autoBlink: { minIntervalMs: 500, maxIntervalMs: 500, closeMs: 50, holdMs: 40, openMs: 50, random: () => 0 },
    physicsGroups: rigSpec.physicsGroups,
  });

  const moving = runtime.update({ "head.yawDegrees": 24 }, 50);
  assert.notEqual(moving.ParamHairFront, 0);
  assert.ok(moving.ParamHairFront >= -1 && moving.ParamHairFront <= 1);

  runtime.triggerBlink();
  const midBlink = runtime.update({ "head.yawDegrees": 24 }, 60);
  assert.equal(midBlink.ParamEyeLOpen, 0);
  assert.equal(midBlink.ParamEyeROpen, 0);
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

test("foreground motion facial and limb tracks take precedence over background neutral expression", () => {
  const runtime = createCharacterRuntime({ contract, parameterDefinitions, motions, expressions });
  runtime.setExpression("neutral", { fadeMs: 0 });
  runtime.playMotion("laugh");
  const frame = runtime.update({}, 400);
  assert.ok(frame.ParamEyeLSmile > 0.6, `expected laugh eye smile > 0.6, got ${frame.ParamEyeLSmile}`);
  assert.ok(frame.ParamMouthOpenY > 0.6, `expected laugh mouth open > 0.6, got ${frame.ParamMouthOpenY}`);
  assert.ok(frame.ParamCheek > 0.5, `expected laugh blush > 0.5, got ${frame.ParamCheek}`);
  assert.notEqual(frame.ParamForearmLAngle, 0);
});

