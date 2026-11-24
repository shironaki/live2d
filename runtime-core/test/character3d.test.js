import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as THREE from "../../preview/vendor/three.module.min.js";

import {
  buildCharacter3DSceneGraph,
  CAMERA_3D_PRESETS,
} from "../../preview/character3d/character-viewport.js";
import { HAND_GESTURES } from "../../preview/character3d/motion-3d.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../..");

function createHeadlessTearCanvas(w = 256, h = 256) {
  let fillCalls = 0;
  const ctx = {
    fillStyle: "#ffffff",
    fillRect() {},
    save() {},
    restore() {},
    translate() {},
    rotate() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    closePath() {},
    fill() {
      fillCalls += 1;
    },
  };
  return {
    width: w,
    height: h,
    get fillCalls() {
      return fillCalls;
    },
    getContext: () => ctx,
  };
}

test("3D 59-bone skeleton rig, sculpted anatomy, and X-Ray visualizer initialize cleanly", () => {
  const char = buildCharacter3DSceneGraph();
  assert.equal(char.rig.bones.length, 59, "Expected exact 59-bone humanoid + soft-body skeleton");

  // Verify wrists and 20 finger phalanges (5 fingers * 2 phalanges * 2 hands) exist
  for (const side of ["L", "R"]) {
    assert.ok(char.rig.boneMap[`Hand${side}`], `Missing wrist bone Hand${side}`);
    for (const f of ["Thumb", "Index", "Middle", "Ring", "Pinky"]) {
      assert.ok(char.rig.boneMap[`${f}${side}1`], `Missing proximal finger bone ${f}${side}1`);
      assert.ok(char.rig.boneMap[`${f}${side}2`], `Missing distal finger bone ${f}${side}2`);
    }
  }

  // Verify sculpted anatomy meshes have valid vertices and normalized 4-bone LBS weights
  assert.equal(char.anatomy.bodyMeshes.length, 6);
  for (const mesh of char.anatomy.bodyMeshes) {
    const pos = mesh.geometry.getAttribute("position");
    const sw = mesh.geometry.getAttribute("skinWeight");
    assert.ok(pos.count > 100, `Mesh ${mesh.name} has too few vertices`);
    for (let i = 0; i < Math.min(80, pos.count); i++) {
      assert.ok(Number.isFinite(pos.getX(i)) && Number.isFinite(pos.getY(i)) && Number.isFinite(pos.getZ(i)));
      const sumW = sw.getX(i) + sw.getY(i) + sw.getZ(i) + sw.getW(i);
      assert.ok(Math.abs(sumW - 1.0) < 1e-3, `Unnormalized LBS skin weights on ${mesh.name}: ${sumW}`);
    }
  }

  // Verify X-Ray skeleton copy updates cleanly
  char.anatomy.setXRayMode(true);
  char.skeletonHelper.visible = true;
  char.skeletonHelper.userData.update();
  assert.equal(char.skeletonHelper.visible, true);
});

test("All 6 cardinal 360° camera presets (Front, Left, Right, Back, Top, Bottom) are configured", () => {
  for (const key of ["front", "three_quarter", "left", "right", "back", "top", "bottom", "bust", "face"]) {
    const p = CAMERA_3D_PRESETS[key];
    assert.ok(p, `Missing 3D camera preset: ${key}`);
    assert.equal(p.pos.length, 3);
    assert.equal(p.target.length, 3);
    assert.ok(p.fov >= 20 && p.fov <= 60);
  }
  assert.ok(CAMERA_3D_PRESETS.front.pos[2] > 2.0, "Front camera should look from +Z");
  assert.ok(CAMERA_3D_PRESETS.back.pos[2] < -2.0, "Back camera should look from -Z");
  assert.ok(CAMERA_3D_PRESETS.left.pos[0] < -2.0, "Left view camera should orbit to -X");
  assert.ok(CAMERA_3D_PRESETS.right.pos[0] > 2.0, "Right view camera should orbit to +X");
  assert.ok(CAMERA_3D_PRESETS.top.pos[1] > 2.4, "Top camera should look from above");
  assert.ok(CAMERA_3D_PRESETS.bottom.pos[1] < 0.3, "Bottom camera should look from below");
});

