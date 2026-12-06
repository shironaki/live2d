/**
 * IkFkSolver — Analytic Two-Bone Hinge + Pole-Vector + Forearm Pronation Split +
 * Surface-Aligned Wrist/Ankle IK/FK & 12 Verified Contact Poses for Аи (`Ai`).
 *
 * Architectural guarantees:
 *   1. Closed-form Law-of-Cosines two-bone elbow & knee hinge (zero backward bending,
 *      zero hyperextension, zero iterative drift, zero frame-to-frame rotation accumulation).
 *   2. Explicit anatomical pole vectors + automatic ribcage-clearance elbow rotation so arms
 *      route AROUND the torso during self-hug, crossed arms, and waist/belly touches.
 *   3. Forearm twist distribution (55% lowerArm pronation/supination + 45% wrist) with
 *      anatomical swing/twist clamping so shoulders, elbows, and wrists never candy-wrapper.
 *   4. Unified integration with `CollisionContactSolver` so all manual IK drags AND all 12
 *      canonical contact poses respect body, garment, floor, and hand-to-hand collisions.
 */

import * as THREE from "../vendor/three.module.min.js";
import { CollisionContactSolver } from "./collision-contact-solver.js";

const FINGER_NAMES = ["Thumb", "Index", "Middle", "Ring", "Little"];
const FINGER_SEGS = ["Proximal", "Intermediate", "Distal"];
const THUMB_SEGS = ["Metacarpal", "Proximal", "Distal"];

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

/** VRM0 rotated-180Y T-pose normalized world quaternion is `(0, 1, 0, 0)`. */
const Q_TPOSE_WORLD = new THREE.Quaternion(0, 1, 0, 0);
const Q_TPOSE_WORLD_INV = new THREE.Quaternion(0, -1, 0, 0);

/** 30-bone 3D finger presets (radians; +curl bends into palm). */
export const HAND_GESTURES_3D = {
  natural: {
    Thumb: [0.58, 0.30, 0.18],
    Index: [0.24, 0.30, 0.18],
    Middle: [0.30, 0.38, 0.22],
    Ring: [0.38, 0.44, 0.28],
    Little: [0.44, 0.50, 0.32],
    spread: 0.015,
  },
  open: {
    Thumb: [-0.08, -0.02, 0.0],
    Index: [-0.02, 0.02, 0.0],
    Middle: [-0.02, 0.02, 0.0],
    Ring: [-0.01, 0.02, 0.0],
    Little: [-0.02, 0.02, 0.0],
    spread: 0.14,
  },
  clap_flat: {
    Thumb: [0.08, 0.06, 0.02],
    Index: [0.04, 0.06, 0.04],
    Middle: [0.05, 0.07, 0.04],
    Ring: [0.06, 0.08, 0.05],
    Little: [0.08, 0.10, 0.06],
    spread: 0.05,
  },
  surface_cup: {
    Thumb: [0.38, 0.36, 0.22],
    Index: [0.28, 0.34, 0.22],
    Middle: [0.30, 0.36, 0.23],
    Ring: [0.32, 0.38, 0.25],
    Little: [0.34, 0.40, 0.27],
    spread: 0.085,
  },
  delicate_pinch: {
    Thumb: [0.42, 0.38, 0.22],
    Index: [0.36, 0.44, 0.28],
    Middle: [0.48, 0.56, 0.36],
    Ring: [0.68, 0.78, 0.52],
    Little: [0.76, 0.84, 0.58],
    spread: 0.04,
  },
  cuff_hold: {
    Thumb: [0.52, 0.52, 0.32],
    Index: [0.30, 0.38, 0.22],
    Middle: [0.56, 0.64, 0.40],
    Ring: [0.64, 0.74, 0.47],
    Little: [0.72, 0.82, 0.54],
    spread: 0.05,
  },
  peace: {
    Thumb: [0.55, 0.65, 0.45],
    Index: [-0.05, 0.0, 0.0],
    Middle: [-0.05, 0.0, 0.0],
    Ring: [1.14, 1.22, 0.82],
    Little: [1.18, 1.25, 0.85],
    spread: 0.20,
  },
  fist: {
    Thumb: [0.58, 0.74, 0.52],
    Index: [1.20, 1.30, 0.90],
    Middle: [1.24, 1.34, 0.94],
    Ring: [1.26, 1.36, 0.96],
    Little: [1.30, 1.38, 0.98],
    spread: 0.0,
  },
  heart_wave: {
    Thumb: [0.26, 0.32, 0.22],
    Index: [0.30, 0.44, 0.32],
    Middle: [0.42, 0.54, 0.38],
    Ring: [0.54, 0.64, 0.44],
    Little: [0.22, 0.28, 0.18],
    spread: 0.08,
  },
};

/**
 * All 12 Mandatory Contact Poses (Section 2 P0):
 * Every pose specifies surface anchors, anatomical elbow poles, palm normals, finger wrap,
 * and subtle head/torso expression follow-through.
 */
export const CONTACT_POSES_3D = {
  hands_on_waist: {
    id: "hands_on_waist",
    labelRu: "Руки на талии",
    gesture: "surface_cup",
    spineEuler: [0.03, 0.0, 0.03],
    headEuler: [0.02, 0.05, -0.04],
  },
  hands_on_belly: {
    id: "hands_on_belly",
    labelRu: "Ладони на животе",
    gesture: "surface_cup",
    spineEuler: [0.04, 0.0, 0.0],
    headEuler: [0.06, 0.0, 0.02],
  },
  arms_crossed_chest: {
    id: "arms_crossed_chest",
    labelRu: "Руки на груди",
    gesture: "surface_cup",
    spineEuler: [-0.03, 0.04, 0.0],
    headEuler: [0.02, -0.05, 0.03],
  },
  self_hug: {
    id: "self_hug",
    labelRu: "Объятие себя",
    gesture: "surface_cup",
    spineEuler: [0.07, 0.0, 0.02],
    headEuler: [0.09, 0.04, -0.06],
  },
  hands_opposite_shoulders: {
    id: "hands_opposite_shoulders",
    labelRu: "Руки на плечах",
    gesture: "surface_cup",
    spineEuler: [0.03, 0.0, 0.0],
    headEuler: [0.04, 0.0, -0.03],
  },
  clapping: {
    id: "clapping",
    labelRu: "Хлопки в ладоши",
    gesture: "clap_flat",
    animated: true,
    spineEuler: [-0.02, 0.0, 0.0],
    headEuler: [-0.03, 0.0, 0.04],
  },
  handshake: {
    id: "handshake",
    labelRu: "Рукопожатие",
    gesture: "open",
    spineEuler: [0.05, -0.08, 0.0],
    headEuler: [0.03, -0.06, -0.03],
  },
  touch_cheek: {
    id: "touch_cheek",
    labelRu: "Касание щеки",
    gesture: "surface_cup",
    spineEuler: [0.02, 0.03, 0.02],
    headEuler: [0.05, -0.04, -0.09],
  },
  fix_hair: {
    id: "fix_hair",
    labelRu: "Поправить волосы",
    gesture: "delicate_pinch",
    spineEuler: [-0.02, -0.03, -0.02],
    headEuler: [0.04, 0.06, 0.08],
  },
  fix_choker: {
    id: "fix_choker",
    labelRu: "Поправить чокер",
    gesture: "delicate_pinch",
    spineEuler: [0.02, 0.02, 0.0],
    headEuler: [-0.04, -0.04, 0.03],
  },
  fix_sleeve: {
    id: "fix_sleeve",
    labelRu: "Поправить рукав",
    gesture: "cuff_hold",
    spineEuler: [0.04, -0.06, 0.0],
    headEuler: [0.10, 0.08, -0.03],
  },
  fix_skirt: {
    id: "fix_skirt",
    labelRu: "Поправить юбку",
    gesture: "surface_cup",
    spineEuler: [0.08, 0.0, 0.0],
    headEuler: [0.12, 0.0, 0.02],
  },
};

/** Interactive 3D joint handles exposed in Body Possession Mode. */
export const POSSESSION_HANDLE_DEFS = [
  { id: "head", bone: "head", kind: "fk", radius: 0.034, color: 0xff477e, labelRu: "Голова (наклон и поворот)" },
  { id: "upperChest", bone: "upperChest", kind: "fk", radius: 0.036, color: 0xff477e, labelRu: "Грудь / Корпус (прогиб)" },
  { id: "spine", bone: "spine", kind: "fk", radius: 0.034, color: 0xff477e, labelRu: "Талия (изгиб)" },
  { id: "hips", bone: "hips", kind: "hips", radius: 0.040, color: 0xff85a1, labelRu: "Таз (покачивание и присед 3D)" },

  { id: "leftShoulder", bone: "leftShoulder", kind: "fk", radius: 0.024, color: 0xffbe0b, labelRu: "Левая ключица" },
  { id: "rightShoulder", bone: "rightShoulder", kind: "fk", radius: 0.024, color: 0xffbe0b, labelRu: "Правая ключица" },

  { id: "leftLowerArm", bone: "leftLowerArm", kind: "fk", radius: 0.026, color: 0xffbe0b, labelRu: "Левый локоть" },
  { id: "rightLowerArm", bone: "rightLowerArm", kind: "fk", radius: 0.026, color: 0xffbe0b, labelRu: "Правый локоть" },

  { id: "leftHand", bone: "leftHand", kind: "ik_arm_l", radius: 0.034, color: 0x00f5d4, labelRu: "Левая кисть (3D IK захват)" },
  { id: "rightHand", bone: "rightHand", kind: "ik_arm_r", radius: 0.034, color: 0x00f5d4, labelRu: "Правая кисть (3D IK захват)" },

  { id: "leftLowerLeg", bone: "leftLowerLeg", kind: "fk", radius: 0.028, color: 0xffbe0b, labelRu: "Левое колено" },
  { id: "rightLowerLeg", bone: "rightLowerLeg", kind: "fk", radius: 0.028, color: 0xffbe0b, labelRu: "Правое колено" },

  { id: "leftFoot", bone: "leftFoot", kind: "ik_leg_l", radius: 0.034, color: 0x00f5d4, labelRu: "Левая стопа (3D IK захват)" },
  { id: "rightFoot", bone: "rightFoot", kind: "ik_leg_r", radius: 0.034, color: 0x00f5d4, labelRu: "Правая стопа (3D IK захват)" },

  { id: "bustLeft", rawName: "J_Sec_L_Bust1", kind: "soft_bust", radius: 0.026, color: 0xc77dff, labelRu: "Грудь Л (Soft-Body физика)" },
  { id: "bustRight", rawName: "J_Sec_R_Bust1", kind: "soft_bust", radius: 0.026, color: 0xc77dff, labelRu: "Грудь П (Soft-Body физика)" },
];

