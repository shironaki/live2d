import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  computeRmsEnvelope,
  createAudioLipSyncDetector,
  createCharacterRuntime,
  createCubismSdkHostAdapter,
} from "../src/index.js";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../../");
const read = (p) => JSON.parse(readFileSync(resolve(root, p), "utf8"));
const contract = read("model/input_contract.json");
const parameterDefinitions = read("model/parameters.json").parameters;

test("computeRmsEnvelope handles Float32Array, Int16Array, empty buffers, and non-finite samples", () => {
  assert.equal(computeRmsEnvelope(new Float32Array(0)), 0);
  const quiet = new Float32Array([0.005, -0.005, 0.005, -0.005]);
  assert.ok(Math.abs(computeRmsEnvelope(quiet) - 0.005) < 1e-6);

  const pcm16 = new Int16Array([16384, -16384, 16384, -16384]);
  assert.ok(Math.abs(computeRmsEnvelope(pcm16) - 0.5) < 1e-4);

  const mixed = [Number.NaN, 0.4, -0.4];
  assert.ok(Math.abs(computeRmsEnvelope(mixed) - 0.4) < 1e-6);

  assert.throws(() => computeRmsEnvelope(null), /array-like PCM buffer/);
});

test("createAudioLipSyncDetector gates background noise, tracks speech attack/release, and drives runtime audio.mouthOpen", () => {
  const detector = createAudioLipSyncDetector({
    noiseFloor: 0.02,
    ceiling: 0.22,
    attackMs: 30,
    releaseMs: 100,
  });

  // Below noise floor stays strictly 0
  assert.equal(detector.updateFromRms(0.012, 16), 0);

  // Voice burst rises smoothly into [0, 1]
  const step1 = detector.updateFromRms(0.16, 25);
  const step2 = detector.updateFromRms(0.22, 50);
  assert.ok(step1 > 0.2 && step1 < 1);
  assert.ok(step2 > step1 && step2 <= 1);

  // Feeds cleanly into createCharacterRuntime
  const runtime = createCharacterRuntime({ contract, parameterDefinitions });
  const frame = runtime.update({ "audio.mouthOpen": step2 }, 16);
  assert.equal(frame.ParamMouthOpenY, step2);

  // Silence decays back toward 0
  let decayed = step2;
  for (let i = 0; i < 30; i += 1) {
    decayed = detector.updateFromRms(0, 30);
  }
  assert.equal(decayed, 0);
});

test("createCubismSdkHostAdapter bridges parameter frames to Cubism models and falls back to static portrait on error", () => {
  const writes = new Map();
  let updated = 0;
  let drawn = 0;

  const mockCubism = {
    getParameterIndex: (id) => parameterDefinitions.findIndex((d) => d.id === id),
    setParameterValueByIndex: (idx, value) => {
      writes.set(parameterDefinitions[idx].id, value);
    },
    update: () => {
      updated += 1;
    },
  };

  let fallbackNotice = null;
  const host = createCubismSdkHostAdapter({
    cubismModel: mockCubism,
    idResolver: (id) => id,
    drawFrame: () => {
      drawn += 1;
    },
    fallbackPortraitSrc: "artwork/source/ai_reference.jpg",
    onFallback: (info) => {
      fallbackNotice = info;
    },
  });

  const res = host.pushFrame({ ParamAngleX: 14, ParamMouthOpenY: 0.8 }, parameterDefinitions);
  assert.equal(res.mode, "cubism-sdk");
  assert.equal(res.appliedParameters, parameterDefinitions.length);
  assert.equal(writes.get("ParamAngleX"), 14);
  assert.equal(writes.get("ParamMouthOpenY"), 0.8);
  assert.equal(updated, 1);
  assert.equal(drawn, 1);

  // Simulate WebGL context loss / SDK throw -> clean fallback portrait switch
  mockCubism.update = () => {
    throw new Error("WebGL context lost");
  };
  const fb = host.pushFrame({ ParamAngleX: 5 }, parameterDefinitions);
  assert.equal(fb.mode, "fallback-portrait");
  assert.equal(fb.fallbackPortraitSrc, "artwork/source/ai_reference.jpg");
  assert.ok(fallbackNotice && fallbackNotice.error.message.includes("WebGL context lost"));
  assert.equal(host.getStatus().failed, true);

  host.recover();
  assert.equal(host.getStatus().failed, false);
});
