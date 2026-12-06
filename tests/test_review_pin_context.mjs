import test from "node:test";
import assert from "node:assert/strict";
import { ReviewAnnotator } from "../preview/character3d/review-annotator.js";
import { ReactionEmotionController } from "../preview/character3d/reaction-emotion-controller.js";

const cases = [
  [4, "fix_choker", "street_casual"],
  [5, "fix_sleeve", "gothic_canon"],
  [6, "fix_sleeve", "gothic_canon"],
  [7, "fix_skirt", "street_casual"],
];

test("pin selection awaits locomotion and restores missing garment context without mutating saved notes", async () => {
  for (const [num, expectedPose, expectedPreset] of cases) {
    const events = [];
    const pin = {
      id: `pin-${num}`,
      num,
      pose: "idle",
      outfit: { presetId: "bra_panties", slots: { skirt: false, choker: false } },
    };
    const viewport = {
      async setLocomotion(mode) {
        events.push(`locomotion:${mode}:start`);
        await Promise.resolve();
        events.push(`locomotion:${mode}:done`);
      },
      setContactPose(pose) {
        events.push(`contact:${pose}`);
      },
    };
    const annotator = Object.create(ReviewAnnotator.prototype);
    annotator.pins = [pin];
    annotator.getVp = () => viewport;
    annotator.options = {
      async onRestorePinContext(restorePin) {
        events.push(`outfit:${restorePin.restoreOutfitPreset}`);
        await Promise.resolve();
        events.push("outfit:done");
      },
    };

    await annotator.focusPin(pin.id);

    assert.deepEqual(events, [
      "locomotion:idle:start",
      "locomotion:idle:done",
      `outfit:${expectedPreset}`,
      "outfit:done",
      `contact:${expectedPose}`,
    ]);
    assert.equal(pin.outfit.presetId, "bra_panties", "preserve the original annotation metadata");
  }
});

test("shoulder contact does not emit a jacket-only line just because a jacket is equipped", () => {
  const reactions = new ReactionEmotionController({
    getEquippedItems: () => new Set(["jacket"]),
  });
  for (let i = 0; i < 6; i++) {
    const { captionRu } = reactions.triggerTactileEvent("poke_shoulder");
    assert.doesNotMatch(captionRu, /косух/i);
  }
});