/** Per-joint physiological Euler rotation limits (radians) in VRM normalized bone space. */
const FK_JOINT_LIMITS = {
  head: { x: [-0.58, 0.58], y: [-0.82, 0.82], z: [-0.46, 0.46] },
  neck: { x: [-0.42, 0.42], y: [-0.52, 0.52], z: [-0.35, 0.35] },
  upperChest: { x: [-0.36, 0.36], y: [-0.42, 0.42], z: [-0.32, 0.32] },
  chest: { x: [-0.32, 0.32], y: [-0.38, 0.38], z: [-0.28, 0.28] },
  spine: { x: [-0.38, 0.38], y: [-0.42, 0.42], z: [-0.34, 0.34] },
  hips: { x: [-0.35, 0.35], y: [-0.55, 0.55], z: [-0.35, 0.35] },
  leftShoulder: { x: [-0.20, 0.20], y: [-0.32, 0.32], z: [-0.18, 0.48] },
  rightShoulder: { x: [-0.20, 0.20], y: [-0.32, 0.32], z: [-0.48, 0.18] },
  leftLowerArm: { x: [-0.35, 0.35], y: [-2.42, -0.04], z: [-0.35, 0.35] },
  rightLowerArm: { x: [-0.35, 0.35], y: [0.04, 2.42], z: [-0.35, 0.35] },
  leftLowerLeg: { x: [-2.45, -0.02], y: [-0.18, 0.18], z: [-0.12, 0.12] },
  rightLowerLeg: { x: [-2.45, -0.02], y: [-0.18, 0.18], z: [-0.12, 0.12] },
};

/**
 * Convert an orthonormal T-pose basis `(b0, h0, c0)` -> desired world basis `(b1, h1, c1)`
 * into a VRM0 normalized bone World Quaternion (`Q_world = Q_delta * Q_TPOSE_WORLD`).
 */
export function basisChangeWorldQuat(b0, h0, b1, h1) {
  const c0 = new THREE.Vector3().crossVectors(b0, h0).normalize();
  const h0Ortho = new THREE.Vector3().crossVectors(c0, b0).normalize();

  const c1 = new THREE.Vector3().crossVectors(b1, h1).normalize();
  const h1Ortho = new THREE.Vector3().crossVectors(c1, b1).normalize();

  const m0 = new THREE.Matrix4().makeBasis(b0, h0Ortho, c0);
  const m1 = new THREE.Matrix4().makeBasis(b1, h1Ortho, c1);
  const mDelta = m1.multiply(m0.transpose());
  const qDelta = new THREE.Quaternion().setFromRotationMatrix(mDelta);
  return qDelta.multiply(Q_TPOSE_WORLD);
}

export class IkFkSolver {
  constructor(vrm, scene, collisionSolver = null) {
    this.vrm = vrm;
    this.scene = scene;
    this.collision = collisionSolver || new CollisionContactSolver(vrm);
    this.enabled = false;
    this.holdPose = true;

    // Active IK world targets (`ik_arm_l`, `ik_arm_r`, `ik_leg_l`, `ik_leg_r`)
    // Entry: `{ target: Vector3, weight: number, poleWorld?: Vector3, palmNormal?: Vector3, fingerDir?: Vector3 }`
    this.ikTargets = new Map();
    this.fkOffsets = new Map();
    this.hipsOffset = new THREE.Vector3();

    // Active Contact Pose (`null` or key in `CONTACT_POSES_3D`)
    this.activeContactPose = null;
    this._contactBlend = 0;

    // Measure exact rest bone segment lengths once in T-pose
    this.segmentLengths = this._measureRestSegments();

    // Soft-body independent dual-breast spring state
    this.rawBustNodes = { left: null, right: null };
    vrm.scene.traverse((obj) => {
      if (obj.name === "J_Sec_L_Bust1") this.rawBustNodes.left = obj;
      if (obj.name === "J_Sec_R_Bust1") this.rawBustNodes.right = obj;
    });
    this.bustPull = {
      left: new THREE.Vector3(),
      right: new THREE.Vector3(),
      velL: new THREE.Vector3(),
      velR: new THREE.Vector3(),
    };

    // Physical touch recoil & gentle caress head-lean springs
    this.recoil = {
      head: new THREE.Vector3(),
      headVel: new THREE.Vector3(),
      chest: new THREE.Vector3(),
      chestVel: new THREE.Vector3(),
    };
    this.caressLean = new THREE.Vector2(0, 0);
    this._caressDecayTimer = 0;

    // Organic liveliness parameters
    this.breathIntensity = 1.0;
    this.jiggleMultiplier = 1.0;
    this.windStrength = 0.18;
    this._time = 0;
    this._heartExcitement = 0;

    // 30-bone 3D hand gesture state
    this.handGesture = "natural";
    this.userSelectedGesture = false;
    this._currentFingerCurl = {};

    // Body proportion sculpt scales
    this.proportions = {
      bustScale: 1.0,
      hipScale: 1.0,
      waistScale: 1.0,
      legScale: 1.0,
    };

    // 3D Gizmo group
    this.gizmoGroup = new THREE.Group();
    this.gizmoGroup.name = "BodyPossessionGizmos3D";
    this.gizmoGroup.visible = false;
    this.handleEntries = [];
    this._buildGizmos();
    if (this.scene) {
      this.scene.add(this.gizmoGroup);
    }
  }

  _measureRestSegments() {
    const hum = this.vrm.humanoid;
    const wp = (n) => {
      const v = new THREE.Vector3();
      hum.getRawBoneNode(n)?.getWorldPosition(v);
      return v;
    };
    this.vrm.scene.updateMatrixWorld(true);
    const unit = (a, b, fallback) => {
      const d = wp(b).sub(wp(a));
      return d.lengthSq() > 1e-6 ? d.normalize() : fallback;
    };
    this.restBoneDirs = {
      armUpperL: unit("leftUpperArm", "leftLowerArm", new THREE.Vector3(1, 0, 0)),
      armLowerL: unit("leftLowerArm", "leftHand", new THREE.Vector3(1, 0, 0)),
      armUpperR: unit("rightUpperArm", "rightLowerArm", new THREE.Vector3(-1, 0, 0)),
      armLowerR: unit("rightLowerArm", "rightHand", new THREE.Vector3(-1, 0, 0)),
      legUpperL: unit("leftUpperLeg", "leftLowerLeg", new THREE.Vector3(0, -1, 0)),
      legLowerL: unit("leftLowerLeg", "leftFoot", new THREE.Vector3(0, -1, 0)),
      legUpperR: unit("rightUpperLeg", "rightLowerLeg", new THREE.Vector3(0, -1, 0)),
      legLowerR: unit("rightLowerLeg", "rightFoot", new THREE.Vector3(0, -1, 0)),
    };
    return {
      armUpperL: wp("leftUpperArm").distanceTo(wp("leftLowerArm")) || 0.2193,
      armLowerL: wp("leftLowerArm").distanceTo(wp("leftHand")) || 0.2143,
      armUpperR: wp("rightUpperArm").distanceTo(wp("rightLowerArm")) || 0.2193,
      armLowerR: wp("rightLowerArm").distanceTo(wp("rightHand")) || 0.2143,
      legUpperL: wp("leftUpperLeg").distanceTo(wp("leftLowerLeg")) || 0.3661,
      legLowerL: wp("leftLowerLeg").distanceTo(wp("leftFoot")) || 0.4257,
      legUpperR: wp("rightUpperLeg").distanceTo(wp("rightLowerLeg")) || 0.3661,
      legLowerR: wp("rightLowerLeg").distanceTo(wp("rightFoot")) || 0.4257,
    };
  }

  _buildGizmos() {
    for (const def of POSSESSION_HANDLE_DEFS) {
      let rawNode = null;
      if (def.bone) {
        rawNode = this.vrm.humanoid?.getRawBoneNode(def.bone);
      } else if (def.rawName) {
        rawNode = def.rawName === "J_Sec_L_Bust1" ? this.rawBustNodes.left : this.rawBustNodes.right;
      }
      if (!rawNode) continue;

      const geo = new THREE.SphereGeometry(def.radius, 16, 16);
      const mat = new THREE.MeshBasicMaterial({
        color: def.color,
        transparent: true,
        opacity: 0.76,
        depthTest: false,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.renderOrder = 1050;
      mesh.userData.possessionHandle = def;

      const ringGeo = new THREE.RingGeometry(def.radius * 1.18, def.radius * 1.42, 24);
      const ringMat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.45,
        side: THREE.DoubleSide,
        depthTest: false,
      });
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.renderOrder = 1051;
      mesh.add(ring);

      this.gizmoGroup.add(mesh);
      this.handleEntries.push({ def, rawNode, mesh, ring });
    }
  }

