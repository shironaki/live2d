import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { validateModel3Manifest } from "../src/model-package-validator.js";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../../");
const parameterDefinitions = JSON.parse(readFileSync(resolve(root, "model/parameters.json"), "utf8")).parameters;

const validManifest = {
  Version: 3,
  FileReferences: {
    Moc: "Ai.moc3",
    Textures: ["textures/texture_00.png"],
    Physics: "Ai.physics3.json",
    Expressions: [{ Name: "smile", File: "expressions/smile.exp3.json" }],
    Motions: { Idle: [{ File: "motions/idle.motion3.json" }] },
  },
  Groups: [
    { Target: "Parameter", Name: "EyeBlink", Ids: ["ParamEyeLOpen", "ParamEyeROpen"] },
    { Target: "Parameter", Name: "LipSync", Ids: ["ParamMouthOpenY"] },
  ],
};

test("validateModel3Manifest accepts a valid Cubism model3 manifest", () => {
  assert.deepEqual(validateModel3Manifest(validManifest, { parameterDefinitions }), []);
});

test("validateModel3Manifest rejects path traversal, template motion suffixes, and unknown group IDs", () => {
  const bad = structuredClone(validManifest);
  bad.FileReferences.Textures.push("../outside.png");
  bad.FileReferences.Motions.Idle[0].File = "motions/idle.json";
  bad.Groups[0].Ids.push("ParamNotDeclared");
  const errors = validateModel3Manifest(bad, { parameterDefinitions });
  assert.ok(errors.some((e) => e.includes("Textures[1]")));
  assert.ok(errors.some((e) => e.includes(".motion3.json")));
  assert.ok(errors.some((e) => e.includes("ParamNotDeclared")));
});
