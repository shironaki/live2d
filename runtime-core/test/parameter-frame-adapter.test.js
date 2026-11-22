import test from "node:test";
import assert from "node:assert/strict";
import { applyParameterFrame } from "../src/parameter-frame-adapter.js";

const definitions = [
  { id: "ParamAngleX", min: -30, default: 0, max: 30 },
  { id: "ParamEyeLOpen", min: 0, default: 1, max: 1 },
  { id: "ParamMouthOpenY", min: 0, default: 0, max: 1 },
];

test("adapter writes a complete frame then updates and draws exactly once", () => {
  const calls = [];
  const adapter = {
    setParameterValueById: (id, value) => calls.push(["set", id, value]),
    updateAndDraw: () => calls.push(["draw"]),
  };
  const result = applyParameterFrame(adapter, { ParamAngleX: 12, ParamMouthOpenY: 0.4 }, definitions);
  assert.deepEqual(result, { appliedParameters: 3 });
  assert.deepEqual(calls, [
    ["set", "ParamAngleX", 12],
    ["set", "ParamEyeLOpen", 1],
    ["set", "ParamMouthOpenY", 0.4],
    ["draw"],
  ]);
});
test("adapter clamps unsafe values and falls back to defaults for missing channels", () => {
  const values = {};
  applyParameterFrame({
    setParameterValueById: (id, value) => { values[id] = value; },
    updateAndDraw: () => {},
  }, { ParamAngleX: 100, ParamEyeLOpen: -2 }, definitions);
  assert.deepEqual(values, { ParamAngleX: 30, ParamEyeLOpen: 0, ParamMouthOpenY: 0 });
});
test("adapter rejects malformed adapters, frames, and parameter definitions", () => {
  assert.throws(() => applyParameterFrame({}, {}, definitions), /adapter must provide/);
  assert.throws(() => applyParameterFrame({ setParameterValueById() {}, updateAndDraw() {} }, [], definitions), /frame must be an object/);
  assert.throws(() => applyParameterFrame({ setParameterValueById() {}, updateAndDraw() {} }, {}, [
    ...definitions, definitions[0],
  ]), /invalid or duplicate/);
});