  setEnabled(on) {
    this.enabled = Boolean(on);
    this.gizmoGroup.visible = this.enabled;
    return this.enabled;
  }

  setHoldPose(hold) {
    this.holdPose = Boolean(hold);
    return this.holdPose;
  }

  hasCustomPose() {
    return (
      Boolean(this.activeContactPose) ||
      this.ikTargets.size > 0 ||
      this.fkOffsets.size > 0 ||
      this.hipsOffset.lengthSq() > 1e-5
    );
  }

  resetAllPoses() {
    this.activeContactPose = null;
    this._contactBlend = 0;
    this.ikTargets.clear();
    this.fkOffsets.clear();
    this.hipsOffset.set(0, 0, 0);
    this.bustPull.left.set(0, 0, 0);
    this.bustPull.right.set(0, 0, 0);
    this.userSelectedGesture = false;
    this.handGesture = "natural";
  }

  resetPose() {
    this.resetAllPoses();
  }

  setContactPose(poseId) {
    if (!poseId || !(poseId in CONTACT_POSES_3D)) {
      this.activeContactPose = null;
      this.ikTargets.clear();
      return null;
    }
    this.activeContactPose = poseId;
    this._contactBlend = 1.0;
    const def = CONTACT_POSES_3D[poseId];
    if (def.gesture) {
      this.handGesture = def.gesture;
      this._currentFingerCurl = {};
    }
    return def;
  }

  setHandGesture(gestureId, fromUser = true) {
    if (gestureId in HAND_GESTURES_3D) {
      this.handGesture = gestureId;
      this.userSelectedGesture = Boolean(fromUser);
    }
    return this.handGesture;
  }

  setBodyProportions(next = {}) {
    if (next.bustScale !== undefined) this.proportions.bustScale = clamp(Number(next.bustScale), 0.72, 1.55);
    if (next.hipScale !== undefined) this.proportions.hipScale = clamp(Number(next.hipScale), 0.85, 1.28);
    if (next.waistScale !== undefined) this.proportions.waistScale = clamp(Number(next.waistScale), 0.82, 1.22);
    if (next.legScale !== undefined) this.proportions.legScale = clamp(Number(next.legScale), 0.90, 1.14);
    this.collision.setProportions(this.proportions);
    this._applyProportionsToRawSkeleton();
    return { ...this.proportions };
  }

  _applyProportionsToRawSkeleton() {
    const { bustScale, hipScale, waistScale, legScale } = this.proportions;
    if (this.rawBustNodes.left) this.rawBustNodes.left.scale.setScalar(bustScale);
    if (this.rawBustNodes.right) this.rawBustNodes.right.scale.setScalar(bustScale);

    const hipsRaw = this.vrm.humanoid?.getRawBoneNode("hips");
    const spineRaw = this.vrm.humanoid?.getRawBoneNode("spine");
    const chestRaw = this.vrm.humanoid?.getRawBoneNode("chest");
    const safeHip = Math.max(0.8, hipScale);
    const safeWaist = Math.max(0.8, waistScale);

    if (hipsRaw) hipsRaw.scale.set(safeHip, legScale, safeHip);
    if (spineRaw) spineRaw.scale.set(safeWaist / safeHip, 1.0 / Math.max(0.85, legScale), safeWaist / safeHip);
    if (chestRaw) chestRaw.scale.set(1.0 / safeWaist, 1.0, 1.0 / safeWaist);

    for (const legBone of ["leftUpperLeg", "rightUpperLeg"]) {
      const legRaw = this.vrm.humanoid?.getRawBoneNode(legBone);
      if (legRaw) legRaw.scale.set(1.0 / safeHip, 1.0, 1.0 / safeHip);
    }
  }

  setIkTarget(chainKey, worldPos, weight = 1.0, options = {}) {
    if (!["ik_arm_l", "ik_arm_r", "ik_leg_l", "ik_leg_r"].includes(chainKey)) return;
    // Manual drag overrides any preset contact pose cleanly
    if (!options.fromContactPose) {
      this.activeContactPose = null;
    }
    this.ikTargets.set(chainKey, {
      target: worldPos.clone(),
      weight: clamp(weight, 0, 1),
      fromContactPose: Boolean(options.fromContactPose),
      poleWorld: options.poleWorld ? options.poleWorld.clone() : null,
      palmNormal: options.palmNormal ? options.palmNormal.clone().normalize() : null,
      fingerDir: options.fingerDir ? options.fingerDir.clone().normalize() : null,
    });
  }

  addFkDelta(boneName, dxRad, dyRad, dzRad = 0) {
    const cur = this.fkOffsets.get(boneName) || new THREE.Euler(0, 0, 0, "XYZ");
    const lim = FK_JOINT_LIMITS[boneName] || { x: [-0.65, 0.65], y: [-0.65, 0.65], z: [-0.65, 0.65] };
    cur.x = clamp(cur.x + dxRad, lim.x[0], lim.x[1]);
    cur.y = clamp(cur.y + dyRad, lim.y[0], lim.y[1]);
    cur.z = clamp(cur.z + dzRad, lim.z[0], lim.z[1]);
    this.fkOffsets.set(boneName, cur);
  }

  /**
   * 3D Pelvis Crouch / Squat & Contrapposto Sway!
   * Anchors both feet at natural shoulder-width stance via twist-free Leg IK + lumbopelvic rhythm!
   */
  addHipsDelta(worldDelta) {
    this.hipsOffset.x = clamp(this.hipsOffset.x + worldDelta.x, -0.22, 0.22);
    this.hipsOffset.y = clamp(this.hipsOffset.y + worldDelta.y, -0.28, 0.10);
    this.hipsOffset.z = clamp(this.hipsOffset.z + worldDelta.z, -0.18, 0.18);

    const cur = this.fkOffsets.get("hips") || new THREE.Euler(0, 0, 0, "XYZ");
    cur.z = clamp(-this.hipsOffset.x * 0.65, -0.26, 0.26);
    this.fkOffsets.set("hips", cur);

    if (this.hipsOffset.y < -0.012) {
      const footY = 0.088 + (this.collision?.garmentMargins?.footSole || 0.012);
      if (!this.ikTargets.has("ik_leg_l")) {
        this.ikTargets.set("ik_leg_l", { target: new THREE.Vector3(0.095, footY, 0.008), weight: 1.0, autoSquat: true });
      }
      if (!this.ikTargets.has("ik_leg_r")) {
        this.ikTargets.set("ik_leg_r", { target: new THREE.Vector3(-0.095, footY, 0.008), weight: 1.0, autoSquat: true });
      }
    } else {
      if (this.ikTargets.get("ik_leg_l")?.autoSquat) this.ikTargets.delete("ik_leg_l");
      if (this.ikTargets.get("ik_leg_r")?.autoSquat) this.ikTargets.delete("ik_leg_r");
    }
  }

  setSoftBustPull(side, worldDelta) {
    const vec = side === "left" ? this.bustPull.left : this.bustPull.right;
    vec.set(
      clamp(worldDelta.x * 2.2, -0.34, 0.34),
      clamp(worldDelta.y * 2.2, -0.34, 0.34),
      clamp(worldDelta.z * 2.2, -0.28, 0.28)
    );
    this._heartExcitement = Math.min(1.0, this._heartExcitement + 0.12);
  }

  releaseSoftBustPull(side) {
    if (side === "left" || !side) this.bustPull.velL.addScaledVector(this.bustPull.left, -13.0);
    if (side === "right" || !side) this.bustPull.velR.addScaledVector(this.bustPull.right, -13.0);
  }

  applyTouchRecoil(part, hitDirWorld, strength = 1.0) {
    const s = strength * this.jiggleMultiplier;
    this._heartExcitement = Math.min(1.0, this._heartExcitement + 0.18 * strength);
    if (part === "head") {
      this.recoil.headVel.x += -hitDirWorld.z * 1.8 * s;
      this.recoil.headVel.z += hitDirWorld.x * 2.0 * s;
    } else {
      this.recoil.chestVel.x += -hitDirWorld.z * 1.5 * s;
      this.recoil.chestVel.z += hitDirWorld.x * 1.4 * s;
    }
  }

  addCaressLean(dx, dy) {
    this.caressLean.x = clamp(this.caressLean.x + dx * 0.35, -0.24, 0.24);
    this.caressLean.y = clamp(this.caressLean.y + dy * 0.35, -0.18, 0.18);
    this._caressDecayTimer = 0.75;
    this._heartExcitement = Math.min(1.0, this._heartExcitement + 0.03);
  }

  applyBustImpulse(side, velVec, strength = 1.0) {
    const s = strength * this.jiggleMultiplier;
    if (side === "left" || !side) this.bustPull.velL.addScaledVector(velVec, 3.5 * s);
    if (side === "right" || !side) this.bustPull.velR.addScaledVector(velVec, 3.5 * s);
  }

