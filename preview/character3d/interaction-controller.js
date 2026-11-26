/**
 * InteractionController — Stateful 3D Anatomical Touch, Gaze-Approach Anticipation,
 * Caress-vs-Poke Differentiation & Garment-Touch Reaction Engine for Аи (`Ai`) v11.0.
 *
 * Strictly event- and state-driven (`idle -> anticipation -> contact -> afterglow -> recovery`):
 *   - Raycasts/projects against real 3D bone & collider volumes (hair crown/sides, left/right
 *     cheeks, choker/neck, shoulders, bust, waist/belly, skirt, sleeves, hands, stockings/legs),
 *     NEVER simplistic 2D `if (y > threshold) smile` rules!
 *   - Differentiates gentle stroking (head leans INTO the hand, hair parts, eyelids soften),
 *     quick pokes (physical recoil + startled blink), hand-holding, and clothing touches
 *     (triggers collision-checked `fix_hair`, `fix_choker`, `fix_sleeve`, or `fix_skirt`!).
 */

import * as THREE from "../vendor/three.module.min.js";

const ZONE_DEFS_3D = [
  { id: "hair_crown", bone: "head", offset: [0, 0.145, -0.01], radius: 0.105, labelRu: "Макушка / волосы" },
  { id: "hair_side_l", bone: "head", offset: [0.095, 0.04, -0.02], radius: 0.075, labelRu: "Прядь волос (лев.)" },
  { id: "hair_side_r", bone: "head", offset: [-0.095, 0.04, -0.02], radius: 0.075, labelRu: "Прядь волос (прав.)" },
  { id: "cheek_l", bone: "head", offset: [0.055, 0.045, 0.075], radius: 0.058, labelRu: "Щёчка (лев.)" },
  { id: "cheek_r", bone: "head", offset: [-0.055, 0.045, 0.075], radius: 0.058, labelRu: "Щёчка (прав.)" },
  { id: "neck_choker", bone: "neck", offset: [0, 0.015, 0.045], radius: 0.058, labelRu: "Шея / чокер" },
  { id: "shoulder_l", bone: "leftUpperArm", offset: [0.02, 0.02, 0.01], radius: 0.072, labelRu: "Плечо (лев.)" },
  { id: "shoulder_r", bone: "rightUpperArm", offset: [-0.02, 0.02, 0.01], radius: 0.072, labelRu: "Плечо (прав.)" },
  { id: "bust_l", bone: "chest", offset: [0.058, 0.075, 0.095], radius: 0.072, labelRu: "Грудь (лев.)" },
  { id: "bust_r", bone: "chest", offset: [-0.058, 0.075, 0.095], radius: 0.072, labelRu: "Грудь (прав.)" },
  { id: "waist_belly", bone: "spine", offset: [0, 0.02, 0.075], radius: 0.095, labelRu: "Талия / животик" },
  { id: "sleeve_arm_l", bone: "leftLowerArm", offset: [0, 0, 0.01], radius: 0.068, labelRu: "Рукав / предплечье (лев.)" },
  { id: "sleeve_arm_r", bone: "rightLowerArm", offset: [0, 0, 0.01], radius: 0.068, labelRu: "Рукав / предплечье (прав.)" },
  { id: "hand_l", bone: "leftHand", offset: [0.03, 0, 0], radius: 0.068, labelRu: "Ладонь (лев.)" },
  { id: "hand_r", bone: "rightHand", offset: [-0.03, 0, 0], radius: 0.068, labelRu: "Ладонь (прав.)" },
  { id: "skirt_cloth", bone: "hips", offset: [0, -0.065, 0.055], radius: 0.145, labelRu: "Юбка / бёдра" },
  { id: "legs_stockings_l", bone: "leftLowerLeg", offset: [0, 0.08, 0.02], radius: 0.095, labelRu: "Чулки / ножка (лев.)" },
  { id: "legs_stockings_r", bone: "rightLowerLeg", offset: [0, 0.08, 0.02], radius: 0.095, labelRu: "Чулки / гартер (прав.)" },
  { id: "boots_l", bone: "leftFoot", offset: [0, 0.05, 0.04], radius: 0.085, labelRu: "Берцы / стопа (лев.)" },
  { id: "boots_r", bone: "rightFoot", offset: [0, 0.05, 0.04], radius: 0.085, labelRu: "Берцы / стопа (прав.)" },
];

