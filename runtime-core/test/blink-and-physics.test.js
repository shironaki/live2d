import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { createBlinkController } from "../src/blink-controller.js";
import { createSecondaryPhysicsSolver, validatePhysicsGroups } from "../src/secondary-physics.js";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../../");
const parameterDefinitions = JSON.parse(readFileSync(resolve(root, "model/parameters.json"), "utf8")).parameters;
const physicsGroups = JSON.parse(readFileSync(resolve(root, "model/rig_spec.json"), "utf8")).physicsGroups;

test("blink controller runs scheduled close-hold-open cycle and scales narrowed eyes", () => {
  const blink = createBlinkController({
    minIntervalMs: 1000,
    maxIntervalMs: 2000,
    closeMs: 60,
    holdMs: 40,
    openMs: 80,
    random: () => 0.5, // interval = 1500ms
  });

  const idle = blink.update(1000, { leftEyeOpen: 0.8, rightEyeOpen: 0.8 });
  assert.equal(idle.blinking, false);
  assert.equal(idle.ParamEyeLOpen, 0.8);

  const closing = blink.update(530, { leftEyeOpen: 0.8, rightEyeOpen: 0.8 });
  assert.equal(closing.blinking, true);
  assert.ok(closing.ParamEyeLOpen > 0 && closing.ParamEyeLOpen < 0.8);

  const held = blink.update(50, { leftEyeOpen: 0.8, rightEyeOpen: 0.8 });
  assert.equal(held.ParamEyeLOpen, 0);
  assert.equal(held.ParamEyeROpen, 0);

  const reopened = blink.update(120, { leftEyeOpen: 0.8, rightEyeOpen: 0.8 });
  assert.equal(reopened.blinking, false);
  assert.equal(reopened.ParamEyeLOpen, 0.8);
});

test("blink controller never interrupts deliberate closed-eye expressions", () => {
  const blink = createBlinkController({ closedEyeThreshold: 0.25, random: () => 0 });
  blink.triggerBlink();
  const suppressed = blink.update(50, { leftEyeOpen: 0.1, rightEyeOpen: 0.1 });
  assert.equal(suppressed.blinking, false);
  assert.equal(suppressed.ParamEyeLOpen, 0.1);
  assert.equal(suppressed.ParamEyeROpen, 0.1);
});

test("secondary physics solver validates rig_spec physicsGroups, reacts to motion, and settles to 0", () => {
  assert.deepEqual(validatePhysicsGroups(physicsGroups, parameterDefinitions), []);
  const solver = createSecondaryPhysicsSolver({ physicsGroups, parameterDefinitions });

  // Initial resting frame
  solver.update({ ParamAngleX: 0, ParamAngleZ: 0, ParamBodyAngleX: 0 }, 16.67);

  // Sudden head yaw and roll
  const active = solver.update({ ParamAngleX: 25, ParamAngleZ: -18, ParamBodyAngleX: 8 }, 50);
  assert.ok(active.ParamHairFront < 0, "front hair trails opposite sudden positive head yaw");
  assert.ok(active.ParamHairSideL > 0, "side hair trails opposite sudden negative head roll");
  assert.ok(Math.abs(active.ParamJacket) > 0);

  // Hold pose steady for 3 seconds -> settles back to resting 0 without oscillation
  let settled = active;
  for (let i = 0; i < 60; i += 1) {
    settled = solver.update({ ParamAngleX: 25, ParamAngleZ: -18, ParamBodyAngleX: 8 }, 50);
  }
  assert.equal(settled.ParamHairFront, 0);
  assert.equal(settled.ParamHairSideL, 0);
  assert.equal(settled.ParamHairSideR, 0);
  assert.equal(settled.ParamJacket, 0);
});

test("secondary physics solver rejects unknown parameters and invalid coefficients", () => {
  const bad = structuredClone(physicsGroups);
  bad[0].output = "ParamMissing";
  bad[1].damping = 1.5;
  const errors = validatePhysicsGroups(bad, parameterDefinitions);
  assert.ok(errors.some((e) => e.includes("unknown output parameter")));
  assert.ok(errors.some((e) => e.includes("damping must be a finite number")));
});
