/**
 * AnimationController — 20-Clip `.vrma` Motion Manager + Real-Time Post-Mixer
 * Anatomical Non-Penetration Filter for Аи (`Ai`).
 *
 * Ensures animations and IK/Collision work together seamlessly:
 *   - Resets normalized pose cleanly before `mixer.update(dt)` so previous-frame IK
 *     never corrupts or accumulates onto subsequent animation frames.
 *   - Tracks whether the active `.vrma` clip contains finger tracks (`hasFingerTracks`)
 *     so finger articulation never double-curls animated hands while fixing T-pose hands
 *     on `run`, `greeting`, `spin_dance`, `sit`, and `talking`.
 *   - Automatically detects and resolves animated hand-through-torso (`sad`, `sleepy`,
 *     `farewell`, `thinking`), hand-through-head (`shy`), hand-through-hand (`clapping`,
 *     `surprised`), thigh/knee overlap (`catwalk_turn`, `walk`), and floor toe-sink (`walk`).
 */

import * as THREE from "../vendor/three.module.min.js";
import { createVRMAnimationClip } from "../vendor/three-vrm-animation.module.min.js";
import { basisChangeWorldQuat } from "./ik-fk-solver.js";

/** Bring near, chest-height mocap wrists into a soft palm-contact window for clap clips only. */
export function convergeClapWristTargets(left, right, chest, charQuat) {
  const inv = charQuat.clone().invert();
  const lRel = left.clone().sub(chest).applyQuaternion(inv);
  const rRel = right.clone().sub(chest).applyQuaternion(inv);
  const mid = lRel.clone().add(rRel).multiplyScalar(0.5);
  if (
    left.distanceTo(right) > 0.38 ||
    Math.abs(lRel.y - rRel.y) > 0.18 ||
    Math.abs(lRel.z - rRel.z) > 0.14 ||
    Math.abs(mid.x) > 0.16 ||
    mid.z < 0.02 || mid.z > 0.32 ||
    mid.y < -0.20 || mid.y > 0.20
  ) return false;

  // Keep the wrists on either side of the character's midline, close enough that
  // inward-facing palm surfaces meet without letting the wrist joints cross.
  const z = Math.max(0.16, mid.z);
  left.copy(chest).add(new THREE.Vector3(mid.x - 0.025, mid.y, z).applyQuaternion(charQuat));
  right.copy(chest).add(new THREE.Vector3(mid.x + 0.025, mid.y, z).applyQuaternion(charQuat));
  return true;
}

export class AnimationController {
  constructor(vrm, loader, clipUrlMap) {
    this.vrm = vrm;
    this.loader = loader;
    this.clipUrls = clipUrlMap;

    this.mixer = new THREE.AnimationMixer(vrm.scene);
    this.clips = new Map();
    this.clipMeta = new Map();
    this._clipPromises = new Map();
    this.currentAction = null;
    this.currentClipId = null;
    this.locomotionMode = "idle";
    this.onClipFinished = null;
    this._armPushOffset = {
      left: new THREE.Vector3(),
      right: new THREE.Vector3(),
    };
    this._kneeSpreadRad = 0;
    this._spinKneeCenterRad = 0;

    this.mixer.addEventListener("finished", (ev) => {
      if (ev.action === this.currentAction) {
        if (this.onClipFinished) {
          this.onClipFinished(this.currentClipId);
        } else {
          this.playLoopingLocomotion(this.locomotionMode);
        }
      }
    });
  }

  registerLoadedClip(clipId, vrmAnim) {
    const clip = createVRMAnimationClip(vrmAnim, this.vrm);
    clip.name = clipId;
    const fingerTrackCount = clip.tracks.filter((t) =>
      /Thumb|Index|Middle|Ring|Little/i.test(t.name)
    ).length;
    this.clips.set(clipId, clip);
    this.clipMeta.set(clipId, {
      hasFingerTracks: fingerTrackCount >= 10,
      duration: clip.duration,
    });
    return clip;
  }

  async ensureClipLoaded(clipId) {
    if (!this.vrm) return null;
    if (this.clips.has(clipId)) return this.clips.get(clipId);
    if (this._clipPromises.has(clipId)) return this._clipPromises.get(clipId);

    const url = this.clipUrls[clipId];
    if (!url) return null;

    const promise = this.loader
      .loadAsync(url)
      .then((agltf) => {
        const vrmAnim = agltf.userData?.vrmAnimations?.[0];
        if (!vrmAnim || !this.vrm) return null;
        return this.registerLoadedClip(clipId, vrmAnim);
      })
      .catch((err) => {
        console.warn(`[AnimationController] Failed to load VRMA '${clipId}':`, err);
        return null;
      })
      .finally(() => {
        this._clipPromises.delete(clipId);
      });

    this._clipPromises.set(clipId, promise);
    return promise;
  }

