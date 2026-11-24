import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  createWardrobeController,
  createClothPhysicsController,
  createLookAtController,
  createInteractionController,
} from "../src/index.js";

const REPO_ROOT = resolve(import.meta.dirname, "../..");
const wardrobeSpec = JSON.parse(readFileSync(resolve(REPO_ROOT, "model/wardrobe.json"), "utf8"));
const hitZonesSpec = JSON.parse(readFileSync(resolve(REPO_ROOT, "model/hit_zones.json"), "utf8"));

test("wardrobe controller equips independent slots and presets cleanly", () => {
  const wc = createWardrobeController(wardrobeSpec);
  assert.equal(wc.getState().equipped.top, "burgundy_offshoulder");

  wc.applyPreset("base_lingerie");
  assert.equal(wc.getState().equipped.top, "none");
  assert.equal(wc.getState().equipped.bottom, "none");
  assert.equal(wc.getState().equipped.underwear, "classic_black");

  wc.equip("top", "white_shirt_tied");
  wc.equip("bottom", "denim_shorts");
  assert.equal(wc.getState().equipped.top, "white_shirt_tied");
  assert.equal(wc.getState().equipped.bottom, "denim_shorts");
});

test("cloth physics stretches elastically, tears past threshold, and repairs", () => {
  const cloth = createClothPhysicsController({ tearEnabled: true });
  cloth.configureSlot("top", { tearable: true, toughness: 1.0 });

  cloth.startGrab("top", 0.5, 0.7, 750, 700, 260, 260);
  const mild = cloth.updateGrab(775, 725);
  assert.equal(mild.torn, false);
  assert.ok(mild.tension > 0.1);

  const rip = cloth.updateGrab(750, 825);
  assert.equal(rip.torn, true);
  assert.equal(cloth.getSlotState("top").tears.length, 1);
  assert.ok(cloth.getSlotState("top").integrity < 1.0);

  cloth.endGrab();
  for (let i = 0; i < 30; i++) cloth.step(1 / 60);
  cloth.repairAll();
  assert.equal(cloth.getSlotState("top").tears.length, 0);
  assert.equal(cloth.getSlotState("top").integrity, 1.0);
});

test("look-at controller drives 3-tier eyes, head, and body follow-through", () => {
  const look = createLookAtController();
  look.setTargetFromCanvasPoint(1080, 260);
  let out;
  for (let i = 0; i < 20; i++) out = look.step(1 / 60);
  assert.ok(out.trackingInputs["gaze.x"] > 0.45);
  assert.ok(out.trackingInputs["head.yawDegrees"] > 6.0);
  assert.ok(out.trackingInputs["body.yawNormalized"] > 0.15);
  assert.ok(out.extraParameters.ParamHipSway < -0.5);
});

test("interaction controller triggers touch, headpat rub, stare dwell, and tear reactions", () => {
  const ic = createInteractionController(hitZonesSpec);
  const events = [];
  ic.onReaction((e) => events.push(e));

  // Headpat rub
  const down = ic.handlePointerDown(750, 180);
  assert.equal(down.event.zoneId, "head_crown");
  ic.handleHover(830, 180, 0.05);
  ic.handleHover(670, 180, 0.05);
  ic.handlePointerUp();
  assert.ok(events.some((e) => e.type === "rub"));

  // Stare dwell on chest
  for (let i = 0; i < 30; i++) ic.handleHover(750, 640, 0.1);
  assert.ok(events.some((e) => e.type === "stare" && e.zoneId === "chest"));

  // Cloth tear reaction
  const tearEvt = ic.notifyClothTear("top");
  assert.equal(tearEvt.type, "tear");
  assert.equal(ic.step(1 / 60).blushBoost > 0.8, true);
});

test("cloth controller scopes directional slit tears by partKey and parts adjacent mesh vertices", () => {
  const cloth = createClothPhysicsController({ cols: 13, rows: 15, tearEnabled: true });
  cloth.startGrab("top", 0.38, 0.50, 720, 620, 270, 285, "torso");
  const rip = cloth.updateGrab(720, 760);
  assert.equal(rip.torn, true);
  assert.equal(rip.tear.partKey, "torso");
  assert.ok(rip.tear.radiusV < rip.tear.radiusU, "expected narrow directional slit rip");
  cloth.endGrab();
  for (let i = 0; i < 40; i++) cloth.step(1 / 60);
  const st = cloth.getSlotState("top");
  assert.equal(st.cols, 13);
  assert.equal(st.rows, 15);
  assert.ok(st.dx.some((v) => Math.abs(v) > 0.05) || st.dy.some((v) => Math.abs(v) > 0.05), "expected slit parting rest displacement");
});

