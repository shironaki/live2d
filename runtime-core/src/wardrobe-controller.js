/**
 * Portable Modular Wardrobe & Body-Cut Occlusion Controller for Аи (Ai).
 *
 * Manages independent garment slots (underwear, top, bottom, outerwear,
 * legwear, footwear, choker, hairStyle), outfit presets, `Pre-cut` body-zone
 * occlusion (`Girl` / `IdaFaber` standard), and multi-layer sleeve tucking
 * across Web, Desktop, Android, Games, and Telegram Mini App hosts.
 */
export function createWardrobeController(wardrobeSpec) {
  if (!wardrobeSpec || !Array.isArray(wardrobeSpec.slots)) {
    throw new Error("Invalid wardrobe specification: slots array required");
  }

  const slotMap = new Map();
  for (const slot of wardrobeSpec.slots) {
    const items = new Map(slot.items.map((it) => [it.id, it]));
    slotMap.set(slot.id, { ...slot, itemMap: items });
  }

  const presetMap = new Map((wardrobeSpec.presets ?? []).map((p) => [p.id, p]));
  const equipped = {};

  for (const slot of wardrobeSpec.slots) {
    equipped[slot.id] = slot.defaultItem ?? slot.items[0]?.id ?? "none";
  }

  if (wardrobeSpec.defaultPreset && presetMap.has(wardrobeSpec.defaultPreset)) {
    Object.assign(equipped, presetMap.get(wardrobeSpec.defaultPreset).equipped);
  }

  const listeners = new Set();
  function emit(change) {
    const snapshot = getState();
    for (const fn of listeners) fn(snapshot, change);
  }

  function equip(slotId, itemId) {
    const slot = slotMap.get(slotId);
    if (!slot) throw new Error(`Unknown wardrobe slot: ${slotId}`);
    if (!slot.itemMap.has(itemId)) {
      throw new Error(`Unknown item '${itemId}' for slot '${slotId}'`);
    }
    const prev = equipped[slotId];
    equipped[slotId] = itemId;
    emit({ type: "equip", slotId, itemId, previousItemId: prev });
    return getState();
  }

  function applyPreset(presetId) {
    const preset = presetMap.get(presetId);
    if (!preset) throw new Error(`Unknown wardrobe preset: ${presetId}`);
    for (const [slotId, itemId] of Object.entries(preset.equipped)) {
      if (slotMap.has(slotId) && slotMap.get(slotId).itemMap.has(itemId)) {
        equipped[slotId] = itemId;
      }
    }
    emit({ type: "preset", presetId });
    return getState();
  }

  function getItemMeta(slotId) {
    const slot = slotMap.get(slotId);
    if (!slot) return null;
    return slot.itemMap.get(equipped[slotId]) ?? null;
  }

  /**
   * Compute dynamic Body-Cut Occlusion & Multi-Layer Cloth Tucking Plan (`Girl` / `IdaFaber` Mutable pattern):
   * - Intact opaque garments occlude covered body zones & inner underwear/sleeves (0% poke-through!).
   * - Stretched (`maxTension > 0.22`) or torn (`tears.length > 0`) slots dynamically un-occlude
   *   underlying lingerie & skin so fibrous fabric tears reveal sculpted anatomy underneath!
   */
  function getOcclusionPlan(clothStateBySlot = {}) {
    const isSlotCompromised = (slotId) => {
      const st = clothStateBySlot?.[slotId];
      if (!st) return false;
      return (Array.isArray(st.tears) && st.tears.length > 0) || (st.maxTension ?? 0) > 0.22;
    };

    const occludedSet = new Set();
    for (const slotId of ["top", "bottom", "outerwear", "legwear", "footwear"]) {
      const itemId = equipped[slotId];
      if (!itemId || itemId === "none") continue;
      const meta = getItemMeta(slotId);
      if (!meta || meta.sheer) continue;
      if (isSlotCompromised(slotId)) continue;
      for (const zone of meta.occludesBodyZones ?? []) {
        occludedSet.add(zone);
      }
    }

    const topMeta = getItemMeta("top");
    const outerMeta = getItemMeta("outerwear");
    const footMeta = getItemMeta("footwear");

    const topExposed = !equipped.top || equipped.top === "none" || isSlotCompromised("top");
    const bottomExposed = !equipped.bottom || equipped.bottom === "none" || isSlotCompromised("bottom");

    // Multi-layer sleeve tucking: hide inner `top` sleeves under intact full-sleeve `outerwear`
    // (`biker_jacket`, `oversized_cardigan`) so inner sleeves never clip through jacket elbows!
    const outerHasFullSleeves =
      Boolean(equipped.outerwear && equipped.outerwear !== "none") &&
      outerMeta?.sleeveMode === "full_segmented" &&
      !isSlotCompromised("outerwear");
    const tuckTopSleeves = Boolean(outerHasFullSleeves && topMeta?.tucksUnderOuterwear);

    // Hide bare forearm skin under intact double-layer or leather outerwear sleeves at extreme elbow bends,
    // while keeping bare hands/wrists (`v >= wristStart`) 100% visible!
    const occludeUpperArmSkinL = occludedSet.has("upper_arm_l") && outerHasFullSleeves;
    const occludeUpperArmSkinR = occludedSet.has("upper_arm_r") && outerHasFullSleeves;

    return {
      occludedBodyZones: Array.from(occludedSet),
      showUnderwearBra: Boolean(equipped.underwear && equipped.underwear !== "none" && topExposed),
      showUnderwearPanties: Boolean(equipped.underwear && equipped.underwear !== "none" && bottomExposed),
      tuckTopSleeves,
      occludeUpperArmSkinL,
      occludeUpperArmSkinR,
      footProfile: footMeta?.footProfile ?? "flat",
    };
  }

  function getState() {
    const items = {};
    for (const [slotId, itemId] of Object.entries(equipped)) {
      items[slotId] = {
        id: itemId,
        meta: getItemMeta(slotId),
      };
    }
    return {
      equipped: { ...equipped },
      items,
    };
  }

  function onChange(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  return {
    slots: wardrobeSpec.slots,
    presets: wardrobeSpec.presets ?? [],
    equip,
    applyPreset,
    getItemMeta,
    getOcclusionPlan,
    getState,
    onChange,
  };
}
