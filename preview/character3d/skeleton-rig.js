import * as THREE from "../vendor/three.module.min.js";

/**
 * 62-Bone Articulated 3D Anime Female Skeleton + Soft-Body Spring Physics + X-Ray Skeleton Visualizer.
 *
 * Coordinate Convention (Meters, Floor at y = 0.000, Crown at y = 1.660):
 *   +X = Character's Left  (Viewer's Right when facing front +Z)
 *   -X = Character's Right (Viewer's Left  when facing front +Z)
 *   +Y = Up
 *   +Z = Forward (Front)
 *   -Z = Backward (Back)
 */

export const BONE_DEFS = [
  // 0..6: Core Axial Spine
  { name: "Root", parent: null, pos: [0, 0, 0] },
  { name: "Hips", parent: "Root", pos: [0, 0.875, 0] },
  { name: "Spine", parent: "Hips", pos: [0, 0.145, -0.006] },        // world y = 1.020 (waist)
  { name: "Chest", parent: "Spine", pos: [0, 0.145, 0.004] },        // world y = 1.165 (underbust)
  { name: "UpperChest", parent: "Chest", pos: [0, 0.130, 0.002] },   // world y = 1.295 (upper chest)
  { name: "Neck", parent: "UpperChest", pos: [0, 0.080, -0.006] },   // world y = 1.375 (neck base)
  { name: "Head", parent: "Neck", pos: [0, 0.072, 0.008] },          // world y = 1.447 (skull pivot)

  // 7..8: Soft-Body Bust Bones (children of Chest, centered behind each teardrop breast)
  { name: "BustL", parent: "Chest", pos: [0.068, 0.056, 0.068] },    // world [ +0.068, 1.221, +0.068 ]
  { name: "BustR", parent: "Chest", pos: [-0.068, 0.056, 0.068] },   // world [ -0.068, 1.221, +0.068 ]

  // 9..14: Hair Spring-Physics Bones (children of Head)
  { name: "HairAhoge", parent: "Head", pos: [0.008, 0.212, 0.015] }, // world y = 1.659
  { name: "HairSideL", parent: "Head", pos: [0.088, 0.060, 0.032] },
  { name: "HairSideR", parent: "Head", pos: [-0.088, 0.060, 0.032] },
  { name: "HairBack1", parent: "Head", pos: [0, 0.045, -0.088] },    // world y = 1.492
  { name: "HairBack2", parent: "HairBack1", pos: [0, -0.210, -0.018] },
  { name: "HairBack3", parent: "HairBack2", pos: [0, -0.230, -0.010] },

  // 15..22: 8-Way 360° Skirt Physics Ring (children of Hips, waist y = 0.965 -> local +0.090)
  { name: "SkirtF", parent: "Hips", pos: [0.000, 0.085, 0.082] },
  { name: "SkirtFL", parent: "Hips", pos: [0.088, 0.085, 0.064] },
  { name: "SkirtL", parent: "Hips", pos: [0.128, 0.085, 0.000] },
  { name: "SkirtBL", parent: "Hips", pos: [0.092, 0.085, -0.076] },
  { name: "SkirtB", parent: "Hips", pos: [0.000, 0.085, -0.102] },
  { name: "SkirtBR", parent: "Hips", pos: [-0.092, 0.085, -0.076] },
  { name: "SkirtR", parent: "Hips", pos: [-0.128, 0.085, 0.000] },
  { name: "SkirtFR", parent: "Hips", pos: [-0.088, 0.085, 0.064] },

  // 23..36: Left Arm + Wrist + 5x2 Articulated Finger Chains (+X direction in bind pose)
  { name: "ClavicleL", parent: "UpperChest", pos: [0.042, 0.055, 0.004] }, // world [ +0.042, 1.350, +0.004 ]
  { name: "UpperArmL", parent: "ClavicleL", pos: [0.106, -0.016, -0.006] }, // world [ +0.148, 1.334, -0.002 ]
  { name: "ForearmL", parent: "UpperArmL", pos: [0.242, 0, -0.004] },       // world [ +0.390, 1.334, -0.006 ]
  { name: "HandL", parent: "ForearmL", pos: [0.218, 0, 0.004] },            // world [ +0.608, 1.334, -0.002 ] (WRIST!)
  { name: "ThumbL1", parent: "HandL", pos: [0.026, -0.006, 0.024] },
  { name: "ThumbL2", parent: "ThumbL1", pos: [0.028, -0.003, 0.018] },
  { name: "IndexL1", parent: "HandL", pos: [0.072, 0.001, 0.021] },
  { name: "IndexL2", parent: "IndexL1", pos: [0.036, 0, 0.001] },
  { name: "MiddleL1", parent: "HandL", pos: [0.075, 0.002, 0.007] },
  { name: "MiddleL2", parent: "MiddleL1", pos: [0.040, 0, 0] },
  { name: "RingL1", parent: "HandL", pos: [0.071, 0.001, -0.007] },
  { name: "RingL2", parent: "RingL1", pos: [0.036, 0, -0.001] },
  { name: "PinkyL1", parent: "HandL", pos: [0.064, -0.001, -0.020] },
  { name: "PinkyL2", parent: "PinkyL1", pos: [0.029, 0, -0.002] },

  // 37..50: Right Arm + Wrist + 5x2 Articulated Finger Chains (-X direction in bind pose)
  { name: "ClavicleR", parent: "UpperChest", pos: [-0.042, 0.055, 0.004] },
  { name: "UpperArmR", parent: "ClavicleR", pos: [-0.106, -0.016, -0.006] },
  { name: "ForearmR", parent: "UpperArmR", pos: [-0.242, 0, -0.004] },
  { name: "HandR", parent: "ForearmR", pos: [-0.218, 0, 0.004] },            // WRIST!
  { name: "ThumbR1", parent: "HandR", pos: [-0.026, -0.006, 0.024] },
  { name: "ThumbR2", parent: "ThumbR1", pos: [-0.028, -0.003, 0.018] },
  { name: "IndexR1", parent: "HandR", pos: [-0.072, 0.001, 0.021] },
  { name: "IndexR2", parent: "IndexR1", pos: [-0.036, 0, 0.001] },
  { name: "MiddleR1", parent: "HandR", pos: [-0.075, 0.002, 0.007] },
  { name: "MiddleR2", parent: "MiddleR1", pos: [-0.040, 0, 0] },
  { name: "RingR1", parent: "HandR", pos: [-0.071, 0.001, -0.007] },
  { name: "RingR2", parent: "RingR1", pos: [-0.036, 0, -0.001] },
  { name: "PinkyR1", parent: "HandR", pos: [-0.064, -0.001, -0.020] },
  { name: "PinkyR2", parent: "PinkyR1", pos: [-0.029, 0, -0.002] },

  // 51..58: Left & Right Legs, Knees, Ankles, and Articulated Toes
  { name: "UpperLegL", parent: "Hips", pos: [0.088, -0.015, 0.000] },       // world [ +0.088, 0.860, 0 ]
  { name: "LowerLegL", parent: "UpperLegL", pos: [-0.010, -0.395, -0.004] }, // world [ +0.078, 0.465, -0.004 ]
  { name: "FootL", parent: "LowerLegL", pos: [0.000, -0.375, -0.010] },     // world [ +0.078, 0.090, -0.014 ]
  { name: "ToesL", parent: "FootL", pos: [0.002, -0.072, 0.105] },          // world [ +0.080, 0.018, +0.091 ]

  { name: "UpperLegR", parent: "Hips", pos: [-0.088, -0.015, 0.000] },
  { name: "LowerLegR", parent: "UpperLegR", pos: [0.010, -0.395, -0.004] },
  { name: "FootR", parent: "LowerLegR", pos: [0.000, -0.375, -0.010] },
  { name: "ToesR", parent: "FootR", pos: [-0.002, -0.072, 0.105] },
];