export class InteractionController {
  constructor({ vrm, camera, ikSolver, hairPhysics, wardrobe, reactionController, onEvent }) {
    this.vrm = vrm;
    this.camera = camera;
    this.ikSolver = ikSolver;
    this.hairPhysics = hairPhysics;
    this.wardrobe = wardrobe;
    this.reactions = reactionController;
    this.onEvent = onEvent || null;

    this.state = "idle"; // 'idle' | 'anticipation' | 'contact' | 'afterglow'
    this.hoveredZone = null;
    this.activeTouch = null;
    this.afterglowTimer = 0;
    this.lastActivityTime = 0;

    // Gaze target in normalized [-1..1] screen coords + 3D world lookAt point
    this.pointerNdc = new THREE.Vector2(0, 0);
    this.pointerActive = false;
    this._raycaster = new THREE.Raycaster();
  }

  /**
   * Intersect 3D pointer ray against all 18 anatomical & garment spheres, returning
   * both exact hit (`hitDist <= radius`) AND close-approach proximity (`hitDist <= radius + 0.09m`)!
   */
  hitTest3DZones(ndcX, ndcY) {
    if (!this.vrm?.humanoid || !this.camera) return { hit: null, near: null };
    this._raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.camera);
    const ray = this._raycaster.ray;

    let bestHit = null;
    let bestHitDepth = Infinity;
    let bestNear = null;
    let bestNearGap = Infinity;

    const wp = new THREE.Vector3();
    const closest = new THREE.Vector3();

    for (const z of ZONE_DEFS_3D) {
      const node = this.vrm.humanoid.getRawBoneNode(z.bone);
      if (!node) continue;
      node.getWorldPosition(wp);
      wp.x += z.offset[0];
      wp.y += z.offset[1];
      wp.z += z.offset[2];

      ray.closestPointToPoint(wp, closest);
      const radialDist = closest.distanceTo(wp);
      const camDepth = ray.origin.distanceTo(closest);

      if (radialDist <= z.radius && camDepth < bestHitDepth) {
        bestHitDepth = camDepth;
        bestHit = { zone: z, worldCenter: wp.clone(), hitPoint: closest.clone(), radialDist };
      } else if (radialDist <= z.radius + 0.095) {
        const gap = radialDist - z.radius;
        if (gap < bestNearGap) {
          bestNearGap = gap;
          bestNear = { zone: z, worldCenter: wp.clone(), gap };
        }
      }
    }