  applyPhysicalTouchImpulse(zone, hitDirWorld, strength = 1.0) {
    const s = strength * this.jiggleMultiplier;
    this._heartExcitement = Math.min(1.0, this._heartExcitement + 0.24);
    if (zone === "head_pat" || zone === "face_cheek" || zone === "hair") {
      this.recoil.headVel.x += -hitDirWorld.z * 2.0 * s;
      this.recoil.headVel.z += hitDirWorld.x * 2.2 * s;
    } else if (zone === "chest_bust" || zone === "shoulders_chest") {
      this.recoil.chestVel.x += -hitDirWorld.z * 1.6 * s;
      this.recoil.chestVel.y += hitDirWorld.x * 1.4 * s;
      this.bustPull.velL.set((Math.random() - 0.5) * 3.8 * s, 4.4 * s, 2.0 * s);
      this.bustPull.velR.set((Math.random() - 0.5) * 3.8 * s, 4.2 * s, 2.0 * s);
    } else {
      this.recoil.chestVel.z += hitDirWorld.x * 1.3 * s;
    }
  }

  applyCaressStroke(nx, ny) {
    this.caressLean.x = clamp(nx * 0.20, -0.22, 0.22);
    this.caressLean.y = clamp(-ny * 0.15, -0.16, 0.16);
    this._caressDecayTimer = 0.65;
    this._heartExcitement = Math.min(1.0, this._heartExcitement + 0.04);
  }

  /**
   * Populate live surface-anchored IK targets & palm orientations for all 12 Contact Poses!
   */
  _evaluateContactPoseTargets() {
    const poseId = this.activeContactPose;
    if (!poseId || !(poseId in CONTACT_POSES_3D)) return;
    this.collision.updateBodyVolumes();
    const bp = this.collision.bonePos;
    if (!bp.chest || !bp.hips || !bp.head) return;

    const setArm = (side, target, palmNormal, fingerDir, poleWorld) => {
      this.setIkTarget(side === "left" ? "ik_arm_l" : "ik_arm_r", target, 1.0, {
        fromContactPose: true,
        palmNormal,
        fingerDir,
        poleWorld,
      });
    };

    // Release opposite arm if previous contact pose was dual-handed and new one is single-handed
    const singleHanded = new Set(["handshake", "touch_cheek", "fix_hair", "fix_choker"]);
    if (singleHanded.has(poseId)) {
      this.ikTargets.delete("ik_arm_l");
      this.ikTargets.delete("ik_arm_r");
    }
    // 📌 Single-handed pose: pin the FREE arm to a relaxed hanging pose so the mocap idle
    // loop can't swing it out into a "zombie"/T-pose while the other hand works.
    const freeArmFor = { handshake: "left", touch_cheek: "left", fix_choker: "left", fix_hair: "right" };
    const freeSide = freeArmFor[poseId];
    if (freeSide) {
      const sFree = freeSide === "left" ? 1 : -1;
      const sh = this.collision.bonePos[`${freeSide}UpperArm`];
      if (sh) {
        const hangPos = new THREE.Vector3(sh.x + sFree * 0.115, sh.y - 0.495, sh.z + 0.03);
        setArm(
          freeSide,
          hangPos,
          new THREE.Vector3(-sFree * 0.32, 0.04, 0.94).normalize(),
          new THREE.Vector3(sFree * 0.07, -0.97, 0.22).normalize(),
          new THREE.Vector3(sh.x + sFree * 0.09, sh.y - 0.18, sh.z - 0.27)
        );
      }
    }

    if (poseId === "hands_on_waist") {
      // 1. Both palms cupping lateral waist curves (`wristPos = palmAnchor - 0.046 * fingerDir` -> 2mm palm contact!)
      for (const side of ["left", "right"]) {
        const s = side === "left" ? 1 : -1;
        const anc = this.collision.getSurfaceAnchor("waist_side", side);
        const fingerDir = new THREE.Vector3(-s * 0.25, -0.46, 0.85).normalize();
        const wristPos = anc.point.clone().addScaledVector(fingerDir, -0.046);
        const palmInward = anc.normal.clone().negate();
        const pole = new THREE.Vector3(bp.chest.x + s * 0.44, bp.chest.y - 0.04, bp.chest.z - 0.14);
        setArm(side, wristPos, palmInward, fingerDir, pole);
      }
    } else if (poseId === "hands_on_belly") {
      // 2. Both palms resting flush ON front lower abdomen (`image-37` fix: zero air gap, zero cloth clip!)
      for (const side of ["left", "right"]) {
        const s = side === "left" ? 1 : -1;
        const anc = this.collision.getSurfaceAnchor("belly_front", side);
        const fingerDir = new THREE.Vector3(-s * 0.86, -0.44, 0.24).normalize();
        const wristPos = anc.point.clone().addScaledVector(fingerDir, -0.046);
        const palmInward = anc.normal.clone().negate();
        const pole = new THREE.Vector3(bp.chest.x + s * 0.34, bp.chest.y - 0.08, bp.chest.z - 0.08);
        setArm(side, wristPos, palmInward, fingerDir, pole);
      }
    } else if (poseId === "arms_crossed_chest") {
      // 3. Arms folded snugly across underbust/ribcage (`image-38` fix: forearms hug torso, hands cup opposite arms!)
      for (const side of ["left", "right"]) {
        const s = side === "left" ? 1 : -1;
        const anc = this.collision.getSurfaceAnchor("crossed_chest", side);
        const fingerDir = new THREE.Vector3(-s * 0.84, 0.36, -0.40).normalize();
        const wristPos = anc.point.clone().addScaledVector(fingerDir, -0.036);
        const palmInward = anc.normal.clone().negate();
        const pole = new THREE.Vector3(bp.chest.x + s * 0.16, bp.chest.y - 0.16, bp.chest.z + 0.42);
        setArm(side, wristPos, palmInward, fingerDir, pole);
      }
    } else if (poseId === "self_hug") {
      // 4. Warm self-hug: palms & fingers wrap directly onto opposite upper ribs / outer deltoids!
      for (const side of ["left", "right"]) {
        const s = side === "left" ? 1 : -1;
        const anc = this.collision.getSurfaceAnchor("self_hug_ribs", side);
        const fingerDir = new THREE.Vector3(-s * 0.60, 0.50, -0.62).normalize();
        const wristPos = anc.point.clone().addScaledVector(fingerDir, -0.038);
        const palmInward = anc.normal.clone().negate();
        const pole = new THREE.Vector3(bp.chest.x + s * 0.14, bp.chest.y - 0.18, bp.chest.z + 0.44);
        setArm(side, wristPos, palmInward, fingerDir, pole);
      }
    } else if (poseId === "hands_opposite_shoulders") {
      // 5. Hands resting flush on opposite clavicles / front shoulders
      for (const side of ["left", "right"]) {
        const s = side === "left" ? 1 : -1;
        const anc = this.collision.getSurfaceAnchor("opposite_shoulder", side);
        const fingerDir = new THREE.Vector3(-s * 0.48, 0.64, -0.60).normalize();
        const wristPos = anc.point.clone().addScaledVector(fingerDir, -0.044);
        const palmInward = anc.normal.clone().negate();
        const pole = new THREE.Vector3(bp.chest.x + s * 0.14, bp.chest.y - 0.14, bp.chest.z + 0.46);
        setArm(side, wristPos, palmInward, fingerDir, pole);
      }
    } else if (poseId === "clapping") {
      // 6. Clapping: palms truly meet face-to-face in front of chest (3.2cm palm-center distance = skin-to-skin contact!)
      const beat = Math.pow(Math.abs(Math.sin(this._time * 5.4)), 1.25);
      const halfGap = 0.016 + beat * 0.076;
      const bobY = Math.cos(this._time * 10.8) * 0.010;
      const center = new THREE.Vector3(bp.chest.x, bp.chest.y + 0.06 + bobY, bp.chest.z + 0.19);

      const lFinger = new THREE.Vector3(-0.06, 0.86, 0.50).normalize();
      const rFinger = new THREE.Vector3(0.06, 0.86, 0.50).normalize();
      const lPos = new THREE.Vector3(center.x + halfGap, center.y, center.z).addScaledVector(lFinger, -0.045);
      const rPos = new THREE.Vector3(center.x - halfGap, center.y, center.z).addScaledVector(rFinger, -0.045);
      setArm(
        "left",
        lPos,
        new THREE.Vector3(-0.97, 0.12, 0.20).normalize(),
        lFinger,
        new THREE.Vector3(bp.chest.x + 0.30, bp.chest.y - 0.14, bp.chest.z + 0.06)
      );
      setArm(
        "right",
        rPos,
        new THREE.Vector3(0.97, 0.12, 0.20).normalize(),
        rFinger,
        new THREE.Vector3(bp.chest.x - 0.30, bp.chest.y - 0.14, bp.chest.z + 0.06)
      );
    } else if (poseId === "handshake") {
      // 7. Handshake: right hand extended forward and clearly OUTSIDE the bust silhouette (waist height),
      // so the forearm never overlaps the bust from any review camera ("переливается с грудью" fix!)
      // Keep the target within the measured shoulder-to-wrist reach envelope (the old
      // 0.345 m lateral + 0.28 m forward point exceeded it and left the handshake arm hanging).
      const hsPos = new THREE.Vector3(bp.chest.x - 0.30, bp.chest.y + 0.14, bp.chest.z + 0.19);
      setArm(
        "right",
        hsPos,
        new THREE.Vector3(0.94, 0.24, 0.23).normalize(),
        new THREE.Vector3(0.10, -0.10, 0.98).normalize(),
        new THREE.Vector3(bp.chest.x - 0.43, bp.chest.y - 0.19, bp.chest.z - 0.06)
      );
    } else if (poseId === "touch_cheek") {
      // 8. Cupping right cheek gently (`palmAnchor - 0.048 * fingerDir` puts palm & fingers right on cheek!)
      const anc = this.collision.getSurfaceAnchor("cheek", "right");
      // Put the fingertip contact on the lower cheek, in front of the side fringe rather
      // than at the temple where the palm disappeared into hair in the review camera.
      anc.point.y -= 0.055;
      anc.point.z += 0.028;
      const fingerDir = new THREE.Vector3(0.20, 0.82, 0.52).normalize();
      const wristPos = anc.point.clone().addScaledVector(fingerDir, -0.038);
      setArm(
        "right",
        wristPos,
        anc.normal.clone().negate(),
        fingerDir,
        new THREE.Vector3(bp.chest.x - 0.30, bp.chest.y - 0.06, bp.chest.z + 0.26)
      );
    } else if (poseId === "fix_hair") {
      // 9. Delicately tucking hair behind left ear
      const anc = this.collision.getSurfaceAnchor("hair_ear", "left");
      const sway = Math.sin(this._time * 2.6) * 0.008;
      const fingerDir = new THREE.Vector3(-0.16, 0.90, 0.34).normalize();
      const wristPos = anc.point.clone().addScaledVector(fingerDir, -0.052);
      wristPos.y += sway;
      setArm(
        "left",
        wristPos,
        anc.normal.clone().negate(),
        fingerDir,
        new THREE.Vector3(bp.chest.x + 0.34, bp.chest.y + 0.04, bp.chest.z + 0.12)
      );
    } else if (poseId === "fix_choker") {
      // 10. Pinching neck choker ribbon directly at throat front
      const anc = this.collision.getSurfaceAnchor("choker_front", "right");
      // Keep the thumb/index contact on the visible choker at the throat, not up at the chin.
      // The raw neck-front anchor sits above the pendant once the arm's wrist-to-fingertip
      // offset and hand scale are accounted for on this rig.
      anc.point.y -= 0.035;
      const fingerDir = new THREE.Vector3(0.62, 0.70, 0.34).normalize();
      const wristPos = anc.point.clone().addScaledVector(fingerDir, -0.048);
      setArm(
        "right",
        wristPos,
        anc.normal.clone().negate(),
        fingerDir,
        new THREE.Vector3(bp.chest.x - 0.40, bp.chest.y - 0.02, bp.chest.z + 0.24)
      );
    } else if (poseId === "fix_sleeve") {
      // 11. Two-stage coupled cuff hold (`image-39` fix!):
      // Stage A sets left forearm across chest front; Stage B (in `updateNormalizedBeforeVrm`) locks right fingers
      // directly onto the ACTUAL posed 3D world position of the left wrist cuff!
      // v13.2: move the held cuff from the belly/navel up to the left upper-chest/shoulder line;
      // this makes the hand-to-wrist contact read as adjusting a sleeve rather than clasped hands.
      const leftHold = new THREE.Vector3(
        bp.chest.x + 0.23,
        bp.chest.y + 0.10,
        bp.chest.z + 0.18 + this.collision.garmentMargins.arm
      );
      setArm(
        "left",
        leftHold,
        new THREE.Vector3(-0.20, -0.45, -0.87).normalize(),
        new THREE.Vector3(-0.92, 0.14, 0.36).normalize(),
        new THREE.Vector3(bp.chest.x + 0.32, bp.chest.y - 0.14, bp.chest.z + 0.04)
      );
      // Initial right-arm target (refined post-left-solve to sub-millimeter cuff contact!)
      // v13.0: hand rolled onto the TOP of the cuff — back of the hand toward the camera, no "twisted cyst" twist!
      const rFinger = new THREE.Vector3(0.55, 0.30, 0.78).normalize();
      const cuffApprox = leftHold.clone().add(new THREE.Vector3(0.048, 0.012, 0.022 + this.collision.garmentMargins.arm));
      setArm(
        "right",
        cuffApprox.addScaledVector(rFinger, -0.054),
        new THREE.Vector3(-0.52, -0.10, -0.84).normalize(),
        rFinger,
        new THREE.Vector3(bp.chest.x - 0.30, bp.chest.y - 0.12, bp.chest.z - 0.10)
      );
    } else if (poseId === "fix_skirt") {
      // 12. Both palms resting directly on front-side skirt / hip hem
      for (const side of ["left", "right"]) {
        const s = side === "left" ? 1 : -1;
        const anc = this.collision.getSurfaceAnchor("skirt_hem", side);
        // The geometric hem point is below the reachable arm envelope on this rig. Lift
        // the grip along the side seam to the upper hip, then re-project to the body/garment
        // collision shell so the palm stays in contact without stretching the arm.
        const upperHip = anc.point.clone().add(new THREE.Vector3(0, 0.12, 0));
        anc.point.copy(this.collision.resolveSphereVsBody(upperHip, 0.012).point);
        // Fingers hook UP-FORWARD over the side seam; palm remains flush to the hip side.
        anc.point.z += 0.008;
        const fingerDir = new THREE.Vector3(-s * 0.06, 0.74, 0.67).normalize();
        const wristPos = anc.point.clone().addScaledVector(fingerDir, -0.046);
        setArm(
          side,
          wristPos,
          anc.normal.clone().negate(),
          fingerDir,
          new THREE.Vector3(bp.chest.x + s * 0.47, bp.chest.y - 0.01, bp.chest.z - 0.11)
        );
      }
    }
  }