/**
 * Create the 59-bone humanoid + soft-body skeleton and lookup maps.
 */
export function createCharacterSkeleton() {
  const bones = [];
  const boneMap = {};
  const boneIndex = {};
  const restPos = {};

  BONE_DEFS.forEach((def, idx) => {
    const bone = new THREE.Bone();
    bone.name = def.name;
    bone.position.set(def.pos[0], def.pos[1], def.pos[2]);
    bones.push(bone);
    boneMap[def.name] = bone;
    boneIndex[def.name] = idx;
    restPos[def.name] = new THREE.Vector3(def.pos[0], def.pos[1], def.pos[2]);
    if (def.parent && boneMap[def.parent]) {
      boneMap[def.parent].add(bone);
    }
  });

  // Compute bind-pose world positions cleanly
  bones[0].updateWorldMatrix(true, true);
  const worldRestPos = {};
  for (const bone of bones) {
    const wp = new THREE.Vector3();
    bone.getWorldPosition(wp);
    worldRestPos[bone.name] = wp;
  }

  const skeleton = new THREE.Skeleton(bones);
  skeleton.calculateInverses();
  return {
    skeleton,
    rootBone: bones[0],
    bones,
    boneMap,
    boneIndex,
    restPos,
    worldRestPos,
  };
}

