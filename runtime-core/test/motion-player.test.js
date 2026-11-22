import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { createMotionPlayer, evaluateMotionClip, validateMotionClip } from "../src/motion-player.js";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../../");
const definitions = JSON.parse(readFileSync(resolve(root, "model/parameters.json"), "utf8")).parameters;
const idle = JSON.parse(readFileSync(resolve(root, "model/motions/idle.json"), "utf8"));
const greeting = JSON.parse(readFileSync(resolve(root, "model/motions/greeting.json"), "utf8"));

test("all committed motion clips validate against the real parameter manifest", () => {
  assert.deepEqual(validateMotionClip(idle, definitions), []);
  assert.deepEqual(validateMotionClip(greeting, definitions), []);
});
test("looping motion wraps to its initial frame at exact duration", () => {
  assert.deepEqual(evaluateMotionClip(idle, idle.durationMs, definitions), evaluateMotionClip(idle, 0, definitions));
});
test("smoothstep interpolation stays between adjacent keyframes", () => {
  const frame = evaluateMotionClip(idle, 1000, definitions);
  assert.ok(frame.ParamBreath > 0 && frame.ParamBreath < 0.6);
});
test("one-shot player stops at final frame and can restart", () => {
  const player = createMotionPlayer({ clip: greeting, parameterDefinitions: definitions });
  player.play();
  player.update(greeting.durationMs + 500);
  assert.equal(player.getTime(), greeting.durationMs);
  assert.equal(player.isPlaying(), false);
  assert.equal(player.getFrame().ParamAngleZ, 0);
  player.play();
  assert.equal(player.getTime(), 0);
  assert.equal(player.isPlaying(), true);
});
test("seek and pause are deterministic", () => {
  const player = createMotionPlayer({ clip: idle, parameterDefinitions: definitions });
  player.play();
  player.seek(1250);
  const first = player.pause();
  player.update(500);
  assert.deepEqual(player.getFrame(), first);
});
test("validator rejects unknown parameters and unsorted/out-of-range keys", () => {
  const bad = structuredClone(idle);
  bad.tracks[0].parameter = "ParamDoesNotExist";
  bad.tracks[1].keyframes[1].timeMs = -1;
  const errors = validateMotionClip(bad, definitions);
  assert.ok(errors.some((error) => error.includes("unknown parameter")));
  assert.ok(errors.some((error) => error.includes("strictly increase")));
  assert.ok(errors.some((error) => error.includes("outside clip duration")));
});