  /**
   * Closed-form Law-of-Cosines Two-Bone Hinge + Pole-Vector + Surface Wrist Alignment Solver!
   */
  _solveLimbAnalyticIK(chainKey, entry) {
    const hum = this.vrm.humanoid;
    const isArm = chainKey.startsWith("ik_arm");
    const isLeft = chainKey.endsWith("_l");
    const weight = entry.weight;

    const clavName = isArm ? (isLeft ? "leftShoulder" : "rightShoulder") : null;
    const upperName = isArm
      ? isLeft ? "leftUpperArm" : "rightUpperArm"
      : isLeft ? "leftUpperLeg" : "rightUpperLeg";
    const lowerName = isArm
      ? isLeft ? "leftLowerArm" : "rightLowerArm"
      : isLeft ? "leftLowerLeg" : "rightLowerLeg";
    const effName = isArm
      ? isLeft ? "leftHand" : "rightHand"
      : isLeft ? "leftFoot" : "rightFoot";

    const clav = clavName ? hum.getNormalizedBoneNode(clavName) : null;
    const upper = hum.getNormalizedBoneNode(upperName);
    const lower = hum.getNormalizedBoneNode(lowerName);
    const eff = hum.getNormalizedBoneNode(effName);
    if (!upper || !lower || !eff) return;

    const savedClavQ = clav ? clav.quaternion.clone() : null;
    const savedUpperQ = upper.quaternion.clone();
    const savedLowerQ = lower.quaternion.clone();
    const savedEffQ = eff.quaternion.clone();

    this.vrm.scene.updateMatrixWorld(true);

    const L1 = isArm
      ? isLeft ? this.segmentLengths.armUpperL : this.segmentLengths.armUpperR
      : isLeft ? this.segmentLengths.legUpperL : this.segmentLengths.legUpperR;
    const L2 = isArm
      ? isLeft ? this.segmentLengths.armLowerL : this.segmentLengths.armLowerR
      : isLeft ? this.segmentLengths.legLowerL : this.segmentLengths.legLowerR;

    // 1. Clavicle coupling BEFORE reading shoulder root A (elevates up to 26° & protracts up to 16° when reaching across!)
    const savedEffWorldQ = new THREE.Quaternion();
    eff.getWorldQuaternion(savedEffWorldQ);

    // Character-relative orientation (`+Z` = character front, `+X` = character left, invariant to 360° spins!)
    const refNormNode = this.vrm.humanoid?.getNormalizedBoneNode(isArm ? "chest" : "hips");
    const qCharFrame = new THREE.Quaternion();
    if (refNormNode) {
      refNormNode.getWorldQuaternion(qCharFrame);
      qCharFrame.multiply(Q_TPOSE_WORLD_INV);
    }

    const shoulderWorld = new THREE.Vector3();
    upper.getWorldPosition(shoulderWorld);

    if (clav && isArm && !entry.skipClavicle) {
      // Compute reach across character-local X so 180°/360° turns never invert clavicle protraction!
      const relTarget = entry.target.clone().sub(shoulderWorld).applyQuaternion(qCharFrame.clone().invert());
      const dy = relTarget.y + 0.04;
      const elev = clamp(dy * 0.48, -0.12, 0.24);
      const acrossX = isLeft ? -relTarget.x : relTarget.x;
      const protract = clamp(acrossX * 0.35, -0.14, 0.20);

      const qClav = new THREE.Quaternion().setFromEuler(
        new THREE.Euler(0, isLeft ? -protract : protract, isLeft ? elev : -elev, "XYZ")
      );
      clav.quaternion.copy(savedClavQ).multiply(qClav);
      clav.updateMatrixWorld(true);
      upper.getWorldPosition(shoulderWorld);
    }

    // 2. Clamp target to anatomical reach & push out of all body/floor colliders!
    let targetWorld = entry.target.clone();
    if (isArm) {
      const chestP = this.collision.bonePos.chest;
      if (chestP) {
        const relChest = targetWorld.clone().sub(chestP).applyQuaternion(qCharFrame.clone().invert());
        if (relChest.z < -0.22 && Math.abs(relChest.x) < 0.16) {
          relChest.z = -0.22;
          targetWorld.copy(chestP).add(relChest.applyQuaternion(qCharFrame));
        }
      }
      if (!entry.skipTargetResolve) {
        const wristPad = entry.fromContactPose ? 0.011 : 0.020;
        const safe = this.collision.resolveSphereVsBody(targetWorld, wristPad);
        targetWorld.copy(safe.point);
      }
    } else {
      const ignoreLeg = new Set([isLeft ? "thighL" : "thighR", isLeft ? "calfL" : "calfR", "pelvis", "waist"]);
      const safe = this.collision.resolveSphereVsBody(targetWorld, 0.022, ignoreLeg);
      targetWorld.copy(safe.point);
      targetWorld.y = Math.max(targetWorld.y, 0.082 + this.collision.garmentMargins.footSole);
    }

    const vecAT = new THREE.Vector3().subVectors(targetWorld, shoulderWorld);
    const rawDist = vecAT.length();
    const minReach = Math.abs(L1 - L2) + 0.032; // >= ~18° min bend clearance
    const maxReach = (L1 + L2) * 0.994;         // >= ~6° soft elbow/knee micro-bend (never locks straight!)
    const D = clamp(rawDist, minReach, maxReach);
    const uAxis = rawDist > 1e-5 ? vecAT.clone().divideScalar(rawDist) : new THREE.Vector3(0, -1, 0);

    // 3. Determine Anatomical Pole Vector P in CHARACTER-FACING SPACE (zero 180° pole snap during spins/turns!)
    let poleWorld = entry.poleWorld ? entry.poleWorld.clone() : null;
    if (!poleWorld) {
      if (isArm) {
        const s = isLeft ? 1 : -1;
        const relTarget = targetWorld.clone().sub(shoulderWorld).applyQuaternion(qCharFrame.clone().invert());
        const crossMid = Math.max(0, isLeft ? -relTarget.x - 0.02 : relTarget.x - 0.02);
        const localPoleOffset = new THREE.Vector3(
          s * (0.28 + crossMid * 0.6),
          -0.26,
          -0.24 + crossMid * 1.35
        ).applyQuaternion(qCharFrame);
        poleWorld = shoulderWorld.clone().add(localPoleOffset);
      } else {
        const s = isLeft ? 1 : -1;
        const localKneePole = new THREE.Vector3(s * 0.13, -0.22, 0.72).applyQuaternion(qCharFrame);
        poleWorld = shoulderWorld.clone().add(localKneePole);
      }
    }

    const toPole = new THREE.Vector3().subVectors(poleWorld, shoulderWorld);
    const polePerp = toPole.clone().addScaledVector(uAxis, -toPole.dot(uAxis));
    if (polePerp.lengthSq() < 1e-6) {
      polePerp.set(0, 0, isArm ? -1 : 1).applyQuaternion(qCharFrame);
      polePerp.addScaledVector(uAxis, -polePerp.dot(uAxis));
    }
    polePerp.normalize();

    // 4. Exact Law-of-Cosines joint midpoint B* (elbow or knee)
    const cosAlpha = clamp((L1 * L1 + D * D - L2 * L2) / (2 * L1 * D), -1, 1);
    const sinAlpha = Math.sqrt(Math.max(0, 1 - cosAlpha * cosAlpha));

    let elbowWorld = shoulderWorld
      .clone()
      .addScaledVector(uAxis, L1 * cosAlpha)
      .addScaledVector(polePerp, L1 * sinAlpha);
    const endWorld = shoulderWorld.clone().addScaledVector(uAxis, D);

    // 5. Ribcage/Torso clearance on the Elbow + Forearm!
    if (isArm) {
      const eRad = entry.fromContactPose ? 0.030 : 0.032;
      const fRad = entry.fromContactPose ? 0.024 : 0.026;
      for (let step = 0; step < 5; step++) {
        const eCheck = this.collision.resolveSphereVsBody(elbowWorld, eRad, new Set(["shoulderL", "shoulderR"]));
        const fPush = this.collision.resolveSegmentVsTorso(elbowWorld, endWorld, fRad);
        if (!eCheck.collided && fPush.lengthSq() < 1e-6) break;
        const desiredElbow = eCheck.collided ? eCheck.point.clone() : elbowWorld.clone().add(fPush);
        const newPerp = desiredElbow.sub(shoulderWorld).addScaledVector(uAxis, -L1 * cosAlpha);
        newPerp.addScaledVector(uAxis, -newPerp.dot(uAxis));
        if (newPerp.lengthSq() > 1e-6) {
          polePerp.copy(newPerp.normalize());
          elbowWorld
            .copy(shoulderWorld)
            .addScaledVector(uAxis, L1 * cosAlpha)
            .addScaledVector(polePerp, L1 * sinAlpha);
        }
      }
    }

    // 6. Construct exact twist-free World Quaternions for `upper` & `lower` from T-pose orthonormal basis!
    const b1Upper = new THREE.Vector3().subVectors(elbowWorld, shoulderWorld).normalize();
    const b1Lower = new THREE.Vector3().subVectors(endWorld, elbowWorld).normalize();

    let b0Upper;
    let b0Lower;
    let h0Hinge;
    if (isArm) {
      b0Upper = this.restBoneDirs[isLeft ? "armUpperL" : "armUpperR"].clone();
      b0Lower = this.restBoneDirs[isLeft ? "armLowerL" : "armLowerR"].clone();
      h0Hinge = new THREE.Vector3(0, isLeft ? -1 : 1, 0);
    } else {
      b0Upper = this.restBoneDirs[isLeft ? "legUpperL" : "legUpperR"].clone();
      b0Lower = this.restBoneDirs[isLeft ? "legLowerL" : "legLowerR"].clone();
      // CRITICAL (`image-33/34` fix!): Forward knee bend (`+Z`) yields `b1Upper × b1Lower = (+1, 0, 0)`!
      // Rest hinge MUST be `(+1, 0, 0)` so femur & tibia have ZERO 180° axial twist inversion!
      h0Hinge = new THREE.Vector3(1, 0, 0);
    }

    // Hinge axis `h1` must satisfy `(h1 x b1Upper)` pointing away from `polePerp` (so bending around +h1 swings b1Upper -> b1Lower!)
    let h1 = new THREE.Vector3().crossVectors(b1Upper, b1Lower);
    if (h1.lengthSq() < 1e-6) {
      h1.crossVectors(uAxis, polePerp).negate();
    }
    h1.normalize();

    const qUpperWorld = basisChangeWorldQuat(b0Upper, h0Hinge, b1Upper, h1);
    let qLowerWorld = basisChangeWorldQuat(b0Lower, h0Hinge, b1Lower, h1);

    // 7. Surface-Aligned Wrist / Ankle Orientation + 55/45 Forearm Pronation Twist Split!
    let qEffWorld = null;
    if (isArm && entry.palmNormal && entry.fingerDir) {
      const pDes = entry.palmNormal.clone().normalize();
      const fRaw = entry.fingerDir.clone().lerp(b1Lower, 0.28).normalize();
      const fDes = fRaw.clone().addScaledVector(pDes, -fRaw.dot(pDes)).normalize();

      const bendAngle = b1Lower.angleTo(fDes);
      if (bendAngle > 1.01) {
        const clampAxis = new THREE.Vector3().crossVectors(b1Lower, fDes).normalize();
        fDes.copy(b1Lower).applyAxisAngle(clampAxis, 1.01);
      }

      const f0 = new THREE.Vector3(isLeft ? 1 : -1, 0, 0);
      const p0 = new THREE.Vector3(0, -1, 0);
      qEffWorld = basisChangeWorldQuat(f0, p0, fDes, pDes);
    } else if (isArm && entry.preserveWristWorld) {
      qEffWorld = savedEffWorldQ.clone();
    } else if (!isArm) {
      // Keep foot sole level with ground during squats & steps!
      qEffWorld = new THREE.Quaternion().copy(qCharFrame).multiply(Q_TPOSE_WORLD);
    }

    if (isArm && qEffWorld) {
      // Extract forearm axial twist between `qLowerWorld` and `qEffWorld` around `b1Lower`,
      // and apply 55% of it onto `qLowerWorld` (anatomical radius-ulna pronation/supination!)
      const relQ = qLowerWorld.clone().invert().multiply(qEffWorld);
      const localForeAxis = new THREE.Vector3(isLeft ? -1 : 1, 0, 0);
      const proj = localForeAxis.clone().multiplyScalar(
        relQ.x * localForeAxis.x + relQ.y * localForeAxis.y + relQ.z * localForeAxis.z
      );
      const twistQ = new THREE.Quaternion(proj.x, proj.y, proj.z, relQ.w).normalize();
      let twistAng = 2 * Math.acos(clamp(Math.abs(twistQ.w), 0, 1));
      if (twistAng > Math.PI) twistAng -= 2 * Math.PI;
      // Cheek contact was visibly narrowing the forearm in the steep review angle. Keep more
      // of the required palm rotation at the wrist for this pose instead of candy-wrapping the
      // slim radius/ulna forearm; the normal 55/45 split remains for other IK contacts.
      const forearmTwistShare = this.activeContactPose === "touch_cheek" ? 0.38 : 0.55;
      const forearmTwistLimit = this.activeContactPose === "touch_cheek" ? 0.88 : 1.15;
      const clampedShare = clamp(twistAng * forearmTwistShare, -forearmTwistLimit, forearmTwistLimit);
      const signTwist = (relQ.x * localForeAxis.x) * (relQ.w >= 0 ? 1 : -1) >= 0 ? 1 : -1;
      const qForeTwist = new THREE.Quaternion().setFromAxisAngle(b1Lower, signTwist * clampedShare);
      qLowerWorld = qForeTwist.multiply(qLowerWorld);
    }

    // Convert World Quaternions -> Local Quaternions cleanly in hierarchy order
    const parentWQ = new THREE.Quaternion();
    upper.parent.getWorldQuaternion(parentWQ);
    upper.quaternion.copy(parentWQ.invert().multiply(qUpperWorld));
    upper.updateMatrixWorld(true);

    lower.parent.getWorldQuaternion(parentWQ);
    lower.quaternion.copy(parentWQ.invert().multiply(qLowerWorld));
    lower.updateMatrixWorld(true);

    if (qEffWorld) {
      eff.parent.getWorldQuaternion(parentWQ);
      eff.quaternion.copy(parentWQ.invert().multiply(qEffWorld));
      eff.updateMatrixWorld(true);
    }

    if (weight < 0.999) {
      if (clav && savedClavQ) clav.quaternion.slerpQuaternions(savedClavQ, clav.quaternion, weight);
      upper.quaternion.slerpQuaternions(savedUpperQ, upper.quaternion, weight);
      lower.quaternion.slerpQuaternions(savedLowerQ, lower.quaternion, weight);
      eff.quaternion.slerpQuaternions(savedEffQ, eff.quaternion, weight);
    }
  }