/**
 * Coupled 3D Soft-Body Spring-Damper Physics for Bust, Hair, and 360° Skirt Ring.
 * Responds to real 3D world-space velocity, vertical acceleration (walk/jump),
 * torso rotation centrifugal sway (spin_dance / turn), and direct touch jiggle impulses.
 */
export class SoftBodyRigPhysics {
  constructor(rig) {
    this.rig = rig;
    this.initialized = false;

    this.prevChestPos = new THREE.Vector3();
    this.prevHeadPos = new THREE.Vector3();
    this.prevHipsPos = new THREE.Vector3();
    this.prevHipsYaw = 0;

    this.chestVel = new THREE.Vector3();
    this.headVel = new THREE.Vector3();
    this.hipsVel = new THREE.Vector3();

    // Bust 3D displacement + rotation springs (independent L/R phase for organic realism)
    this.bustL = { pos: new THREE.Vector3(), vel: new THREE.Vector3() };
    this.bustR = { pos: new THREE.Vector3(), vel: new THREE.Vector3() };

    // Hair springs (pitch x, roll z)
    this.hairBack = [
      { rx: 0, rz: 0, vx: 0, vz: 0 },
      { rx: 0, rz: 0, vx: 0, vz: 0 },
      { rx: 0, rz: 0, vx: 0, vz: 0 },
    ];
    this.hairSideL = { rx: 0, rz: 0, vx: 0, vz: 0 };
    this.hairSideR = { rx: 0, rz: 0, vx: 0, vz: 0 };
    this.ahoge = { rx: 0, rz: 0, vx: 0, vz: 0 };

    // 8-way Skirt flare springs
    this.skirtNames = [
      "SkirtF", "SkirtFL", "SkirtL", "SkirtBL",
      "SkirtB", "SkirtBR", "SkirtR", "SkirtFR",
    ];
    this.skirtSprings = this.skirtNames.map(() => ({ flare: 0, sway: 0, vFlare: 0, vSway: 0 }));
  }

  impulseBust(vx = 0, vy = 0.16, vz = 0.10) {
    this.bustL.vel.x += vx + 0.03;
    this.bustL.vel.y += vy;
    this.bustL.vel.z += vz;
    this.bustR.vel.x += vx - 0.03;
    this.bustR.vel.y += vy * 0.92;
    this.bustR.vel.z += vz * 0.95;
  }

  impulseHair(vz = 0.8) {
    this.ahoge.vz += vz * 1.4;
    this.hairSideL.vz += vz * 0.6;
    this.hairSideR.vz -= vz * 0.6;
  }

