import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "../preview/vendor/three.module.min.js";
import { HairPhysicsController } from "../preview/character3d/hair-physics.js";

function makeJoint(name, x = 0) {
  return {
    bone: {
      name,
      getWorldPosition(out) {
        return out.set(x, 1.2, 0);
      },
    },
    settings: {
      stiffness: 0.3,
      dragForce: 0.2,
      gravityPower: 0.06,
      hitRadius: 0.02,
      gravityDir: new THREE.Vector3(0, -1, 0),
    },
    resetCalls: 0,
    initCalls: 0,
    reset() {
      this.resetCalls++;
    },
    setInitState() {
      this.initCalls++;
    },
  };
}

function makeController() {
  const head = {
    getWorldPosition(out) {
      return out.set(0, 1.3, 0);
    },
    getWorldQuaternion(out) {
      return out.identity();
    },
  };
  const hairA = makeJoint("HairJoint-front", 0.01);
  const hairB = makeJoint("HairJoint-back", -0.01);
  const arm = makeJoint("LeftArmSpring", 0.1);
  const joints = new Set([hairA, hairB, arm]);
  const manager = {
    joints,
    colliders: [],
    deleteJoint(joint) {
      joints.delete(joint);
    },
    addJoint(joint) {
      joints.add(joint);
    },
  };
  const vrm = {
    springBoneManager: manager,
    humanoid: {
      getRawBoneNode: () => head,
      getNormalizedBoneNode: () => null,
    },
  };
  return { controller: new HairPhysicsController(vrm), manager, hairA, hairB, arm };
}

test("spin pose holds only hair spring joints at their bind orientation and restores the solver", () => {
  const { controller, manager, hairA, hairB, arm } = makeController();

  controller.updateBeforeVrm(1 / 60, {}, { locomotionMode: "spin_dance" });
  assert.equal(controller._spinPoseHairLocked, true);
  assert.equal(manager.joints.has(hairA), false);
  assert.equal(manager.joints.has(hairB), false);
  assert.equal(manager.joints.has(arm), true);
  assert.equal(hairA.resetCalls, 1);
  assert.equal(hairB.resetCalls, 1);

  // Repeated frames in the same clip must not remove/reset springs repeatedly.
  controller.updateBeforeVrm(1 / 60, {}, { locomotionMode: "spin_dance" });
  assert.equal(hairA.resetCalls, 1);
  assert.equal(controller._spinPoseHairJoints.length, 2);

  controller.updateBeforeVrm(1 / 60, {}, { locomotionMode: "idle" });
  assert.equal(controller._spinPoseHairLocked, false);
  assert.equal(manager.joints.has(hairA), true);
  assert.equal(manager.joints.has(hairB), true);
  assert.equal(manager.joints.has(arm), true);
  assert.equal(hairA.initCalls, 1);
  assert.equal(hairB.initCalls, 1);
});

test("disposing a viewport can safely release a spin hair lock", () => {
  const { controller, manager, hairA, hairB } = makeController();
  controller._setSpinPoseHairLock(true);
  controller._setSpinPoseHairLock(false);
  assert.equal(manager.joints.has(hairA), true);
  assert.equal(manager.joints.has(hairB), true);
  assert.equal(controller._spinPoseHairLocked, false);
});
