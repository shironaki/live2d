/**
 * Portable Modular Wardrobe Controller for Ai.
 * Manages independent garment slots (underwear, top, bottom, outerwear,
 * legwear, footwear, choker, hairStyle) and outfit presets across Web,
 * Desktop, Android, Games, and Telegram Mini App hosts.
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
    getState,
    onChange,
  };
}