  /**
   * 30-Phalanx 3D Finger Articulation:
   * OVERWRITES (sets cleanly from identity) when custom gesture / contact pose is active OR when clip has 0 finger tracks,
   * NEVER double-multiplying onto `.vrma` finger tracks!
   */
  _applyFingerArticulation(dt, clipHasFingerTracks = false) {
    const forceOverride = Boolean(this.activeContactPose) || this.userSelectedGesture || !clipHasFingerTracks;
    if (!forceOverride) return;

    const hum = this.vrm.humanoid;
    const k = 1 - Math.exp(-12.0 * dt);
    const microWave = Math.sin(this._time * 2.0) * 0.025;

    for (const side of ["left", "right"]) {
      // In the cuff-adjust gesture, the left hand presents a relaxed wrist while the right
      // hand grips the cuff. Giving both hands the same curled preset made the pose read as
      // clasped hands instead of a one-hand cuff adjustment.
      const gestureId = this.activeContactPose === "fix_sleeve" && side === "left" ? "natural" : this.handGesture;
      const preset = HAND_GESTURES_3D[gestureId] || HAND_GESTURES_3D.natural;
      const sign = side === "left" ? 1 : -1;
      for (let fIdx = 0; fIdx < FINGER_NAMES.length; fIdx++) {
        const fName = FINGER_NAMES[fIdx];
        const curls = preset[fName];
        const segNames = fName === "Thumb" ? THUMB_SEGS : FINGER_SEGS;
        for (let sIdx = 0; sIdx < segNames.length; sIdx++) {
          const boneName = `${side}${fName}${segNames[sIdx]}`;
          const node = hum.getNormalizedBoneNode(boneName);
          if (!node) continue;

          const goalCurl = curls[sIdx] + microWave * (fIdx + 1) * 0.2;
          const prev = this._currentFingerCurl[boneName] ?? goalCurl;
          const next = prev + (goalCurl - prev) * k;
          this._currentFingerCurl[boneName] = next;

          if (fName === "Thumb") {
            node.quaternion.setFromEuler(
              new THREE.Euler(0.12 * next, sign * next * 0.78, sign * next * 0.42, "XYZ")
            );
          } else {
            const spreadRad = sIdx === 0 ? (fIdx - 1.5) * preset.spread * sign : 0;
            node.quaternion.setFromEuler(
              new THREE.Euler(spreadRad, 0, sign * next, "XYZ")
            );
          }
        }
      }
    }
  }