  currentClipHasFingerTracks() {
    if (!this.currentClipId) return false;
    return Boolean(this.clipMeta.get(this.currentClipId)?.hasFingerTracks);
  }

  async crossFadeToClip(clipId, { loop = true, fadeSec = 0.32, timeScale = 1.0 } = {}) {
    const clip = await this.ensureClipLoaded(clipId);
    if (!clip || !this.mixer) return false;

    const nextAction = this.mixer.clipAction(clip);
    nextAction.reset();
    nextAction.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, loop ? Infinity : 1);
    nextAction.clampWhenFinished = !loop;
    nextAction.timeScale = timeScale;
    nextAction.enabled = true;
    nextAction.setEffectiveWeight(1.0);

    if (this.currentAction && this.currentAction !== nextAction) {
      this.currentAction.crossFadeTo(nextAction, fadeSec, false);
    }
    nextAction.play();
    this.currentAction = nextAction;
    this.currentClipId = clipId;
    return true;
  }

  playLoopingLocomotion(mode) {
    this.locomotionMode = mode || "idle";
    if (mode === "walk") {
      return this.crossFadeToClip("walk", { loop: true, fadeSec: 0.28, timeScale: 0.92 });
    }
    if (mode === "run") {
      return this.crossFadeToClip("run", { loop: true, fadeSec: 0.25, timeScale: 0.95 });
    }
    if (mode === "sit") {
      return this.crossFadeToClip("sit", { loop: true, fadeSec: 0.38, timeScale: 1.0 });
    }
    if (mode === "catwalk") {
      return this.crossFadeToClip("catwalk_turn", { loop: true, fadeSec: 0.32, timeScale: 0.95 });
    }
    if (mode === "spin" || mode === "dance" || mode === "spin_dance") {
      return this.crossFadeToClip("spin_dance", { loop: true, fadeSec: 0.30, timeScale: 0.92 });
    }
    return this.crossFadeToClip("idle", { loop: true, fadeSec: 0.38, timeScale: 1.0 });
  }

  /**
   * Step mixer cleanly (resetting normalized pose first so previous-frame IK never leaks into mixer!).
   */
  updateMixer(dt) {
    if (!this.vrm?.humanoid || !this.mixer) return;
    this.vrm.humanoid.resetNormalizedPose();
    this.mixer.update(dt);
  }

  /**
   * Post-Mixer Animated Self-Collision Sanitizer:
   * Fixes any `.vrma` frames where mocap hands clip into torso/head, cross through each other,
   * knees collide, or toes dip below the floor — ONLY intervening on limbs NOT already under user IK!
   */
  sanitizeAnimatedPose(ikSolver, collision, dt = 1 / 60) {
    const hum = this.vrm?.humanoid;
    if (!hum || !collision || !ikSolver) return;
    const safeDt = Math.min(Math.max(dt, 1 / 240), 0.06);

    hum.update();
    collision.updateBodyVolumes();
    const bp = collision.bonePos;
    if (!bp.hips || !bp.chest || !bp.head) return;

    // 0. Natural eye-level head pitch & graceful relaxed arm adduction during `idle`
    // (`idle_loop.vrma` was captured looking +18.4° up with arms flared ~48° from horizontal)
    if (this.currentClipId === "idle") {
      if (!ikSolver.fkOffsets.has("head")) {
        const headN = hum.getNormalizedBoneNode("head");
        if (headN) {
          const eH = new THREE.Euler().setFromQuaternion(headN.quaternion, "XYZ");
          if (eH.x > 0.05) {
            eH.x *= 0.25;
            headN.quaternion.setFromEuler(eH);
          }
        }
      }
      for (const [side, ikKey, uName, sign] of [
        ["left", "ik_arm_l", "leftUpperArm", 1],
        ["right", "ik_arm_r", "rightUpperArm", -1],
      ]) {
        if (!ikSolver.ikTargets.has(ikKey) && !ikSolver.fkOffsets.has(uName)) {
          const uNode = hum.getNormalizedBoneNode(uName);
          if (uNode) {
            const eU = new THREE.Euler().setFromQuaternion(uNode.quaternion, "XYZ");
            const curAdduct = eU.z * sign;
            if (curAdduct < 1.10) {
              eU.z = sign * THREE.MathUtils.lerp(curAdduct, 1.14, 0.72);
              uNode.quaternion.setFromEuler(eU);
            }
          }
        }
      }
      hum.update();
      collision.updateBodyVolumes();
    }

    // 1. Floor sole clearance guard (fixes `walk.vrma` foot dip!)
    const minSoleY = 0.036 + collision.garmentMargins.footSole;
    if (bp.leftToes && bp.rightToes) {
      const lowestToe = Math.min(bp.leftToes.y, bp.rightToes.y, bp.leftFoot.y - 0.04, bp.rightFoot.y - 0.04);
      if (lowestToe < minSoleY) {
        const hipsNorm = hum.getNormalizedBoneNode("hips");
        if (hipsNorm) {
          hipsNorm.position.y += minSoleY - lowestToe;
          hum.update();
          collision.updateBodyVolumes();
        }
      }
    }

    // 2. Smooth Knee / Thigh self-intersection guard (`catwalk_turn`, `walk`, `v_sign`, `angry`)
    if (
      !ikSolver.ikTargets.has("ik_leg_l") &&
      !ikSolver.ikTargets.has("ik_leg_r") &&
      bp.leftLowerLeg &&
      bp.rightLowerLeg
    ) {
      const kneeDist = bp.leftLowerLeg.distanceTo(bp.rightLowerLeg);
      const minKneeDist = 0.158 * collision.proportions.hipScale;
      const goalSpread = kneeDist < minKneeDist ? Math.min(0.16, (minKneeDist - kneeDist) * 1.1) : 0;
      const kKnee = 1 - Math.exp(-18.0 * safeDt);
      this._kneeSpreadRad += (goalSpread - this._kneeSpreadRad) * kKnee;
      if (this._kneeSpreadRad > 0.001) {
        const lLeg = hum.getNormalizedBoneNode("leftUpperLeg");
        const rLeg = hum.getNormalizedBoneNode("rightUpperLeg");
        if (lLeg && rLeg) {
          lLeg.quaternion.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, -this._kneeSpreadRad)));
          rLeg.quaternion.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, this._kneeSpreadRad)));
          hum.update();
          collision.updateBodyVolumes();
        }
      }
    }

    // 2b. Pirouette leg-span limiter. The source spin clip briefly throws the knees ~0.35m
    // apart, which reads like a dislocated hip in the marked frame. Gently center only the
    // unassisted spin stance above a natural maximum; do not clamp the hip turn or knee bend.
    if (!ikSolver.ikTargets.has("ik_leg_l") && !ikSolver.ikTargets.has("ik_leg_r") && bp.leftLowerLeg && bp.rightLowerLeg) {
      const isSpinPose = this.currentClipId === "spin_dance";
      const maxSpinKneeSpan = 0.30 * (collision.proportions.hipScale || 1.0);
      const excess = isSpinPose ? Math.max(0, bp.leftLowerLeg.distanceTo(bp.rightLowerLeg) - maxSpinKneeSpan) : 0;
      const goalCenter = Math.min(0.16, excess * 1.35);
      const kCenter = 1 - Math.exp(-14.0 * safeDt);
      this._spinKneeCenterRad += (goalCenter - this._spinKneeCenterRad) * kCenter;
      if (this._spinKneeCenterRad > 0.001) {
        const lLeg = hum.getNormalizedBoneNode("leftUpperLeg");
        const rLeg = hum.getNormalizedBoneNode("rightUpperLeg");
        if (lLeg && rLeg) {
          // Opposite sign to the minimum-separation guard: rotate both femurs toward the center.
          lLeg.quaternion.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, this._spinKneeCenterRad)));
          rLeg.quaternion.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, -this._spinKneeCenterRad)));
          hum.update();
          collision.updateBodyVolumes();
        }
      }
    }

    // 3. Smooth Mocap-Preserving Hand-vs-Body, Forearm-vs-Body & Hand-vs-Hand non-penetration!
    const lManual = ikSolver.ikTargets.has("ik_arm_l");
    const rManual = ikSolver.ikTargets.has("ik_arm_r");
    // Do not return when both arms are under manual IK: that skipped the remaining
    // post-mixer work (offset decay/finger relaxation). Per-arm mocap nudges and the
    // automatic hand-pair push are already gated below to preserve user IK targets;
    // IkFkSolver performs body/forearm resolution for those IK chains afterward.

    const lWrist = bp.leftHand ? bp.leftHand.clone() : null;
    const rWrist = bp.rightHand ? bp.rightHand.clone() : null;
    const lMid = bp.leftMiddleProximal ? bp.leftMiddleProximal.clone() : null;
    const rMid = bp.rightMiddleProximal ? bp.rightMiddleProximal.clone() : null;
    const lTip = bp.leftMiddleDistal ? bp.leftMiddleDistal.clone() : null;
    const rTip = bp.rightMiddleDistal ? bp.rightMiddleDistal.clone() : null;
    const lElbow = bp.leftLowerArm ? bp.leftLowerArm.clone() : null;
    const rElbow = bp.rightLowerArm ? bp.rightLowerArm.clone() : null;
    if (!lWrist || !rWrist || !lMid || !rMid) return;

    const newLeft = lWrist.clone();
    const newRight = rWrist.clone();

    if (!lManual) {
      const cW = collision.resolveSphereVsBody(newLeft, 0.022);
      if (cW.collided) newLeft.copy(cW.point);
      const midOffset = new THREE.Vector3().subVectors(lMid, lWrist);
      const cM = collision.resolveSphereVsBody(newLeft.clone().add(midOffset), 0.018);
      if (cM.collided) newLeft.copy(cM.point).sub(midOffset);
      if (lTip) {
        const tipOffset = new THREE.Vector3().subVectors(lTip, lWrist);
        const cT = collision.resolveSphereVsBody(newLeft.clone().add(tipOffset), 0.014);
        if (cT.collided) newLeft.copy(cT.point).sub(tipOffset);
      }
      if (lElbow) {
        const fPush = collision.resolveSegmentVsTorso(lElbow, newLeft, 0.024);
        if (fPush.lengthSq() > 1e-6) newLeft.add(fPush);
      }
    }

    if (!rManual) {
      const cR = collision.resolveSphereVsBody(newRight, 0.022);
      if (cR.collided) newRight.copy(cR.point);
      const midOffset = new THREE.Vector3().subVectors(rMid, rWrist);
      const cM = collision.resolveSphereVsBody(newRight.clone().add(midOffset), 0.018);
      if (cM.collided) newRight.copy(cM.point).sub(midOffset);
      if (rTip) {
        const tipOffset = new THREE.Vector3().subVectors(rTip, rWrist);
        const cT = collision.resolveSphereVsBody(newRight.clone().add(tipOffset), 0.014);
        if (cT.collided) newRight.copy(cT.point).sub(tipOffset);
      }
      if (rElbow) {
        const fPush = collision.resolveSegmentVsTorso(rElbow, newRight, 0.024);
        if (fPush.lengthSq() > 1e-6) newRight.add(fPush);
      }
    }

    // Hand-vs-Hand & Knuckle-vs-Knuckle collision (`clapping`, `surprised`, etc.) in character-local X/Z!
    const chestNorm = hum.getNormalizedBoneNode("chest");
    const qChar = new THREE.Quaternion();
    if (chestNorm) {
      chestNorm.getWorldQuaternion(qChar);
      qChar.multiply(new THREE.Quaternion(0, -1, 0, 0));
    }
    const qCharInv = qChar.clone().invert();
    const isClapping = this.currentClipId === "clapping";
    const isClapLike = isClapping || this.currentClipId === "surprised";

    if (!lManual && !rManual && bp.chest && isClapping) {
      convergeClapWristTargets(newLeft, newRight, bp.chest, qChar);
    }

    if (!lManual && !rManual && bp.chest && !isClapping) {
      const lCenter = newLeft.clone().add(new THREE.Vector3().subVectors(lMid, lWrist).multiplyScalar(0.7));
      const rCenter = newRight.clone().add(new THREE.Vector3().subVectors(rMid, rWrist).multiplyScalar(0.7));
      const lRel = lCenter.clone().sub(bp.chest).applyQuaternion(qCharInv);
      const rRel = rCenter.clone().sub(bp.chest).applyQuaternion(qCharInv);
      const minSep = 0.044;
      if (
        Math.abs(lRel.y - rRel.y) < 0.09 &&
        Math.abs(lRel.z - rRel.z) < 0.07 &&
        (lCenter.distanceTo(rCenter) < minSep || lRel.x < rRel.x)
      ) {
        const midX = (lRel.x + rRel.x) * 0.5;
        const pushLX = Math.max(lRel.x, midX + minSep * 0.5) - lRel.x;
        const pushRX = Math.min(rRel.x, midX - minSep * 0.5) - rRel.x;
        const pushLZ = Math.max(0, 0.16 - lRel.z);
        const pushRZ = Math.max(0, 0.16 - rRel.z);
        newLeft.add(new THREE.Vector3(pushLX, 0, pushLZ).applyQuaternion(qChar));
        newRight.add(new THREE.Vector3(pushRX, 0, pushRZ).applyQuaternion(qChar));
      }
    }

    const kPush = 1 - Math.exp(-18.0 * safeDt);
    const kDecay = Math.exp(-12.0 * safeDt);

    const rawDeltaL = newLeft.sub(lWrist);
    if (rawDeltaL.lengthSq() > 1e-7) {
      this._armPushOffset.left.lerp(rawDeltaL, kPush);
    } else {
      this._armPushOffset.left.multiplyScalar(kDecay);
    }

    const rawDeltaR = newRight.sub(rWrist);
    if (rawDeltaR.lengthSq() > 1e-7) {
      this._armPushOffset.right.lerp(rawDeltaR, kPush);
    } else {
      this._armPushOffset.right.multiplyScalar(kDecay);
    }

    if (!lManual && (this._armPushOffset.left.lengthSq() > 1e-6 || isClapLike)) {
      this._applyMocapPreservingArmNudge(
        "left",
        lWrist.clone().add(this._armPushOffset.left),
        isClapLike ? qChar : null
      );
    }
    if (!rManual && (this._armPushOffset.right.lengthSq() > 1e-6 || isClapLike)) {
      this._applyMocapPreservingArmNudge(
        "right",
        rWrist.clone().add(this._armPushOffset.right),
        isClapLike ? qChar : null
      );
    }

    // 4. Feminine thumb & finger relaxer for `.vrma` mocap clips with stiff T-pose hitchhiker thumbs (`walk`, `idle`, `catwalk_turn`)
    if (this.currentClipHasFingerTracks() && this.currentClipId !== "v_sign" && !ikSolver.userSelectedGesture && !ikSolver.activeContactPose) {
      hum.update();
      this.vrm.scene.updateMatrixWorld(true);
      for (const side of ["left", "right"]) {
        const sgn = side === "left" ? 1 : -1;
        const tTip = hum.getRawBoneNode(`${side}ThumbDistal`);
        const iMid = hum.getRawBoneNode(`${side}IndexIntermediate`);
        const tMeta = hum.getNormalizedBoneNode(`${side}ThumbMetacarpal`);
        const tProx = hum.getNormalizedBoneNode(`${side}ThumbProximal`);
        if (tTip && iMid && tMeta) {
          const pT = new THREE.Vector3();
          const pI = new THREE.Vector3();
          tTip.getWorldPosition(pT);
          iMid.getWorldPosition(pI);
          const dist = pT.distanceTo(pI);
          if (dist > 0.044) {
            const adduct = Math.min(0.62, (dist - 0.044) * 11.5);
            tMeta.quaternion.multiply(
              new THREE.Quaternion().setFromEuler(new THREE.Euler(0.14, sgn * adduct, sgn * adduct * 0.35, "XYZ"))
            );
            if (tProx) {
              tProx.quaternion.multiply(
                new THREE.Quaternion().setFromEuler(new THREE.Euler(0, sgn * adduct * 0.45, 0, "XYZ"))
              );
            }
          }
        }
      }
      hum.update();
    }
  }

  /**
   * Minimal-twist, singularity-free mocap arm nudge:
   * Adjusts local elbow bend ONLY if reach distance changes, then applies shortest-arc world swing
   * `qSwing(uCur -> uGoal)` onto `upperArm` while preserving mocap humerus roll, elbow plane & wrist pose!
   */
  _applyMocapPreservingArmNudge(side, goalWristWorld, clapCharQuat = null) {
    const hum = this.vrm?.humanoid;
    if (!hum) return;
    const isLeft = side === "left";
    const uNorm = hum.getNormalizedBoneNode(isLeft ? "leftUpperArm" : "rightUpperArm");
    const lNorm = hum.getNormalizedBoneNode(isLeft ? "leftLowerArm" : "rightLowerArm");
    const hNorm = hum.getNormalizedBoneNode(isLeft ? "leftHand" : "rightHand");
    if (!uNorm || !lNorm || !hNorm) return;

    const pS = new THREE.Vector3();
    const pE = new THREE.Vector3();
    const pW = new THREE.Vector3();
    uNorm.getWorldPosition(pS);
    lNorm.getWorldPosition(pE);
    hNorm.getWorldPosition(pW);

    const savedHandWorldQ = new THREE.Quaternion();
    hNorm.getWorldQuaternion(savedHandWorldQ);

    const L1 = pS.distanceTo(pE) || 0.219;
    const L2 = pE.distanceTo(pW) || 0.214;
    const minD = Math.abs(L1 - L2) + 0.028;
    const maxD = (L1 + L2) * 0.996;
    const curD = THREE.MathUtils.clamp(pS.distanceTo(pW), minD, maxD);
    const goalVec = new THREE.Vector3().subVectors(goalWristWorld, pS);
    const goalLen = goalVec.length();
    if (goalLen < 1e-5) return;
    const goalD = THREE.MathUtils.clamp(goalLen, minD, maxD);

    // 1. If reach length shortened/lengthened, adjust local elbow flexion (`Y` axis in VRM0 normalized lowerArm) smoothly
    if (Math.abs(goalD - curD) > 0.0015) {
      const cosCur = THREE.MathUtils.clamp((L1 * L1 + L2 * L2 - curD * curD) / (2 * L1 * L2), -1, 1);
      const cosGoal = THREE.MathUtils.clamp((L1 * L1 + L2 * L2 - goalD * goalD) / (2 * L1 * L2), -1, 1);
      const curInterior = Math.acos(cosCur);
      const goalInterior = Math.acos(cosGoal);
      const deltaFlex = curInterior - goalInterior; // >0 means bend elbow more
      // In VRM0 normalized space: leftLowerArm bends forward around -Y, rightLowerArm around +Y
      const flexSign = isLeft ? -1 : 1;
      lNorm.quaternion.multiply(
        new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), flexSign * deltaFlex)
      );
      lNorm.updateMatrixWorld(true);
      hNorm.getWorldPosition(pW);
    }

    // 2. Shortest-arc world swing on `upperArm` so wrist lands cleanly on `goalWristWorld` with ZERO axial roll snap!
    const uCur = pW.sub(pS).normalize();
    const uGoal = goalVec.divideScalar(goalLen);
    const qSwingWorld = new THREE.Quaternion().setFromUnitVectors(uCur, uGoal);

    const parentWQ = new THREE.Quaternion();
    const curUpperWQ = new THREE.Quaternion();
    uNorm.parent.getWorldQuaternion(parentWQ);
    uNorm.getWorldQuaternion(curUpperWQ);
    const nextUpperWQ = qSwingWorld.multiply(curUpperWQ);
    uNorm.quaternion.copy(parentWQ.invert().multiply(nextUpperWQ));
    uNorm.updateMatrixWorld(true);

    // 3. Preserve natural hand world orientation (or align palms cleanly during `clapping`)
    const handParentWQ = new THREE.Quaternion();
    hNorm.parent.getWorldQuaternion(handParentWQ);
    const swungHandWQ = new THREE.Quaternion().setFromUnitVectors(uCur, uGoal).multiply(savedHandWorldQ);
    if (clapCharQuat) {
      // Align palms face-to-face and fingers upward in character space; blend each frame
      // rather than snapping wrist roll, so rotating the character keeps the clap coherent.
      const palmNormal = new THREE.Vector3(isLeft ? -1 : 1, 0.12, 0.20)
        .applyQuaternion(clapCharQuat)
        .normalize();
      const fingerDir = new THREE.Vector3(0, 0.88, 0.48).applyQuaternion(clapCharQuat).normalize();
      const localFinger = new THREE.Vector3(isLeft ? 1 : -1, 0, 0);
      const localPalm = new THREE.Vector3(0, -1, 0);
      const qGoalHand = basisChangeWorldQuat(localFinger, localPalm, fingerDir, palmNormal);
      swungHandWQ.slerp(qGoalHand, 0.35);
      hNorm.quaternion.copy(handParentWQ.invert().multiply(swungHandWQ));
    } else {
      hNorm.quaternion.copy(handParentWQ.invert().multiply(swungHandWQ));
    }
    hNorm.updateMatrixWorld(true);
    hum.update();
  }
}