test("Every canonical wardrobe item in model/wardrobe.json equips in 3D without corrupting bind inverses", () => {
  const wardrobeSpec = JSON.parse(
    fs.readFileSync(path.join(REPO_ROOT, "model/wardrobe.json"), "utf8"),
  );
  const char = buildCharacter3DSceneGraph({
    createCanvas: createHeadlessTearCanvas,
  });

  // Pose character first, then equip new 3D garments dynamically to ensure bindInverses stay pristine
  char.motion.setPose("friendly_wave");
  for (let i = 0; i < 6; i++) char.motion.update(0.05, {});
  const bindInverseSnapshot = char.rig.skeleton.boneInverses[0].elements.slice();

  for (const slot of wardrobeSpec.slots) {
    for (const item of slot.items) {
      char.wardrobe.applyEquipped({ ...char.wardrobe.activeEquipped, [slot.id]: item.id });
      assert.equal(char.wardrobe.activeEquipped[slot.id], item.id);
    }
  }

  // Bone inverses must remain strictly identical to unposed bind state
  assert.deepEqual(Array.from(char.rig.skeleton.boneInverses[0].elements), Array.from(bindInverseSnapshot));

  // Verify 3D cloth stretch & tear + full repair
  char.wardrobe.applyEquipped({
    underwear: "lace_crimson",
    top: "silk_camisole",
    bottom: "crimson_pencil_skirt",
    outerwear: "biker_jacket",
    legwear: "sheer_stockings_garter",
    footwear: "gothic_boots",
    choker: "ring_choker",
    hairStyle: "full_bangs",
  });
  const tearableMeshes = char.wardrobe.getTearableMeshes();
  assert.ok(tearableMeshes.length >= 3, "Expected multiple tearable 3D garment meshes");
  const targetMesh = tearableMeshes.find((m) => m.userData.wardrobeSlot === "top") || tearableMeshes[0];
  const hitPt = new THREE.Vector3(0.02, 1.21, 0.14);
  char.wardrobe.stretchGarmentAt(targetMesh, hitPt, new THREE.Vector3(0.015, -0.015, 0.02));
  const tearRes = char.wardrobe.tearGarmentAt(targetMesh, { x: 0.52, y: 0.48 }, hitPt, { x: 1, y: -0.5 }, 1.0);
  assert.equal(tearRes.torn, true, "Expected 3D garment tear to succeed");
  assert.ok(tearRes.damage > 0, "Expected positive 3D cloth tear damage");

  char.wardrobe.repairAll();
  assert.equal(targetMesh.userData.tearDamage || 0, 0, "Expected 0 damage after repairAll()");
});

test("All 7 canonical poses, 5 finger gestures, wrist wave, and 3D locomotion clips animate bones", () => {
  const posesSpec = JSON.parse(
    fs.readFileSync(path.join(REPO_ROOT, "model/poses.json"), "utf8"),
  );
  const char = buildCharacter3DSceneGraph();

  for (const pose of posesSpec.poses) {
    char.motion.setPose(pose.id);
    for (let i = 0; i < 8; i++) {
      char.motion.update(0.05, {
        ParamArmLAngle: 12,
        ParamArmRAngle: -15,
        ParamForearmLAngle: 20,
        ParamForearmRAngle: 25,
        ParamHipSway: 6,
        ParamLegShift: -4,
      });
    }
    assert.equal(char.motion.poseId, pose.id);
  }

  for (const gestKey of Object.keys(HAND_GESTURES)) {
    char.motion.setHandGesture(gestKey);
    char.motion.update(0.05, {});
    assert.equal(char.motion.handGestureId, gestKey);
  }

  // Active wrist wave during greeting must oscillate HandR.rotation.y
  char.motion.playAction3D("greeting");
  const handYValues = [];
  for (let i = 0; i < 20; i++) {
    char.motion.update(0.05, {});
    handYValues.push(char.rig.boneMap.HandR.rotation.y);
  }
  const minW = Math.min(...handYValues);
  const maxW = Math.max(...handYValues);
  assert.ok(maxW - minW > 0.25, `Expected active wrist wave oscillation, got range ${maxW - minW}`);

  // Spin dance rotates Hips/Root around Y
  char.motion.playAction3D("spin_dance");
  const yawValues = [];
  for (let i = 0; i < 20; i++) {
    char.motion.update(0.05, {});
    yawValues.push(Math.abs(char.rig.boneMap.Hips.rotation.y) + Math.abs(char.rig.boneMap.Root.rotation.y));
  }
  assert.ok(Math.max(...yawValues) > 0.4, "Expected 360° spin rotation on character yaw");
});