  /**
   * Main per-frame update BEFORE `vrm.update(dt)`.
   */
  updateNormalizedBeforeVrm(dt, isDraggingHandle = false, clipHasFingerTracks = false) {
    this._time += dt;
    this._heartExcitement = Math.max(0, this._heartExcitement - dt * 0.08);
    const hum = this.vrm.humanoid;
    if (!hum) return;

    // 1. Decay manual poses smoothly when `holdPose` is OFF and no preset contact pose is active
    if (!this.holdPose && !isDraggingHandle && !this.activeContactPose) {
      const decay = Math.exp(-5.5 * dt);
      for (const [k, entry] of this.ikTargets.entries()) {
        entry.weight *= decay;
        if (entry.weight < 0.01) this.ikTargets.delete(k);
      }
      for (const [bName, eul] of this.fkOffsets.entries()) {
        eul.x *= decay;
        eul.y *= decay;
        eul.z *= decay;
        if (Math.abs(eul.x) + Math.abs(eul.y) + Math.abs(eul.z) < 0.004) {
          this.fkOffsets.delete(bName);
        }
      }
      this.hipsOffset.multiplyScalar(decay);
    }

    // 2. Organic 3D Breathing + Heartbeat Excitement
    const breathRate = 1.65 + this._heartExcitement * 1.45;
    const breathAmp = (0.020 + this._heartExcitement * 0.022) * this.breathIntensity;
    const breathWave = Math.sin(this._time * breathRate);
    const chestNode = hum.getNormalizedBoneNode("chest");
    const upperChestNode = hum.getNormalizedBoneNode("upperChest");
    if (chestNode) {
      chestNode.quaternion.multiply(
        new THREE.Quaternion().setFromEuler(new THREE.Euler(-breathWave * breathAmp * 0.65, 0, 0))
      );
    }
    if (upperChestNode) {
      upperChestNode.quaternion.multiply(
        new THREE.Quaternion().setFromEuler(new THREE.Euler(-breathWave * breathAmp, 0, 0))
      );
    }

    // 3. Step Physical Touch Recoil & Gentle Caress Head-Lean Springs
    const kSpring = 85.0;
    const cDamp = 9.5;
    this.recoil.headVel.addScaledVector(this.recoil.head, -kSpring * dt);
    this.recoil.headVel.multiplyScalar(Math.exp(-cDamp * dt));
    this.recoil.head.addScaledVector(this.recoil.headVel, dt);

    this.recoil.chestVel.addScaledVector(this.recoil.chest, -kSpring * dt);
    this.recoil.chestVel.multiplyScalar(Math.exp(-cDamp * dt));
    this.recoil.chest.addScaledVector(this.recoil.chestVel, dt);

    if (this._caressDecayTimer > 0) {
      this._caressDecayTimer -= dt;
    } else {
      this.caressLean.multiplyScalar(Math.exp(-4.0 * dt));
    }

    // 4. Contact pose subtle spine & head follow-through
    const cDef = this.activeContactPose ? CONTACT_POSES_3D[this.activeContactPose] : null;
    const spineNode = hum.getNormalizedBoneNode("spine");
    if (cDef?.spineEuler && spineNode) {
      spineNode.quaternion.multiply(
        new THREE.Quaternion().setFromEuler(new THREE.Euler(...cDef.spineEuler))
      );
    }

    const headNode = hum.getNormalizedBoneNode("head");
    if (headNode) {
      const hx = this.recoil.head.x + this.caressLean.y + (cDef?.headEuler?.[0] || 0);
      const hy = this.recoil.head.y + (cDef?.headEuler?.[1] || 0);
      const hz = this.recoil.head.z + this.caressLean.x + (cDef?.headEuler?.[2] || 0);
      headNode.quaternion.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(hx, hy, hz)));
    }
    if (upperChestNode) {
      upperChestNode.quaternion.multiply(
        new THREE.Quaternion().setFromEuler(
          new THREE.Euler(this.recoil.chest.x, this.recoil.chest.y, this.recoil.chest.z)
        )
      );
    }

    // 5. Apply Hips 3D crouch / sway offset + Anatomical Lumbopelvic Squat Rhythm (`image-33/34` fix!)
    const hipsNode = hum.getNormalizedBoneNode("hips");
    const crouchDepth = Math.max(0, -this.hipsOffset.y);
    if (hipsNode && this.hipsOffset.lengthSq() > 1e-6) {
      // Note: VRM0 normalized local axes are rotated 180Y relative to world (`X_w = -X_loc, Z_w = -Z_loc`)!
      // Counter-balancing glutes backward in world `-Z` (`-0.25 * crouchDepth`) = `+0.25 * crouchDepth` in local Z!
      hipsNode.position.x -= this.hipsOffset.x;
      hipsNode.position.y += this.hipsOffset.y;
      hipsNode.position.z -= (this.hipsOffset.z - crouchDepth * 0.25);

      if (crouchDepth > 0.01) {
        const crouchRatio = clamp(crouchDepth / 0.28, 0, 1);
        // Gentle forward pelvic tilt + lumbar/thoracic upright counter-extension prevents waist/stomach accordion collapse!
        hipsNode.quaternion.multiply(
          new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.22 * crouchRatio, 0, 0))
        );
        if (spineNode) {
          spineNode.quaternion.multiply(
            new THREE.Quaternion().setFromEuler(new THREE.Euler(0.16 * crouchRatio, 0, 0))
          );
        }
        if (chestNode) {
          chestNode.quaternion.multiply(
            new THREE.Quaternion().setFromEuler(new THREE.Euler(0.09 * crouchRatio, 0, 0))
          );
        }
      }
    }

    // 6. Apply Joint-Limited FK Offsets
    for (const [boneName, euler] of this.fkOffsets.entries()) {
      const node = hum.getNormalizedBoneNode(boneName);
      if (!node) continue;
      node.quaternion.multiply(new THREE.Quaternion().setFromEuler(euler));
    }

    // Sync normalized -> raw temporarily so `CollisionContactSolver` reads exact current frame torso/head positions!
    this.vrm.humanoid.update();
    this.collision.updateBodyVolumes();

    // 7. Evaluate active Contact Pose anchors on current torso/head volumes
    if (this.activeContactPose) {
      this._evaluateContactPoseTargets();
    }

    // 8. Enforce Hand-vs-Hand non-penetration when both arm IK targets are active (except intentional cuff-hold `fix_sleeve`)!
    const lArm = this.ikTargets.get("ik_arm_l");
    const rArm = this.ikTargets.get("ik_arm_r");
    if (
      lArm &&
      rArm &&
      lArm.weight > 0.1 &&
      rArm.weight > 0.1 &&
      this.activeContactPose !== "fix_sleeve"
    ) {
      if (Math.abs(lArm.target.z - rArm.target.z) < 0.024 && Math.abs(lArm.target.y - rArm.target.y) < 0.065) {
        this.collision.resolveHandsCollision(lArm.target, rArm.target, 0.032);
      }
    }

    // 9. Solve Analytic Two-Bone Pole-Vector IK for all active limbs
    for (const [chainKey, entry] of this.ikTargets.entries()) {
      if (entry.weight > 0.005) {
        this._solveLimbAnalyticIK(chainKey, entry);
      }
    }

    // 9c. 📌 Contact-pose & manual-drag hand non-penetration: even if the resolved arm target lands inside
    //     the bust/ribcage/pelvis, the FINAL solved palm is pushed OUT of the body (re-solving the arm).
    if (this.activeContactPose || this.ikTargets.has("ik_arm_l") || this.ikTargets.has("ik_arm_r")) {
      const palmR = this.activeContactPose ? 0.02 : 0.016;
      const segR = this.activeContactPose ? 0.028 : 0.026;
      for (let iter = 0; iter < 4; iter++) {
        this.vrm.humanoid.update();
        this.vrm.scene.updateMatrixWorld(true);
        let pushed = false;
        for (const chainKey of ["ik_arm_l", "ik_arm_r"]) {
          const entry = this.ikTargets.get(chainKey);
          if (!entry || entry.weight < 0.05) continue;
          const side = chainKey === "ik_arm_l" ? "left" : "right";
          const rawName = side === "left" ? "leftHand" : "rightHand";
          const foreName = side === "left" ? "leftLowerArm" : "rightLowerArm";
          const eff = hum.getRawBoneNode(rawName);
          const fore = hum.getRawBoneNode(foreName);
          if (!eff) continue;
          const p = new THREE.Vector3();
          eff.getWorldPosition(p);
          const safe = this.collision.resolveSphereVsBody(p, palmR);
          if (safe.collided) {
            entry.target.add(safe.point.clone().sub(p));
            this._solveLimbAnalyticIK(chainKey, entry);
            pushed = true;
          }
          if (fore) {
            const ePos = new THREE.Vector3();
            fore.getWorldPosition(ePos);
            eff.getWorldPosition(p);
            const segPush = this.collision.resolveSegmentVsTorso(ePos, p, segR);
            if (segPush.lengthSq() > 1e-6) {
              entry.target.add(segPush);
              this._solveLimbAnalyticIK(chainKey, entry);
              pushed = true;
            }
          }
        }
        if (!pushed) break;
      }
    }

    // 9b. Stage B for `fix_sleeve` (`Манжет`, `image-39` fix!):
    // Lock right thumb/index directly onto the ACTUAL posed 3D world position of the left wrist cuff!
    if (this.activeContactPose === "fix_sleeve" && this.ikTargets.has("ik_arm_r")) {
      this.vrm.humanoid.update();
      this.vrm.scene.updateMatrixWorld(true);
      const lForeRaw = hum.getRawBoneNode("leftLowerArm");
      const lHandRaw = hum.getRawBoneNode("leftHand");
      if (lForeRaw && lHandRaw) {
        const pFore = new THREE.Vector3();
        const pHand = new THREE.Vector3();
        lForeRaw.getWorldPosition(pFore);
        lHandRaw.getWorldPosition(pHand);
        const cuffSurface = pFore.lerp(pHand, 0.78);
        cuffSurface.y += 0.014;
        cuffSurface.z += 0.030 + this.collision.garmentMargins.arm;

        const rEntry = this.ikTargets.get("ik_arm_r");
        rEntry.target.copy(cuffSurface).addScaledVector(rEntry.fingerDir, -0.056);
        this._solveLimbAnalyticIK("ik_arm_r", rEntry);
      }
    }

    // 10. Apply 30-Phalanx 3D Finger Articulation cleanly without double-curling!
    this._applyFingerArticulation(dt, clipHasFingerTracks);
  }

  /**
   * Post-`vrm.update(dt)` soft-body breast springs (coupled to locomotion bounce & turns!) + 3D gizmo update.
   */
  updateAfterVrm(dt, camera, activeGrabSide = null, { equippedItems = null, locomotionMode = "idle" } = {}) {
    const equipped = equippedItems instanceof Set ? equippedItems : new Set(equippedItems || []);
    const hasFirmSupport = equipped.has("top") || equipped.has("dress");
    const supportScale = hasFirmSupport ? 0.42 : equipped.has("bra") ? 0.72 : 1.0;

    // Couple chest vertical acceleration & turn inertia so soft-body bounce stays alive during walk/run/jump/spin!
    const chestRaw = this.vrm.humanoid?.getRawBoneNode("chest");
    if (chestRaw && dt > 1e-4) {
      const curPos = new THREE.Vector3();
      const curQ = new THREE.Quaternion();
      chestRaw.getWorldPosition(curPos);
      chestRaw.getWorldQuaternion(curQ);
      if (this._prevChestPos && this._prevChestQuat) {
        const vy = clamp((curPos.y - this._prevChestPos.y) / dt, -3.5, 3.5);
        const ay = clamp((vy - (this._prevChestVy || 0)) / dt, -28.0, 28.0);
        this._prevChestVy = vy;

        const dq = this._prevChestQuat.clone().invert().multiply(curQ);
        const eul = new THREE.Euler().setFromQuaternion(dq, "YXZ");
        const omegaY = clamp(eul.y / dt, -8.0, 8.0);

        const bounceY = -ay * 0.011 * supportScale * this.jiggleMultiplier;
        const swayX = -omegaY * 0.045 * supportScale * this.jiggleMultiplier;
        if (activeGrabSide !== "left") {
          this.bustPull.velL.y += bounceY * dt * 22.0;
          this.bustPull.velL.x += swayX * dt * 18.0;
        }
        if (activeGrabSide !== "right") {
          this.bustPull.velR.y += bounceY * dt * 22.0;
          this.bustPull.velR.x += swayX * dt * 18.0;
        }
      } else {
        this._prevChestPos = new THREE.Vector3();
        this._prevChestQuat = new THREE.Quaternion();
        this._prevChestVy = 0;
      }
      this._prevChestPos.copy(curPos);
      this._prevChestQuat.copy(curQ);
    }

    // Subtle stride cadence micro-bounce on treadmill `walk` / `run` clips!
    if (locomotionMode === "walk" || locomotionMode === "run") {
      const freq = locomotionMode === "run" ? 19.5 : 11.8;
      const amp = (locomotionMode === "run" ? 0.36 : 0.16) * supportScale * this.jiggleMultiplier;
      const cad = Math.sin(this._time * freq) * amp;
      if (activeGrabSide !== "left") this.bustPull.velL.y += cad * dt;
      if (activeGrabSide !== "right") this.bustPull.velR.y += cad * dt;
    }

    const kBust = 115.0;
    const dBust = Math.max(4.0, 7.6 / Math.max(0.4, this.jiggleMultiplier));
    if (activeGrabSide !== "left") {
      this.bustPull.velL.addScaledVector(this.bustPull.left, -kBust * dt);
      this.bustPull.velL.multiplyScalar(Math.exp(-dBust * dt));
      this.bustPull.left.addScaledVector(this.bustPull.velL, dt);
      this.bustPull.left.clampLength(0, 0.22);
    }
    if (activeGrabSide !== "right") {
      this.bustPull.velR.addScaledVector(this.bustPull.right, -kBust * dt);
      this.bustPull.velR.multiplyScalar(Math.exp(-dBust * dt));
      this.bustPull.right.addScaledVector(this.bustPull.velR, dt);
      this.bustPull.right.clampLength(0, 0.22);
    }

    if (this.rawBustNodes.left && this.bustPull.left.lengthSq() > 1e-6) {
      this.rawBustNodes.left.quaternion.multiply(
        new THREE.Quaternion().setFromEuler(new THREE.Euler(-this.bustPull.left.y, this.bustPull.left.x, 0))
      );
    }
    if (this.rawBustNodes.right && this.bustPull.right.lengthSq() > 1e-6) {
      this.rawBustNodes.right.quaternion.multiply(
        new THREE.Quaternion().setFromEuler(new THREE.Euler(-this.bustPull.right.y, this.bustPull.right.x, 0))
      );
    }

    this._applyProportionsToRawSkeleton();

    if (this.enabled && this.gizmoGroup.visible) {
      this.vrm.scene.updateMatrixWorld(true);
      const wp = new THREE.Vector3();
      for (const entry of this.handleEntries) {
        entry.rawNode.getWorldPosition(wp);
        if (entry.def.kind === "soft_bust") {
          wp.z += 0.075;
        }
        entry.mesh.position.copy(wp);
        if (camera) {
          entry.ring.quaternion.copy(camera.quaternion);
        }
      }
    }
  }
}

export { IkFkSolver as BodyPossessionController };