    return { hit: bestHit, near: bestNear };
  }

  onPointerMove(ndcX, ndcY, dt = 0.016) {
    const prevX = this.pointerNdc.x;
    const prevY = this.pointerNdc.y;
    this.pointerNdc.set(ndcX, ndcY);
    this.pointerActive = true;
    this.lastActivityTime = performance.now() * 0.001;

    const dx = ndcX - prevX;
    const dy = ndcY - prevY;
    const speed = dt > 1e-4 ? Math.hypot(dx, dy) / dt : 0;

    if (this.activeTouch) {
      this.activeTouch.duration += dt;
      this.activeTouch.pathLength += Math.hypot(dx, dy);
      this.activeTouch.peakSpeed = Math.max(this.activeTouch.peakSpeed, speed);
      this.activeTouch.smoothedSpeed = THREE.MathUtils.lerp(this.activeTouch.smoothedSpeed, speed, 0.3);

      // Continuous caress / stroking behavior while pointer is held down!
      if (this.activeTouch.duration > 0.14 && this.activeTouch.pathLength > 0.035) {
        this.activeTouch.classified = "caress";
        this._applyContinuousCaress(dx, dy);
      }
      return this.activeTouch.zone;
    }

    // Hover & Hand-Approach Anticipation (before touch!)
    const { hit, near } = this.hitTest3DZones(ndcX, ndcY);
    const zoneObj = hit?.zone || near?.zone || null;
    this.hoveredZone = zoneObj;

    if (zoneObj && (zoneObj.id.startsWith("cheek") || zoneObj.id.startsWith("hair") || zoneObj.id.startsWith("hand"))) {
      this.state = "anticipation";
      this.reactions?.notifyAnticipation(zoneObj.id, hit ? 1.0 : 0.55);
    } else if (this.state === "anticipation") {
      this.state = "idle";
    }
    return zoneObj;
  }

  onPointerDown(ndcX, ndcY) {
    this.pointerNdc.set(ndcX, ndcY);
    this.lastActivityTime = performance.now() * 0.001;
    const { hit } = this.hitTest3DZones(ndcX, ndcY);
    if (!hit) return null;

    this.state = "contact";
    this.activeTouch = {
      zone: hit.zone,
      hitPoint: hit.hitPoint,
      startTime: performance.now() * 0.001,
      duration: 0,
      pathLength: 0,
      peakSpeed: 0,
      smoothedSpeed: 0,
      classified: "tap",
    };

    // Immediate light tactile acknowledgement on initial contact
    this.reactions?.notifyTouchStart(hit.zone.id);
    return hit.zone;
  }

  onPointerUp() {
    if (!this.activeTouch) return null;
    const touch = this.activeTouch;
    this.activeTouch = null;
    this.state = "afterglow";
    this.afterglowTimer = 1.6;

    const zid = touch.zone.id;
    const isPoke = touch.duration < 0.22 && touch.pathLength < 0.045;
    const isCaress = touch.classified === "caress" || touch.pathLength >= 0.045;
    const equipped = this.wardrobe?.equipped || new Set();

    let reactionSummary = null;

    if (isPoke) {
      // Quick poke -> subtle physical recoil + zone-specific surprised/shy reaction!
      const sideSign = zid.endsWith("_l") ? 1 : zid.endsWith("_r") ? -1 : 0;
      if (zid.startsWith("cheek") || zid.startsWith("hair")) {
        this.ikSolver?.applyTouchRecoil("head", new THREE.Vector3(-sideSign * 0.45, -0.15, -0.65), 0.75);
        reactionSummary = this.reactions?.triggerTactileEvent("poke_face", { zoneId: zid });
      } else if (zid.startsWith("bust")) {
        this.ikSolver?.applyBustImpulse(zid.endsWith("_l") ? "left" : "right", new THREE.Vector3(0, 0.22, -0.45), 0.9);
        this.ikSolver?.applyTouchRecoil("chest", new THREE.Vector3(0, 0, -0.6), 0.8);
        reactionSummary = this.reactions?.triggerTactileEvent("poke_shy", { zoneId: zid });
      } else if (zid === "skirt_cloth" && equipped.has("skirt")) {
        reactionSummary = this.reactions?.triggerTactileEvent("touch_skirt", { zoneId: zid });
      } else if (zid === "neck_choker" && equipped.has("choker")) {
        reactionSummary = this.reactions?.triggerTactileEvent("touch_choker", { zoneId: zid });
      } else if (zid.startsWith("sleeve_arm") && (equipped.has("sleeves") || equipped.has("jacket"))) {
        reactionSummary = this.reactions?.triggerTactileEvent("touch_sleeve", { zoneId: zid });
      } else if (zid === "waist_belly") {
        this.ikSolver?.applyTouchRecoil("chest", new THREE.Vector3(0, 0.08, -0.45), 0.65);
        reactionSummary = this.reactions?.triggerTactileEvent("tickle_belly", { zoneId: zid });
      } else if (zid.startsWith("legs_stockings")) {
        reactionSummary = this.reactions?.triggerTactileEvent("touch_legs", { zoneId: zid });
      } else if (zid.startsWith("boots")) {
        reactionSummary = this.reactions?.triggerTactileEvent("touch_boots", { zoneId: zid });
      } else if (zid.startsWith("shoulder")) {
        this.ikSolver?.applyTouchRecoil("chest", new THREE.Vector3(-sideSign * 0.4, -0.1, -0.35), 0.55);
        reactionSummary = this.reactions?.triggerTactileEvent("poke_shoulder", { zoneId: zid });
      } else if (zid.startsWith("hand")) {
        reactionSummary = this.reactions?.triggerTactileEvent("touch_hand", { zoneId: zid });
      } else {
        this.ikSolver?.applyTouchRecoil("chest", new THREE.Vector3(0, 0, -0.4), 0.5);
        reactionSummary = this.reactions?.triggerTactileEvent("poke_surprise", { zoneId: zid });
      }
    } else if (isCaress) {
      // Gentle stroke completion -> warm afterglow + occasional natural self-adjustment!
      if (zid.startsWith("hair")) {
        reactionSummary = this.reactions?.triggerTactileEvent("caress_hair_done", { zoneId: zid });
      } else if (zid.startsWith("cheek")) {
        reactionSummary = this.reactions?.triggerTactileEvent("caress_cheek_done", { zoneId: zid });
      } else if (zid === "skirt_cloth" && equipped.has("skirt")) {
        reactionSummary = this.reactions?.triggerTactileEvent("touch_skirt", { zoneId: zid });
      } else if (zid === "neck_choker" && equipped.has("choker")) {
        reactionSummary = this.reactions?.triggerTactileEvent("touch_choker", { zoneId: zid });
      } else if (zid.startsWith("hand")) {
        reactionSummary = this.reactions?.triggerTactileEvent("hold_hand", { zoneId: zid });
      } else {
        reactionSummary = this.reactions?.triggerTactileEvent("caress_warm_done", { zoneId: zid });
      }
    }

    if (this.onEvent && reactionSummary) {
      this.onEvent({ type: isPoke ? "poke" : "caress", zone: touch.zone, ...reactionSummary });
    }
    return { zone: touch.zone, gesture: isPoke ? "poke" : "caress", reaction: reactionSummary };
  }

  _applyContinuousCaress(dx, dy) {
    const zid = this.activeTouch.zone.id;
    if (zid.startsWith("hair")) {
      // Lean head affectionately INTO the stroking hand + part hair strands!
      const leanX = zid === "hair_side_l" ? 0.65 : zid === "hair_side_r" ? -0.65 : dx * 4.5;
      this.ikSolver?.addCaressLean(leanX * 0.16, 0.08);
      this.hairPhysics?.applyBrushImpulse(new THREE.Vector3(dx * 6, -0.2, 0.15), 0.7);
      this.reactions?.sustainCaress("hair", this.activeTouch.duration);
    } else if (zid.startsWith("cheek")) {
      const sideSign = zid === "cheek_l" ? 1 : -1;
      this.ikSolver?.addCaressLean(sideSign * 0.22, 0.06);
      this.reactions?.sustainCaress("cheek", this.activeTouch.duration);
    } else if (zid.startsWith("shoulder")) {
      this.reactions?.sustainCaress("shoulder", this.activeTouch.duration);
    } else if (zid.startsWith("bust")) {
      const side = zid === "bust_l" ? "left" : "right";
      this.ikSolver?.applyBustImpulse(side, new THREE.Vector3(dx * 2.2, dy * 2.2, 0.08), 0.35);
      this.reactions?.sustainCaress("shy", this.activeTouch.duration);
    }
  }

  update(dt) {
    if (this.state === "afterglow") {
      this.afterglowTimer -= dt;
      if (this.afterglowTimer <= 0) {
        this.state = "idle";
      }
    }
  }
}
