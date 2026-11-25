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
  sanitizeAnimatedPose(ikSolver, collision) {
    const hum = this.vrm?.humanoid;
    if (!hum || !collision || !ikSolver) return;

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

    // 2. Knee / Thigh self-intersection guard (`catwalk_turn`, `walk`, `v_sign`, `angry`)
    if (
      !ikSolver.ikTargets.has("ik_leg_l") &&
      !ikSolver.ikTargets.has("ik_leg_r") &&
      bp.leftLowerLeg &&
      bp.rightLowerLeg
    ) {
      const kneeDist = bp.leftLowerLeg.distanceTo(bp.rightLowerLeg);
      const minKneeDist = 0.116 * collision.proportions.hipScale;
      if (kneeDist < minKneeDist) {
        const spreadRad = Math.min(0.11, (minKneeDist - kneeDist) * 0.95);
        const lLeg = hum.getNormalizedBoneNode("leftUpperLeg");
        const rLeg = hum.getNormalizedBoneNode("rightUpperLeg");
        if (lLeg && rLeg) {
          lLeg.quaternion.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, -spreadRad)));
          rLeg.quaternion.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, spreadRad)));
          hum.update();
          collision.updateBodyVolumes();
        }
      }
    }

    // 3. Hand-vs-Body, Forearm-vs-Body & Hand-vs-Hand non-penetration on animated arms!
    const lManual = ikSolver.ikTargets.has("ik_arm_l");
    const rManual = ikSolver.ikTargets.has("ik_arm_r");
    if (lManual && rManual) return;

    const lWrist = bp.leftHand ? bp.leftHand.clone() : null;
    const rWrist = bp.rightHand ? bp.rightHand.clone() : null;
    const lMid = bp.leftMiddleProximal ? bp.leftMiddleProximal.clone() : null;
    const rMid = bp.rightMiddleProximal ? bp.rightMiddleProximal.clone() : null;
    const lTip = bp.leftMiddleDistal ? bp.leftMiddleDistal.clone() : null;
    const rTip = bp.rightMiddleDistal ? bp.rightMiddleDistal.clone() : null;
    const lElbow = bp.leftLowerArm ? bp.leftLowerArm.clone() : null;
    const rElbow = bp.rightLowerArm ? bp.rightLowerArm.clone() : null;
    if (!lWrist || !rWrist || !lMid || !rMid) return;

    let fixLeft = false;
    let fixRight = false;
    const newLeft = lWrist.clone();
    const newRight = rWrist.clone();

    if (!lManual) {
      const cW = collision.resolveSphereVsBody(newLeft, 0.032);
      if (cW.collided) {
        newLeft.copy(cW.point);
        fixLeft = true;
      }
      const midOffset = new THREE.Vector3().subVectors(lMid, lWrist);
      const cM = collision.resolveSphereVsBody(newLeft.clone().add(midOffset), 0.030);
      if (cM.collided) {
        newLeft.copy(cM.point).sub(midOffset);
        fixLeft = true;
      }
      if (lTip) {
        const tipOffset = new THREE.Vector3().subVectors(lTip, lWrist);
        const cT = collision.resolveSphereVsBody(newLeft.clone().add(tipOffset), 0.020);
        if (cT.collided) {
          newLeft.copy(cT.point).sub(tipOffset);
          fixLeft = true;
        }
      }
      if (lElbow) {
        const fPush = collision.resolveSegmentVsTorso(lElbow, newLeft, 0.032);
        if (fPush.lengthSq() > 1e-6) {
          newLeft.add(fPush);
          fixLeft = true;
        }
      }
    }

    if (!rManual) {
      const cW = collision.resolveSphereVsBody(newRight, 0.032);
      if (cW.collided) {
        newRight.copy(cW.point);
        fixRight = true;
      }
      const midOffset = new THREE.Vector3().subVectors(rMid, rWrist);
      const cM = collision.resolveSphereVsBody(newRight.clone().add(midOffset), 0.030);
      if (cM.collided) {
        newRight.copy(cM.point).sub(midOffset);
        fixRight = true;
      }
      if (rTip) {
        const tipOffset = new THREE.Vector3().subVectors(rTip, rWrist);
        const cT = collision.resolveSphereVsBody(newRight.clone().add(tipOffset), 0.020);
        if (cT.collided) {
          newRight.copy(cT.point).sub(tipOffset);
          fixRight = true;
        }
      }
      if (rElbow) {
        const fPush = collision.resolveSegmentVsTorso(rElbow, newRight, 0.032);
        if (fPush.lengthSq() > 1e-6) {
          newRight.add(fPush);
          fixRight = true;
        }
      }
    }

    // Hand-vs-Hand & Knuckle-vs-Knuckle collision (`clapping`, `surprised`, etc.)!
    if (!lManual && !rManual) {
      const lCenter = newLeft.clone().add(new THREE.Vector3().subVectors(lMid, lWrist).multiplyScalar(0.7));
      const rCenter = newRight.clone().add(new THREE.Vector3().subVectors(rMid, rWrist).multiplyScalar(0.7));
      const minSep = 0.044;
      if (
        Math.abs(lCenter.y - rCenter.y) < 0.09 &&
        Math.abs(lCenter.z - rCenter.z) < 0.07 &&
        (lCenter.distanceTo(rCenter) < minSep || lCenter.x < rCenter.x)
      ) {
        // Push both palms symmetrically so they meet flush at the midline instead of crossing in an X!
        const midX = (lCenter.x + rCenter.x) * 0.5;
        const targetLX = Math.max(lCenter.x, midX + minSep * 0.5);
        const targetRX = Math.min(rCenter.x, midX - minSep * 0.5);
        newLeft.x += targetLX - lCenter.x;
        newRight.x += targetRX - rCenter.x;
        // Also ensure hands stay safely in front of chest/chin during clap!
        newLeft.z = Math.max(newLeft.z, bp.chest.z + 0.16);
        newRight.z = Math.max(newRight.z, bp.chest.z + 0.16);
        fixLeft = true;
        fixRight = true;
      }
    }

    const isClapLike = this.currentClipId === "clapping" || this.currentClipId === "surprised";
    if (fixLeft) {
      ikSolver._solveLimbAnalyticIK("ik_arm_l", {
        target: newLeft,
        weight: 1.0,
        palmNormal: isClapLike ? new THREE.Vector3(-0.96, 0.12, 0.22).normalize() : null,
        fingerDir: isClapLike ? new THREE.Vector3(-0.08, 0.88, 0.46).normalize() : null,
      });
    }
    if (fixRight) {
      ikSolver._solveLimbAnalyticIK("ik_arm_r", {
        target: newRight,
        weight: 1.0,
        palmNormal: isClapLike ? new THREE.Vector3(0.96, 0.12, 0.22).normalize() : null,
        fingerDir: isClapLike ? new THREE.Vector3(0.08, 0.88, 0.46).normalize() : null,
      });
    }
  }
}
