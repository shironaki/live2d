/**
 * Anatomical Hit-Zone Touch, Rubbing (Headpat), Gaze Dwell (Stare), and
 * Cloth Reaction Controller for Ai.
 *
 * Portable across Web, Games, Android, Desktop, and Telegram Mini App hosts.
 */
function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

export function createInteractionController(hitZonesSpec, options = {}) {
  const zones = [...(hitZonesSpec?.zones ?? [])].sort(
    (a, b) => (b.priority ?? 0) - (a.priority ?? 0),
  );

  let affection = clamp(options.initialAffection ?? 50, 0, 100);
  let blushBoost = 0;
  let bustImpulseX = 0;
  let bustImpulseY = 0;
  let bustVelX = 0;
  let bustVelY = 0;

  let hoverZoneId = null;
  let hoverDwellSeconds = 0;
  let hoverTriggered = false;
  let stareCooldown = 0;

  let pointerDownZone = null;
  let rubDistance = 0;
  let rubTriggered = false;
  let lastPointerX = 0;
  let lastPointerY = 0;

  const listeners = new Set();

  function emit(event) {
    const payload = {
      timestamp: Date.now(),
      affection,
      blushBoost,
      ...event,
    };
    for (const fn of listeners) fn(payload);
    return payload;
  }

  /**
   * Transform-aware hit test in logical 1500x2500 rig coordinates.
   */
  function hitTest(worldX, worldY, boneOffsets = {}) {
    for (const zone of zones) {
      const [bx, by, bw, bh] = zone.bounds;
      const off = boneOffsets[zone.bone] ?? { dx: 0, dy: 0 };
      const x0 = bx + off.dx;
      const y0 = by + off.dy;
      if (worldX >= x0 && worldX <= x0 + bw && worldY >= y0 && worldY <= y0 + bh) {
        const u = clamp((worldX - x0) / Math.max(1, bw), 0, 1);
        const v = clamp((worldY - y0) / Math.max(1, bh), 0, 1);
        return { zone, u, v };
      }
    }
    return null;
  }

  function handleHover(worldX, worldY, dtSeconds, boneOffsets = {}) {
    const dt = clamp(dtSeconds, 0.001, 0.1);
    if (stareCooldown > 0) stareCooldown = Math.max(0, stareCooldown - dt);

    const hit = hitTest(worldX, worldY, boneOffsets);
    const nextId = hit?.zone.id ?? null;

    if (nextId !== hoverZoneId) {
      hoverZoneId = nextId;
      hoverDwellSeconds = 0;
      hoverTriggered = false;
    } else if (nextId) {
      hoverDwellSeconds += dt;
      if (!hoverTriggered && stareCooldown <= 0 && hoverDwellSeconds >= 2.1 && hit.zone.stareLineRu) {
        hoverTriggered = true;
        stareCooldown = 5.5;
        if (nextId === "chest" || nextId === "hips_skirt" || nextId === "thighs_legs") {
          blushBoost = clamp(blushBoost + 0.68, 0, 1);
        } else {
          blushBoost = clamp(blushBoost + 0.32, 0, 1);
        }
        return emit({
          type: "stare",
          zoneId: hit.zone.id,
          zoneLabelRu: hit.zone.labelRu,
          emotion: hit.zone.stareEmotion ?? "shy",
          pose: nextId === "chest" ? "protective_cover" : null,
          lineRu: hit.zone.stareLineRu,
        });
      }
    }

    // Detect continuous rubbing / headpatting while pointer is held
    if (pointerDownZone) {
      const stepDist = Math.hypot(worldX - lastPointerX, worldY - lastPointerY);
      lastPointerX = worldX;
      lastPointerY = worldY;
      rubDistance += stepDist;
      if (!rubTriggered && rubDistance > 130 && pointerDownZone.rubEmotion) {
        rubTriggered = true;
        affection = clamp(affection + Math.max(2, pointerDownZone.affectionDelta ?? 3), 0, 100);
        blushBoost = clamp(blushBoost + 0.42, 0, 1);
        return emit({
          type: "rub",
          zoneId: pointerDownZone.id,
          zoneLabelRu: pointerDownZone.labelRu,
          emotion: pointerDownZone.rubEmotion,
          lineRu: pointerDownZone.rubLineRu ?? pointerDownZone.touchLineRu,
        });
      }
    }

    return null;
  }

  function handlePointerDown(worldX, worldY, boneOffsets = {}) {
    const hit = hitTest(worldX, worldY, boneOffsets);
    if (!hit) return null;

    pointerDownZone = hit.zone;
    rubDistance = 0;
    rubTriggered = false;
    lastPointerX = worldX;
    lastPointerY = worldY;

    affection = clamp(affection + (hit.zone.affectionDelta ?? 0), 0, 100);

    // Trigger soft-body jiggle when touching chest or torso
    if (hit.zone.id === "chest") {
      bustVelX += (hit.u - 0.5) * 16.0;
      bustVelY -= 14.0;
      blushBoost = clamp(blushBoost + 0.85, 0, 1);
    } else if (hit.zone.id === "face_cheeks" || hit.zone.id === "hips_skirt") {
      blushBoost = clamp(blushBoost + 0.55, 0, 1);
    } else if (hit.zone.id === "midriff_waist") {
      bustVelY += 6.5;
      blushBoost = clamp(blushBoost + 0.3, 0, 1);
    }

    const evt = emit({
      type: "touch",
      zoneId: hit.zone.id,
      zoneLabelRu: hit.zone.labelRu,
      garmentSlot: hit.zone.garmentSlot ?? null,
      u: hit.u,
      v: hit.v,
      emotion: hit.zone.touchEmotion ?? "surprised",
      pose: hit.zone.touchPose ?? null,
      blinkReflex: hit.zone.id === "eyes",
      lineRu: hit.zone.touchLineRu,
    });

    return { hit, event: evt };
  }

  function handlePointerUp() {
    pointerDownZone = null;
    rubDistance = 0;
    rubTriggered = false;
  }

  function notifyClothTear(slotId) {
    affection = clamp(affection - 5, 0, 100);
    blushBoost = 1.0;
    bustVelY -= 12.0;
    const slotLines = {
      top: "А-АЙ!! Ты порвал мой топ!! Что ты творишь?!",
      bottom: "ЭЙ!! Моя юбка порвалась!! Не смотри!!",
      outerwear: "Моя любимая куртка!.. Ты её порвал!",
      legwear: "Ах! На чулках пошла стрелка!..",
    };
    return emit({
      type: "tear",
      zoneId: slotId,
      zoneLabelRu: "Одежда",
      emotion: slotId === "outerwear" ? "angry" : "shy",
      pose: slotId === "top" || slotId === "bottom" ? "protective_cover" : "shy_demure",
      lineRu: slotLines[slotId] ?? "Ай! Одежда порвалась!..",
    });
  }

  function triggerSoftBodyImpulse(ix = 0, iy = 0) {
    bustVelX += ix;
    bustVelY += iy;
  }

  function step(dtSeconds) {
    const dt = clamp(dtSeconds, 0.001, 0.1);
    // Decay blush naturally over ~6 seconds
    blushBoost = Math.max(0, blushBoost - dt * 0.16);

    // Underdamped soft-body spring for chest touch/motion bounce
    const k = 92.0;
    const d = 7.4;
    const ax = -k * bustImpulseX - d * bustVelX;
    const ay = -k * bustImpulseY - d * bustVelY;
    bustVelX += ax * dt;
    bustVelY += ay * dt;
    bustImpulseX = clamp(bustImpulseX + bustVelX * dt, -1, 1);
    bustImpulseY = clamp(bustImpulseY + bustVelY * dt, -1, 1);

    return {
      blushBoost,
      affection,
      hoverZoneId,
      bustImpulseX,
      bustImpulseY,
    };
  }

  function onReaction(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  return {
    zones,
    hitTest,
    handleHover,
    handlePointerDown,
    handlePointerUp,
    notifyClothTear,
    triggerSoftBodyImpulse,
    step,
    getState: () => ({ affection, blushBoost, hoverZoneId, hoverDwellSeconds }),
    onReaction,
  };
}