  step(dtRaw, extraState = {}) {
    const dt = Math.min(Math.max(dtRaw, 0.001), 0.05);
    const { boneMap, restPos } = this.rig;
    this.rig.rootBone.updateWorldMatrix(true, true);

    const chestPos = new THREE.Vector3();
    const headPos = new THREE.Vector3();
    const hipsPos = new THREE.Vector3();
    boneMap.Chest.getWorldPosition(chestPos);
    boneMap.Head.getWorldPosition(headPos);
    boneMap.Hips.getWorldPosition(hipsPos);

    // Estimate Hips world yaw for centrifugal skirt & hair flare
    const hipsQuat = new THREE.Quaternion();
    boneMap.Hips.getWorldQuaternion(hipsQuat);
    const hipsEuler = new THREE.Euler().setFromQuaternion(hipsQuat, "YXZ");
    const hipsYaw = hipsEuler.y;

    if (!this.initialized) {
      this.prevChestPos.copy(chestPos);
      this.prevHeadPos.copy(headPos);
      this.prevHipsPos.copy(hipsPos);
      this.prevHipsYaw = hipsYaw;
      this.initialized = true;
      return;
    }

    const newChestVel = chestPos.clone().sub(this.prevChestPos).divideScalar(dt);
    const newHeadVel = headPos.clone().sub(this.prevHeadPos).divideScalar(dt);
    const newHipsVel = hipsPos.clone().sub(this.prevHipsPos).divideScalar(dt);

    const chestAccel = newChestVel.clone().sub(this.chestVel).divideScalar(dt);
    const headAccel = newHeadVel.clone().sub(this.headVel).divideScalar(dt);
    const hipsAccel = newHipsVel.clone().sub(this.hipsVel).divideScalar(dt);

    // Shortest signed angular velocity of hips
    let dYaw = hipsYaw - this.prevHipsYaw;
    while (dYaw > Math.PI) dYaw -= Math.PI * 2;
    while (dYaw < -Math.PI) dYaw += Math.PI * 2;
    const yawSpeed = THREE.MathUtils.clamp(dYaw / dt, -14, 14);

    this.prevChestPos.copy(chestPos);
    this.prevHeadPos.copy(headPos);
    this.prevHipsPos.copy(hipsPos);
    this.prevHipsYaw = hipsYaw;
    this.chestVel.copy(newChestVel);
    this.headVel.copy(newHeadVel);
    this.hipsVel.copy(newHipsVel);

    // 1. Coupled Soft-Body Bust Physics (natural gravity sag + vertical bounce + lateral sway)
    const bustK = 185;     // spring stiffness
    const bustDamp = 10.5; // supple anime soft-body damping
    const clampAcc = (v, m) => THREE.MathUtils.clamp(v, -m, m);
    const ax = clampAcc(-chestAccel.x * 0.0022 - yawSpeed * 0.0045, 0.08);
    const ay = clampAcc(-chestAccel.y * 0.0028 + Math.abs(yawSpeed) * 0.0012, 0.11);
    const az = clampAcc(-chestAccel.z * 0.0018 + Math.abs(yawSpeed) * 0.0020, 0.07);

    const stepBust = (state, kScale, phaseSign) => {
      const fx = ax + phaseSign * Math.abs(ay) * 0.16 - bustK * kScale * state.pos.x - bustDamp * state.vel.x;
      const fy = ay - bustK * kScale * state.pos.y - bustDamp * state.vel.y;
      const fz = az - bustK * (kScale * 1.15) * state.pos.z - bustDamp * state.vel.z;
      state.vel.x += fx * dt;
      state.vel.y += fy * dt;
      state.vel.z += fz * dt;
      state.pos.x = THREE.MathUtils.clamp(state.pos.x + state.vel.x * dt, -0.016, 0.016);
      state.pos.y = THREE.MathUtils.clamp(state.pos.y + state.vel.y * dt, -0.022, 0.022);
      state.pos.z = THREE.MathUtils.clamp(state.pos.z + state.vel.z * dt, -0.014, 0.016);
    };

    // Incorporate runtime-core physics params if present
    const extSwayX = (extraState.physicsBustX || 0) * 0.006;
    const extBounceY = (extraState.physicsBustY || 0) * 0.008;

    stepBust(this.bustL, 1.0, 1);
    stepBust(this.bustR, 0.94, -1);

    boneMap.BustL.position.set(
      restPos.BustL.x + this.bustL.pos.x + extSwayX,
      restPos.BustL.y + this.bustL.pos.y + extBounceY,
      restPos.BustL.z + this.bustL.pos.z
    );
    boneMap.BustL.rotation.set(
      -this.bustL.pos.y * 6.5 - extBounceY * 5.0,
      this.bustL.pos.x * 5.2,
      -this.bustL.pos.x * 3.5
    );

    boneMap.BustR.position.set(
      restPos.BustR.x + this.bustR.pos.x + extSwayX,
      restPos.BustR.y + this.bustR.pos.y + extBounceY,
      restPos.BustR.z + this.bustR.pos.z
    );
    boneMap.BustR.rotation.set(
      -this.bustR.pos.y * 6.5 - extBounceY * 5.0,
      this.bustR.pos.x * 5.2,
      -this.bustR.pos.x * 3.5
    );

    // 2. Hair Chain Physics (centrifugal flare + trailing lag + head motion)
    const centrifugalHair = Math.min(0.52, Math.abs(yawSpeed) * 0.075);
    const hairDriveX = THREE.MathUtils.clamp(headAccel.z * 0.012 + centrifugalHair, -0.25, 0.65);
    const hairDriveZ = THREE.MathUtils.clamp(-headAccel.x * 0.014 - yawSpeed * 0.055, -0.48, 0.48);

    const hairBones = [boneMap.HairBack1, boneMap.HairBack2, boneMap.HairBack3];
    for (let i = 0; i < 3; i++) {
      const s = this.hairBack[i];
      const targetX = hairDriveX * (0.45 + i * 0.28) + 0.05; // slight natural outward float so hair never clips back
      const targetZ = hairDriveZ * (0.42 + i * 0.30);
      const k = 48 - i * 8;
      const d = 6.8 - i * 0.7;
      s.vx += ((targetX - s.rx) * k - s.vx * d) * dt;
      s.vz += ((targetZ - s.rz) * k - s.vz * d) * dt;
      s.rx = THREE.MathUtils.clamp(s.rx + s.vx * dt, -0.12, 0.72);
      s.rz = THREE.MathUtils.clamp(s.rz + s.vz * dt, -0.52, 0.52);
      hairBones[i].rotation.set(s.rx, 0, s.rz);
    }

    const stepSimpleHair = (s, targetX, targetZ, k = 64, d = 7.2) => {
      s.vx += ((targetX - s.rx) * k - s.vx * d) * dt;
      s.vz += ((targetZ - s.rz) * k - s.vz * d) * dt;
      s.rx = THREE.MathUtils.clamp(s.rx + s.vx * dt, -0.35, 0.45);
      s.rz = THREE.MathUtils.clamp(s.rz + s.vz * dt, -0.45, 0.45);
    };
    stepSimpleHair(this.hairSideL, -headAccel.z * 0.008, Math.max(-0.08, hairDriveZ * 0.55 + centrifugalHair * 0.5));
    stepSimpleHair(this.hairSideR, -headAccel.z * 0.008, Math.min(0.08, hairDriveZ * 0.55 - centrifugalHair * 0.5));
    boneMap.HairSideL.rotation.set(this.hairSideL.rx, 0, this.hairSideL.rz);
    boneMap.HairSideR.rotation.set(this.hairSideR.rx, 0, this.hairSideR.rz);

    stepSimpleHair(this.ahoge, -headAccel.y * 0.015, hairDriveZ * 0.85, 88, 6.2);
    boneMap.HairAhoge.rotation.set(this.ahoge.rx, 0, this.ahoge.rz);

    // 3. 360° Skirt Ring Physics + Leg-Lift Collision Anti-Clip!
    const legLPitch = boneMap.UpperLegL.rotation.x; // negative x = thigh lifted forward!
    const legRPitch = boneMap.UpperLegR.rotation.x;
    const legLAbduct = boneMap.UpperLegL.rotation.z; // positive z = left leg abducted outward
    const legRAbduct = boneMap.UpperLegR.rotation.z; // negative z = right leg abducted outward
    const centrifugalSkirt = Math.min(0.62, Math.abs(yawSpeed) * 0.088 + Math.max(0, -hipsAccel.y * 0.015));

    // Azimuth angles of the 8 skirt bones around Hips (0 = +Z front, PI/2 = +X left, PI = -Z back, -PI/2 = -X right)
    const skirtAngles = [
      0,
      Math.PI * 0.25,
      Math.PI * 0.5,
      Math.PI * 0.75,
      Math.PI,
      -Math.PI * 0.75,
      -Math.PI * 0.5,
      -Math.PI * 0.25,
    ];

    for (let i = 0; i < 8; i++) {
      const ang = skirtAngles[i];
      const nx = Math.sin(ang);
      const nz = Math.cos(ang);

      // Push skirt outward whenever adjacent thigh lifts forward/backward or abducts outward
      let legPush = 0;
      if (nz > 0.2) {
        const liftL = Math.max(0, -legLPitch) * (nx >= -0.1 ? 0.88 : 0.25);
        const liftR = Math.max(0, -legRPitch) * (nx <= 0.1 ? 0.88 : 0.25);
        legPush = Math.max(legPush, liftL, liftR);
      }
      if (nz < -0.2) {
        const backL = Math.max(0, legLPitch) * (nx >= -0.1 ? 0.85 : 0.25);
        const backR = Math.max(0, legRPitch) * (nx <= 0.1 ? 0.85 : 0.25);
        legPush = Math.max(legPush, backL, backR);
      }
      if (nx > 0.4) legPush = Math.max(legPush, Math.max(0, legLAbduct) * 0.92);
      if (nx < -0.4) legPush = Math.max(legPush, Math.max(0, -legRAbduct) * 0.92);

      const targetFlare = Math.min(0.85, centrifugalSkirt + legPush * 1.08 + 0.03);
      const targetSway = THREE.MathUtils.clamp(-yawSpeed * 0.038, -0.26, 0.26);

      const sp = this.skirtSprings[i];
      sp.vFlare += ((targetFlare - sp.flare) * 72 - sp.vFlare * 8.5) * dt;
      sp.vSway += ((targetSway - sp.sway) * 58 - sp.vSway * 7.5) * dt;
      sp.flare = THREE.MathUtils.clamp(sp.flare + sp.vFlare * dt, 0, 0.92);
      sp.sway = THREE.MathUtils.clamp(sp.sway + sp.vSway * dt, -0.32, 0.32);

      // Outward radial flare around tangent axis:
      // Outward normal is (nx, 0, nz), so rotating bottom of skirt (+y -> -y) outward means:
      // delta_z > 0 at front (nz=1): rotation around X by -flare!
      // delta_x > 0 at left (nx=1): rotation around Z by +flare!
      const bone = boneMap[this.skirtNames[i]];
      bone.rotation.set(-nz * sp.flare, sp.sway, nx * sp.flare);
    }
  }
}

