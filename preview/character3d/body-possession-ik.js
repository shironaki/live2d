/**
 * BodyPossessionController — Full 3D Body Possession, Limb IK/FK Puppeteering,
 * 30-Phalanx Finger Articulation, Body Proportion Sculpting & Physical Touch Recoil
 * for Canonical 3D VRM Character Аи (`Ai`).
 */

import * as THREE from "../vendor/three.module.min.js";

const FINGER_NAMES = ["Thumb", "Index", "Middle", "Ring", "Little"];
const FINGER_SEGS = ["Proximal", "Intermediate", "Distal"];

/** 30-bone 3D finger curl presets (values in radians; +curl curls into palm). */
export const HAND_GESTURES_3D = {
  natural: {
    Thumb: [0.18, 0.22, 0.15],
    Index: [0.22, 0.28, 0.18],
    Middle: [0.28, 0.34, 0.22],
    Ring: [0.34, 0.40, 0.26],
    Little: [0.40, 0.44, 0.30],
    spread: 0.04,
  },
  open: {
    Thumb: [-0.12, -0.05, 0.0],
    Index: [-0.04, 0.0, 0.0],
    Middle: [-0.04, 0.0, 0.0],
    Ring: [-0.03, 0.0, 0.0],
    Little: [-0.05, 0.0, 0.0],
    spread: 0.16,
  },
  peace: {
    Thumb: [0.55, 0.65, 0.45],
    Index: [-0.06, -0.02, 0.0],
    Middle: [-0.06, -0.02, 0.0],
    Ring: [1.18, 1.25, 0.85],
    Little: [1.22, 1.28, 0.88],
    spread: 0.22,
  },
  fist: {
    Thumb: [0.62, 0.78, 0.55],
    Index: [1.25, 1.35, 0.95],
    Middle: [1.30, 1.38, 0.98],
    Ring: [1.32, 1.40, 1.00],
    Little: [1.35, 1.42, 1.02],
    spread: 0.0,
  },
  heart_wave: {
    Thumb: [0.28, 0.35, 0.25],
    Index: [0.32, 0.48, 0.36],
    Middle: [0.45, 0.58, 0.42],
    Ring: [0.58, 0.68, 0.48],
    Little: [0.22, 0.28, 0.18],
    spread: 0.08,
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

const IK_CHAINS = {
  ik_arm_l: {
    clavicle: "leftShoulder",
    upper: "leftUpperArm",
    lower: "leftLowerArm",
    effector: "leftHand",
    poleOffset: new THREE.Vector3(0.28, -0.22, -0.45),
    preBendAxis: new THREE.Vector3(0, 1, 0),
    preBendAngle: -0.18,
  },
  ik_arm_r: {
    clavicle: "rightShoulder",
    upper: "rightUpperArm",
    lower: "rightLowerArm",
    effector: "rightHand",
    poleOffset: new THREE.Vector3(-0.28, -0.22, -0.45),
    preBendAxis: new THREE.Vector3(0, 1, 0),
    preBendAngle: 0.18,
  },
  ik_leg_l: {
    clavicle: null,
    upper: "leftUpperLeg",
    lower: "leftLowerLeg",
    effector: "leftFoot",
    poleOffset: new THREE.Vector3(0.06, 0.05, 0.55),
    preBendAxis: new THREE.Vector3(1, 0, 0),
    preBendAngle: -0.55,
  },
  ik_leg_r: {
    clavicle: null,
    upper: "rightUpperLeg",
    lower: "rightLowerLeg",
    effector: "rightFoot",
    poleOffset: new THREE.Vector3(-0.06, 0.05, 0.55),
    preBendAxis: new THREE.Vector3(1, 0, 0),
    preBendAngle: -0.55,
  },
};

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

export class BodyPossessionController {
  constructor(vrm, scene) {
    this.vrm = vrm;
    this.scene = scene;
    this.enabled = false;
    this.holdPose = true;

    // Active IK world targets (`ik_arm_l` -> `{ target: Vector3, weight: number }`)
    this.ikTargets = new Map();
    // Active FK additive local Euler offsets (`boneName` -> `Euler`)
    this.fkOffsets = new Map();
    // Hips additive translation offset (crouch / lift / sway in meters)
    this.hipsOffset = new THREE.Vector3();

    // Soft-body independent dual-breast spring state (`J_Sec_L_Bust1`, `J_Sec_R_Bust1`)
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
    this.caressLean = new THREE.Vector2(0, 0); // x = roll toward hand, y = pitch into hand
    this._caressDecayTimer = 0;

    // Organic liveliness parameters
    this.breathIntensity = 1.0;
    this.jiggleMultiplier = 1.0;
    this.windStrength = 0.18;
    this._time = 0;
    this._heartExcitement = 0; // rises on touch/run/jump -> deeper faster breathing!

    // 30-bone 3D hand gesture state
    this.handGesture = "natural";
    this._currentFingerCurl = {};

    // Body proportion sculpt scales
    this.proportions = {
      bustScale: 1.0,
      hipScale: 1.0,
      waistScale: 1.0,
      legScale: 1.0,
    };

    // 3D Gizmo group in scene
    this.gizmoGroup = new THREE.Group();
    this.gizmoGroup.name = "BodyPossessionGizmos3D";
    this.gizmoGroup.visible = false;
    this.handleEntries = [];
    this._buildGizmos();
    if (this.scene) {
      this.scene.add(this.gizmoGroup);
    }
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

      // Crisp outer halo ring so joint handles look like studio 3D DCC controls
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
      this.ikTargets.size > 0 ||
      this.fkOffsets.size > 0 ||
      this.hipsOffset.lengthSq() > 1e-5
    );
  }

  resetAllPoses() {
    this.ikTargets.clear();
    this.fkOffsets.clear();
    this.hipsOffset.set(0, 0, 0);
    this.bustPull.left.set(0, 0, 0);
    this.bustPull.right.set(0, 0, 0);
  }

  setHandGesture(gestureId) {
    if (gestureId in HAND_GESTURES_3D) {
      this.handGesture = gestureId;
    }
    return this.handGesture;
  }

  setBodyProportions(next = {}) {
    if (next.bustScale !== undefined) this.proportions.bustScale = clamp(Number(next.bustScale), 0.72, 1.55);
    if (next.hipScale !== undefined) this.proportions.hipScale = clamp(Number(next.hipScale), 0.85, 1.28);
    if (next.waistScale !== undefined) this.proportions.waistScale = clamp(Number(next.waistScale), 0.82, 1.22);
    if (next.legScale !== undefined) this.proportions.legScale = clamp(Number(next.legScale), 0.90, 1.14);
    this._applyProportionsToRawSkeleton();
    return { ...this.proportions };
  }

  _applyProportionsToRawSkeleton() {
    const { bustScale, hipScale, waistScale, legScale } = this.proportions;
    if (this.rawBustNodes.left) {
      this.rawBustNodes.left.scale.setScalar(bustScale);
    }
    if (this.rawBustNodes.right) {
      this.rawBustNodes.right.scale.setScalar(bustScale);
    }
    const hipsRaw = this.vrm.humanoid?.getRawBoneNode("hips");
    const spineRaw = this.vrm.humanoid?.getRawBoneNode("spine");
    const chestRaw = this.vrm.humanoid?.getRawBoneNode("chest");
    const safeHip = Math.max(0.8, hipScale);
    const safeWaist = Math.max(0.8, waistScale);

    if (hipsRaw) {
      hipsRaw.scale.set(safeHip, legScale, safeHip);
    }
    if (spineRaw) {
      // Relative to hipsRaw so torso height stays 1.0 and waist tapers to `waistScale`
      spineRaw.scale.set(safeWaist / safeHip, 1.0 / Math.max(0.85, legScale), safeWaist / safeHip);
    }
    if (chestRaw) {
      const invW = 1.0 / safeWaist;
      chestRaw.scale.set(invW, 1.0, invW);
    }
    // Restore 1.0 XZ scale on UpperLeg so bent knees never shear and Foot 3D IK stays millimeter-exact!
    for (const legBone of ["leftUpperLeg", "rightUpperLeg"]) {
      const legRaw = this.vrm.humanoid?.getRawBoneNode(legBone);
      if (legRaw) {
        legRaw.scale.set(1.0 / safeHip, 1.0, 1.0 / safeHip);
      }
    }
  }

  /** Set or update a 3D world-space IK target for an arm or leg (`ik_arm_l`, `ik_arm_r`, `ik_leg_l`, `ik_leg_r`). */
  setIkTarget(chainKey, worldPos, weight = 1.0) {
    if (!(chainKey in IK_CHAINS)) return;
    this.ikTargets.set(chainKey, {
      target: worldPos.clone(),
      weight: clamp(weight, 0, 1),
    });
  }

  /** Add incremental FK rotation (in radians) onto a spine/head/elbow/knee bone. */
  addFkDelta(boneName, dxRad, dyRad, dzRad = 0) {
    const cur = this.fkOffsets.get(boneName) || new THREE.Euler(0, 0, 0, "XYZ");
    const lim = boneName === "head" || boneName === "neck" ? 0.78 : 0.68;
    cur.x = clamp(cur.x + dxRad, -lim, lim);
    cur.y = clamp(cur.y + dyRad, -lim, lim);
    cur.z = clamp(cur.z + dzRad, -lim, lim);
    this.fkOffsets.set(boneName, cur);
  }

  /** Add 3D hips offset + subtle pelvic tilt when dragging the Hips handle. */
  addHipsDelta(worldDelta) {
    this.hipsOffset.x = clamp(this.hipsOffset.x + worldDelta.x, -0.32, 0.32);
    this.hipsOffset.y = clamp(this.hipsOffset.y + worldDelta.y, -0.38, 0.22);
    this.hipsOffset.z = clamp(this.hipsOffset.z + worldDelta.z, -0.32, 0.32);
    // Natural contrapposto hip roll when swaying hips left/right
    const cur = this.fkOffsets.get("hips") || new THREE.Euler(0, 0, 0, "XYZ");
    cur.z = clamp(-this.hipsOffset.x * 0.85, -0.42, 0.42);
    this.fkOffsets.set("hips", cur);
  }

  /** Pull a 3D soft-body breast handle (`left` or `right`) with elastic limit. */
  setSoftBustPull(side, worldDelta) {
    const vec = side === "left" ? this.bustPull.left : this.bustPull.right;
    vec.set(
      clamp(worldDelta.x * 2.4, -0.42, 0.42),
      clamp(worldDelta.y * 2.4, -0.42, 0.42),
      clamp(worldDelta.z * 2.4, -0.35, 0.35)
    );
    this._heartExcitement = Math.min(1.0, this._heartExcitement + 0.12);
  }

  releaseSoftBustPull(side) {
    if (side === "left" || !side) {
      // Convert displacement into elastic release velocity for natural soft-body jiggle!
      this.bustPull.velL.addScaledVector(this.bustPull.left, -14.0);
    }
    if (side === "right" || !side) {
      this.bustPull.velR.addScaledVector(this.bustPull.right, -14.0);
    }
  }

  /** Inject physical 3D recoil when poked/touched at a specific body region. */
  applyPhysicalTouchImpulse(zone, hitDirWorld, strength = 1.0) {
    const s = strength * this.jiggleMultiplier;
    this._heartExcitement = Math.min(1.0, this._heartExcitement + 0.28);
    if (zone === "head_pat" || zone === "face_cheek") {
      this.recoil.headVel.x += -hitDirWorld.z * 2.2 * s;
      this.recoil.headVel.z += hitDirWorld.x * 2.4 * s;
    } else if (zone === "chest_bust" || zone === "shoulders_chest") {
      this.recoil.chestVel.x += -hitDirWorld.z * 1.8 * s;
      this.recoil.chestVel.y += hitDirWorld.x * 1.5 * s;
      this.bustPull.velL.set((Math.random() - 0.5) * 4.5 * s, 5.2 * s, 2.5 * s);
      this.bustPull.velR.set((Math.random() - 0.5) * 4.5 * s, 5.0 * s, 2.5 * s);
    } else {
      this.recoil.chestVel.z += hitDirWorld.x * 1.4 * s;
    }
  }

  /** Gentle head-rub / cheek-caress leans her 3D head warmly into the cursor hand! */
  applyCaressStroke(nx, ny) {
    this.caressLean.x = clamp(nx * 0.22, -0.24, 0.24);
    this.caressLean.y = clamp(-ny * 0.16, -0.18, 0.18);
    this._caressDecayTimer = 0.65;
    this._heartExcitement = Math.min(1.0, this._heartExcitement + 0.04);
  }

  /**
   * Solve world-space Pole-Guided CCD 3D IK on a VRM normalized limb chain.
   * Called AFTER `mixer.update(dt)` and BEFORE `vrm.update(dt)`.
   */
  _solveChainIK(chainDef, targetWorld, weight) {
    const hum = this.vrm.humanoid;
    const upper = hum.getNormalizedBoneNode(chainDef.upper);
    const lower = hum.getNormalizedBoneNode(chainDef.lower);
    const effector = hum.getNormalizedBoneNode(chainDef.effector);
    if (!upper || !lower || !effector) return;

    const savedQuats = [upper.quaternion.clone(), lower.quaternion.clone()];
    let clav = null;
    let savedClavQ = null;
    if (chainDef.clavicle) {
      clav = hum.getNormalizedBoneNode(chainDef.clavicle);
      if (clav) savedClavQ = clav.quaternion.clone();
    }

    this.vrm.scene.updateMatrixWorld(true);

    const upperPos = new THREE.Vector3();
    upper.getWorldPosition(upperPos);

    // 1. Automatic Clavicle Coupling (Roxy UE5 standard: elevate clavicle 28% when reaching high!)
    if (clav && targetWorld.y > upperPos.y - 0.05) {
      const lift = clamp((targetWorld.y - (upperPos.y - 0.05)) * 0.55, 0, 0.34);
      const isLeft = chainDef.clavicle.startsWith("left");
      const clavQ = new THREE.Quaternion().setFromAxisAngle(
        new THREE.Vector3(0, 0, 1),
        isLeft ? lift : -lift
      );
      clav.quaternion.multiply(clavQ);
      clav.updateMatrixWorld(true);
    }

    // 2. Slight anatomical pre-bend on straight T-pose elbow/knee so hinge never locks or bends backward
    const preQ = new THREE.Quaternion().setFromAxisAngle(chainDef.preBendAxis, chainDef.preBendAngle);
    lower.quaternion.multiply(preQ);
    upper.updateMatrixWorld(true);

    // 3. Fast 8-iteration World-Space Cyclic Coordinate Descent (CCD)
    const joints = [lower, upper];
    const effWorld = new THREE.Vector3();
    const jWorld = new THREE.Vector3();
    const vCur = new THREE.Vector3();
    const vDes = new THREE.Vector3();
    const parentWorldQ = new THREE.Quaternion();
    const parentWorldQInv = new THREE.Quaternion();
    const deltaWorldQ = new THREE.Quaternion();
    const newWorldQ = new THREE.Quaternion();
    const curWorldQ = new THREE.Quaternion();

    for (let iter = 0; iter < 16; iter++) {
      for (const joint of joints) {
        effector.getWorldPosition(effWorld);
        if (effWorld.distanceToSquared(targetWorld) < 1e-5) break;

        joint.getWorldPosition(jWorld);
        vCur.subVectors(effWorld, jWorld).normalize();
        vDes.subVectors(targetWorld, jWorld).normalize();
        if (vCur.lengthSq() < 0.5 || vDes.lengthSq() < 0.5) continue;

        deltaWorldQ.setFromUnitVectors(vCur, vDes);
        joint.getWorldQuaternion(curWorldQ);
        newWorldQ.multiplyQuaternions(deltaWorldQ, curWorldQ);

        if (joint.parent) {
          joint.parent.getWorldQuaternion(parentWorldQ);
          parentWorldQInv.copy(parentWorldQ).invert();
          joint.quaternion.multiplyQuaternions(parentWorldQInv, newWorldQ);
        } else {
          joint.quaternion.copy(newWorldQ);
        }
        joint.updateMatrixWorld(true);
      }
    }

    // Blend by IK weight
    if (weight < 0.999) {
      upper.quaternion.slerpQuaternions(savedQuats[0], upper.quaternion, weight);
      lower.quaternion.slerpQuaternions(savedQuats[1], lower.quaternion, weight);
      if (clav && savedClavQ) {
        clav.quaternion.slerpQuaternions(savedClavQ, clav.quaternion, weight);
      }
    }
  }

  /** Step 30-phalanx 3D finger articulation on both hands. */
  _applyFingerArticulation(dt) {
    const preset = HAND_GESTURES_3D[this.handGesture] || HAND_GESTURES_3D.natural;
    const hum = this.vrm.humanoid;
    const k = 1 - Math.exp(-10.0 * dt);
    const microWave = Math.sin(this._time * 2.1) * 0.035;

    for (const side of ["left", "right"]) {
      const sign = side === "left" ? 1 : -1;
      for (let fIdx = 0; fIdx < FINGER_NAMES.length; fIdx++) {
        const fName = FINGER_NAMES[fIdx];
        const curls = preset[fName];
        for (let sIdx = 0; sIdx < FINGER_SEGS.length; sIdx++) {
          const boneName = `${side}${fName}${FINGER_SEGS[sIdx]}`;
          const node = hum.getNormalizedBoneNode(boneName);
          if (!node) continue;

          const goalCurl = curls[sIdx] + microWave * (fIdx + 1) * 0.25;
          const prev = this._currentFingerCurl[boneName] ?? goalCurl;
          const next = prev + (goalCurl - prev) * k;
          this._currentFingerCurl[boneName] = next;

          if (fName === "Thumb") {
            const q = new THREE.Quaternion().setFromEuler(
              new THREE.Euler(0, -sign * next * 0.65, sign * next * 0.55, "XYZ")
            );
            node.quaternion.multiply(q);
          } else {
            const spreadRad = sIdx === 0 ? (fIdx - 1.5) * preset.spread * sign : 0;
            const q = new THREE.Quaternion().setFromEuler(
              new THREE.Euler(spreadRad, 0, sign * next, "XYZ")
            );
            node.quaternion.multiply(q);
          }
        }
      }
    }
  }

  /**
   * Main per-frame update.
   * Call `updateNormalizedBeforeVrm(dt, isDraggingHandle)` RIGHT AFTER `mixer.update(dt)` and BEFORE `vrm.update(dt)`.
   */
  updateNormalizedBeforeVrm(dt, isDraggingHandle = false) {
    this._time += dt;
    this._heartExcitement = Math.max(0, this._heartExcitement - dt * 0.08);
    const hum = this.vrm.humanoid;
    if (!hum) return;

    // 1. Decay poses smoothly when `holdPose` is OFF and user isn't actively dragging
    if (!this.holdPose && !isDraggingHandle) {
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

    // 2. Organic 3D Breathing + Heartbeat Excitement on Chest, UpperChest & Clavicles
    const breathRate = 1.65 + this._heartExcitement * 1.45;
    const breathAmp = (0.022 + this._heartExcitement * 0.024) * this.breathIntensity;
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

    const headNode = hum.getNormalizedBoneNode("head");
    if (headNode) {
      headNode.quaternion.multiply(
        new THREE.Quaternion().setFromEuler(
          new THREE.Euler(
            this.recoil.head.x + this.caressLean.y,
            this.recoil.head.y,
            this.recoil.head.z + this.caressLean.x
          )
        )
      );
    }
    if (upperChestNode) {
      upperChestNode.quaternion.multiply(
        new THREE.Quaternion().setFromEuler(
          new THREE.Euler(this.recoil.chest.x, this.recoil.chest.y, this.recoil.chest.z)
        )
      );
    }

    // 4. Apply Hips 3D crouch / sway offset
    const hipsNode = hum.getNormalizedBoneNode("hips");
    if (hipsNode && this.hipsOffset.lengthSq() > 1e-6) {
      // Account for VRM0 180-deg root Y rotation (`world +X` = `local -X`, `world +Z` = `local -Z`)
      hipsNode.position.x -= this.hipsOffset.x;
      hipsNode.position.y += this.hipsOffset.y;
      hipsNode.position.z -= this.hipsOffset.z;
    }

    // 5. Apply FK Joint Offsets (`head`, `upperChest`, `spine`, `hips`, `elbows`, `knees`, `shoulders`)
    for (const [boneName, euler] of this.fkOffsets.entries()) {
      const node = hum.getNormalizedBoneNode(boneName);
      if (!node) continue;
      const q = new THREE.Quaternion().setFromEuler(euler);
      node.quaternion.multiply(q);
    }

    // 6. Solve 3D Limb IK Targets (`leftHand`, `rightHand`, `leftFoot`, `rightFoot`)
    for (const [chainKey, entry] of this.ikTargets.entries()) {
      const chainDef = IK_CHAINS[chainKey];
      if (chainDef && entry.weight > 0.005) {
        this._solveChainIK(chainDef, entry.target, entry.weight);
      }
    }

    // 7. Apply 30-Phalanx 3D Finger Gestures
    this._applyFingerArticulation(dt);
  }

  /**
   * Called RIGHT AFTER `vrm.update(dt)` to apply:
   *   - Live 3D Soft-Body Dual-Breast spring displacement (`J_Sec_L/R_Bust1`)
   *   - Live 3D Wind turbulence & jiggle settings on `vrm.springBoneManager`
   *   - Update 3D Gizmo sphere positions & billboard rings toward camera
   */
  updateAfterVrm(dt, camera, activeGrabSide = null) {
    // 1. Soft-body breast spring simulation
    const kBust = 115.0;
    const dBust = Math.max(3.8, 7.8 / Math.max(0.4, this.jiggleMultiplier));
    if (activeGrabSide !== "left") {
      this.bustPull.velL.addScaledVector(this.bustPull.left, -kBust * dt);
      this.bustPull.velL.multiplyScalar(Math.exp(-dBust * dt));
      this.bustPull.left.addScaledVector(this.bustPull.velL, dt);
    }
    if (activeGrabSide !== "right") {
      this.bustPull.velR.addScaledVector(this.bustPull.right, -kBust * dt);
      this.bustPull.velR.multiplyScalar(Math.exp(-dBust * dt));
      this.bustPull.right.addScaledVector(this.bustPull.velR, dt);
    }

    if (this.rawBustNodes.left && this.bustPull.left.lengthSq() > 1e-6) {
      this.rawBustNodes.left.quaternion.multiply(
        new THREE.Quaternion().setFromEuler(
          new THREE.Euler(-this.bustPull.left.y, this.bustPull.left.x, 0)
        )
      );
    }
    if (this.rawBustNodes.right && this.bustPull.right.lengthSq() > 1e-6) {
      this.rawBustNodes.right.quaternion.multiply(
        new THREE.Quaternion().setFromEuler(
          new THREE.Euler(-this.bustPull.right.y, this.bustPull.right.x, 0)
        )
      );
    }

    // 2. Live 3D Turbulent Wind + Jiggle Multiplier across all 79 VRMSpringBone joints!
    const sbm = this.vrm.springBoneManager;
    if (sbm?.joints) {
      const gustX =
        (Math.sin(this._time * 1.7) * 0.65 + Math.sin(this._time * 4.1) * 0.35) *
        this.windStrength;
      const gustZ =
        (Math.cos(this._time * 1.3) * 0.45 + 0.25) * this.windStrength;

      for (const joint of sbm.joints) {
        const bName = joint.bone?.name || "";
        if (bName.includes("Bust")) {
          joint.settings.stiffness = clamp(0.62 / Math.max(0.35, this.jiggleMultiplier), 0.22, 1.4);
          joint.settings.dragForce = clamp(0.14 / Math.max(0.5, this.jiggleMultiplier), 0.04, 0.45);
          joint.settings.gravityPower = 0.04 * this.jiggleMultiplier;
          joint.settings.gravityDir.set(0, -1, 0);
        } else {
          // Hair & Pleated Skirt respond to 3D turbulent wind!
          const windMag = Math.hypot(gustX, 0.07, gustZ);
          joint.settings.gravityPower = clamp(windMag * 0.28, 0.05, 0.42);
          joint.settings.gravityDir.set(gustX, -0.32, gustZ).normalize();
          joint.settings.dragForce = clamp(0.24 / Math.max(0.55, this.jiggleMultiplier), 0.08, 0.55);
        }
      }
    }

    this._applyProportionsToRawSkeleton();

    // 3. Update 3D Gizmo Handles in world space when Possession Mode is visible
    if (this.enabled && this.gizmoGroup.visible) {
      this.vrm.scene.updateMatrixWorld(true);
      const wp = new THREE.Vector3();
      for (const entry of this.handleEntries) {
        entry.rawNode.getWorldPosition(wp);
        // Offset bust gizmos slightly forward to surface of chest mesh (`+0.07m` in +Z)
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
