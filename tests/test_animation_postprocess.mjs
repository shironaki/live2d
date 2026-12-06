import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "../preview/vendor/three.module.min.js";
import { AnimationController, convergeClapWristTargets } from "../preview/character3d/animation-controller.js";
import { basisChangeWorldQuat } from "../preview/character3d/ik-fk-solver.js";

const point = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

test("clap wrist targets converge near the chest in character space without affecting distant arm motion", () => {
  const chest = new THREE.Vector3(0.1, 1.25, -0.08);
  const character = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.12, 1.4, -0.08));
  const left = chest.clone().add(new THREE.Vector3(-0.09, 0.04, 0.19).applyQuaternion(character));
  const right = chest.clone().add(new THREE.Vector3(0.10, 0.06, 0.21).applyQuaternion(character));
  assert.equal(convergeClapWristTargets(left, right, chest, character), true);
  const lRel = left.clone().sub(chest).applyQuaternion(character.clone().invert());
  const rRel = right.clone().sub(chest).applyQuaternion(character.clone().invert());
  assert.ok(Math.abs((rRel.x - lRel.x) - 0.05) < 1e-5);
  assert.ok(Math.abs(lRel.y - rRel.y) < 1e-5);
  assert.ok(Math.abs(lRel.z - rRel.z) < 1e-5);
  assert.ok(lRel.z >= 0.16);

  const distantLeft = chest.clone().add(new THREE.Vector3(-0.4, -0.1, 0.2).applyQuaternion(character));
  const distantRight = chest.clone().add(new THREE.Vector3(0.4, -0.1, 0.2).applyQuaternion(character));
  const before = [distantLeft.clone(), distantRight.clone()];
  assert.equal(convergeClapWristTargets(distantLeft, distantRight, chest, character), false);
  assert.ok(distantLeft.distanceTo(before[0]) < 1e-8);
  assert.ok(distantRight.distanceTo(before[1]) < 1e-8);
});

test("clap palm basis faces each other while fingers point up in a rotated character frame", () => {
  const character = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.12, 1.4, -0.08));
  const fingerDir = new THREE.Vector3(0, 0.88, 0.48).applyQuaternion(character).normalize();
  for (const side of ["left", "right"]) {
    const isLeft = side === "left";
    const palmNormal = new THREE.Vector3(isLeft ? -1 : 1, 0.12, 0.20).applyQuaternion(character).normalize();
    const localFinger = new THREE.Vector3(isLeft ? 1 : -1, 0, 0);
    const localPalm = new THREE.Vector3(0, -1, 0);
    const worldQ = basisChangeWorldQuat(localFinger, localPalm, fingerDir, palmNormal);
    const deltaQ = worldQ.multiply(new THREE.Quaternion(0, -1, 0, 0));
    const expectedPalm = palmNormal.clone().addScaledVector(fingerDir, -palmNormal.dot(fingerDir)).normalize();
    assert.ok(localFinger.clone().applyQuaternion(deltaQ).distanceTo(fingerDir) < 1e-5);
    assert.ok(localPalm.clone().applyQuaternion(deltaQ).distanceTo(expectedPalm) < 1e-5);
  }
});

test("two manual arm IK targets do not short-circuit remaining post-mixer processing", () => {
  const normalizedNodes = { chest: new THREE.Object3D() };
  const humanoid = {
    update() {},
    getNormalizedBoneNode(name) { return normalizedNodes[name] || null; },
    getRawBoneNode() { return null; },
  };
  const scene = { updateMatrixWorld() {} };
  const vrm = { humanoid, scene };
  let bodyResolveCalls = 0;
  const collision = {
    bonePos: {
      hips: point(0, 0.9, 0),
      chest: point(0, 1.2, 0),
      head: point(0, 1.5, 0),
      leftHand: point(-0.2, 1.1, 0.1),
      rightHand: point(0.2, 1.1, 0.1),
      leftMiddleProximal: point(-0.18, 1.1, 0.12),
      rightMiddleProximal: point(0.18, 1.1, 0.12),
      leftMiddleDistal: point(-0.16, 1.1, 0.14),
      rightMiddleDistal: point(0.16, 1.1, 0.14),
      leftLowerArm: point(-0.3, 1.15, 0),
      rightLowerArm: point(0.3, 1.15, 0),
    },
    proportions: { hipScale: 1 },
    garmentMargins: { footSole: 0 },
    updateBodyVolumes() {},
    resolveSphereVsBody(p) {
      bodyResolveCalls++;
      return { point: p.clone(), collided: false };
    },
    resolveSegmentVsTorso() { return point(); },
  };
  const ikSolver = {
    ikTargets: new Map([["ik_arm_l", {}], ["ik_arm_r", {}]]),
    fkOffsets: new Map(),
    activeContactPose: null,
    userSelectedGesture: false,
  };
  const controller = Object.create(AnimationController.prototype);
  Object.assign(controller, {
    vrm,
    currentClipId: "run",
    clipMeta: new Map(),
    _armPushOffset: { left: point(1, 0, 0), right: point(1, 0, 0) },
    _kneeSpreadRad: 0,
    _spinKneeCenterRad: 0,
  });
  let mocapNudges = 0;
  controller._applyMocapPreservingArmNudge = () => { mocapNudges++; };

  controller.sanitizeAnimatedPose(ikSolver, collision, 1 / 60);

  assert.ok(controller._armPushOffset.left.length() < 1);
  assert.ok(controller._armPushOffset.right.length() < 1);
  assert.equal(mocapNudges, 0, "manual IK hands are not overwritten by mocap nudges");
  assert.equal(bodyResolveCalls, 0, "the sanitizer leaves manual hand targets to the IK solver's collision pass");
});