/**
 * Rich X-Ray 3D Skeleton Copy Visualizer (`🦴 Скелетная копия`).
 * Renders glowing joint spheres + tapered bone links for every skeletal, hand/finger, and physics bone
 * on top of / inside the translucent character mesh in real time.
 */
export function createSkeletonVisualizer(rig) {
  const group = new THREE.Group();
  group.name = "SkeletonVisualizer";
  group.renderOrder = 950;

  const jointGeom = new THREE.SphereGeometry(1, 12, 10);
  const linkGeom = new THREE.OctahedronGeometry(1, 0);
  // Shift octahedron so z/y spans 0..1 along +Y
  linkGeom.translate(0, 1, 0);
  linkGeom.scale(0.11, 0.5, 0.11);

  const matCore = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    depthTest: false,
    transparent: true,
    opacity: 0.92,
  });
  const matHand = new THREE.MeshBasicMaterial({
    color: 0xfacc15,
    depthTest: false,
    transparent: true,
    opacity: 0.95,
  });
  const matPhysics = new THREE.MeshBasicMaterial({
    color: 0xf43f5e,
    depthTest: false,
    transparent: true,
    opacity: 0.88,
  });

  const jointNodes = [];
  const linkNodes = [];

  for (const def of BONE_DEFS) {
    if (def.name === "Root") continue;
    const bone = rig.boneMap[def.name];
    const isFingerOrWrist =
      def.name.startsWith("Hand") ||
      def.name.startsWith("Thumb") ||
      def.name.startsWith("Index") ||
      def.name.startsWith("Middle") ||
      def.name.startsWith("Ring") ||
      def.name.startsWith("Pinky");
    const isPhysics =
      def.name.startsWith("Bust") ||
      def.name.startsWith("Hair") ||
      def.name.startsWith("Skirt");

    const mat = isPhysics ? matPhysics : isFingerOrWrist ? matHand : matCore;
    const radius = def.name.startsWith("Hand")
      ? 0.015
      : isFingerOrWrist
        ? 0.0065
        : isPhysics
          ? 0.012
          : 0.016;

    const sphere = new THREE.Mesh(jointGeom, mat);
    sphere.scale.setScalar(radius);
    sphere.renderOrder = 955;
    group.add(sphere);
    jointNodes.push({ bone, mesh: sphere });

    if (def.parent && def.parent !== "Root") {
      const parentBone = rig.boneMap[def.parent];
      const link = new THREE.Mesh(linkGeom, mat);
      link.renderOrder = 952;
      group.add(link);
      linkNodes.push({ parentBone, childBone: bone, mesh: link });
    }
  }

  const tmpA = new THREE.Vector3();
  const tmpB = new THREE.Vector3();
  const tmpDir = new THREE.Vector3();
  const upVec = new THREE.Vector3(0, 1, 0);
  const tmpQuat = new THREE.Quaternion();

  group.userData.update = () => {
    if (!group.visible) return;
    rig.rootBone.updateWorldMatrix(true, true);
    for (const j of jointNodes) {
      j.bone.getWorldPosition(tmpA);
      j.mesh.position.copy(tmpA);
    }
    for (const l of linkNodes) {
      l.parentBone.getWorldPosition(tmpA);
      l.childBone.getWorldPosition(tmpB);
      tmpDir.subVectors(tmpB, tmpA);
      const len = tmpDir.length();
      if (len < 1e-4) {
        l.mesh.visible = false;
        continue;
      }
      l.mesh.visible = true;
      l.mesh.position.copy(tmpA);
      tmpDir.divideScalar(len);
      tmpQuat.setFromUnitVectors(upVec, tmpDir);
      l.mesh.quaternion.copy(tmpQuat);
      l.mesh.scale.set(len, len, len);
    }
  };

  return group;
}
