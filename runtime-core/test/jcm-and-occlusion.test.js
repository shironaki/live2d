import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { createJcmSolver, createWardrobeController } from "../src/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../..");

const anatomySpec = JSON.parse(
  fs.readFileSync(path.join(repoRoot, "model/anatomy_proportion_spec.json"), "utf8"),
);
const wardrobeSpec = JSON.parse(
  fs.readFileSync(path.join(repoRoot, "model/wardrobe.json"), "utf8"),
);

test("Canonical anatomy & wardrobe specs declare Russian character name Аи and valid schema", () => {
  assert.equal(anatomySpec.schemaVersion, 1);
  assert.equal(anatomySpec.nameRu, "Аи");
  assert.equal(anatomySpec.metrics.totalHeightMeters, 1.66);
  assert.equal(wardrobeSpec.schemaVersion, 2);
  assert.equal(wardrobeSpec.characterNameRu, "Аи");
});

test("Pose-Space JCM solver preserves rest volume and activates clavicle/elbow/twist corrections on wave", () => {
  const jcm = createJcmSolver(anatomySpec);

  const restL = jcm.evaluateArmPose({
    isLeft: true,
    upperArmDeg: 0,
    forearmDeg: 0,
    wristRad: 0,
    isWaving: false,
  });
  assert.equal(restL.jcmElbowFlex, 0);
  assert.equal(restL.brachioradialisScale, 1.0);
  assert.equal(restL.foreShorten, 1.0);
  assert.equal(restL.clavicleLiftY, 0);

  const waveR = jcm.evaluateArmPose({
    isLeft: false,
    upperArmDeg: 32,
    forearmDeg: 60,
    wristRad: 0.3,
    isWaving: true,
  });
  assert.ok(waveR.jcmElbowFlex > 0.70, "Waving elbow must engage strong JCM flexion weight");
  assert.ok(waveR.brachioradialisScale > 1.05, "Bent forearm must preserve/boost brachioradialis fullness");
  assert.ok(Math.abs(waveR.olecranonOutwardPx) > 4.0, "Bent elbow must form crisp bony olecranon peak");
  assert.ok(waveR.antecubitalGuardPx > 2.0, "Inner elbow crease must guard against triangle self-intersection");
  assert.ok(waveR.clavicleLiftY < -1.0, "Raised arm must auto-couple clavicle upward");

  const twist = jcm.evaluateForearmTwist(0.55, 0.5);
  assert.ok(twist.widthScale > 1.02, "Forearm pronation/supination twist must guard against candy-wrapper pinch");
});

test("Torso & leg JCM solver resolves waist roll guard, calf fullness, and flat/boot/heeled foot profiles", () => {
  const jcm = createJcmSolver(anatomySpec);

  const bareFoot = jcm.evaluateTorsoAndLegJcm({
    bodyRollRad: 0.25,
    stride: 0.8,
    kneeFlexNorm: 0.7,
    footwearId: "none",
  });
  assert.ok(bareFoot.waistVolumeGuardScale > 1.01);
  assert.ok(bareFoot.calfBulgeScale > 1.02);
  assert.equal(bareFoot.footProfile.legVMax, 1.0);
  assert.equal(bareFoot.footProfile.heelLiftPx, 0);

  const bootFoot = jcm.evaluateTorsoAndLegJcm({ footwearId: "gothic_boots" });
  assert.equal(bootFoot.footProfile.legVMax, 0.795);

  const heelFoot = jcm.evaluateTorsoAndLegJcm({ footwearId: "strap_heels" });
  assert.equal(heelFoot.footProfile.legVMax, 0.955);
  assert.ok(heelFoot.footProfile.heelLiftPx < -4, "Heeled Mary-Janes must apply subtle heel arch lift");
});

test("Body-Cut wardrobe occlusion plan hides underwear, tucks inner sleeves under outerwear, and reveals on cloth tear", () => {
  const wardrobe = createWardrobeController(wardrobeSpec);

  // Default `gothic_idol`: cropped_hoodie + biker_jacket + pleated_skirt + gothic_boots
  const planIdol = wardrobe.getOcclusionPlan({});
  assert.equal(planIdol.showUnderwearBra, false);
  assert.equal(planIdol.showUnderwearPanties, false);
  assert.equal(planIdol.tuckTopSleeves, true);
  assert.equal(planIdol.footProfile, "boot_enclosed");

  // Torn top dynamically un-occludes satin bra underneath!
  const planTorn = wardrobe.getOcclusionPlan({
    top: { tears: [{ u: 0.5, v: 0.5 }], maxTension: 0 },
  });
  assert.equal(planTorn.showUnderwearBra, true);
  assert.equal(planTorn.showUnderwearPanties, false);

  // `cozy_home`: cropped_hoodie under oversized_cardigan, barefoot flat stance
  wardrobe.applyPreset("cozy_home");
  const planCozy = wardrobe.getOcclusionPlan({});
  assert.equal(planCozy.tuckTopSleeves, true);
  assert.equal(planCozy.footProfile, "flat");

  // `street_casual` & `evening_crimson`: strap_heels (no outerwear -> sleeves not tucked, heeled foot profile)
  wardrobe.applyPreset("street_casual");
  const planStreet = wardrobe.getOcclusionPlan({});
  assert.equal(planStreet.tuckTopSleeves, false);
  assert.equal(planStreet.footProfile, "heeled");

  wardrobe.applyPreset("evening_crimson");
  const planCrimson = wardrobe.getOcclusionPlan({});
  assert.equal(planCrimson.tuckTopSleeves, false);
  assert.equal(planCrimson.footProfile, "heeled");

  // `base_lingerie`: bare top & bottom -> satin bra & panties visible
  wardrobe.applyPreset("base_lingerie");
  const planLingerie = wardrobe.getOcclusionPlan({});
  assert.equal(planLingerie.showUnderwearBra, true);
  assert.equal(planLingerie.showUnderwearPanties, true);
});

test("Russian character name across UI & Android offline bundle is Аи (never Ай as character name)", () => {
  const filesToCheck = [
    "preview/index.html",
    "preview/app.js",
    "platforms/android/app/src/main/assets/ai_studio/preview/index.html",
    "platforms/android/app/src/main/assets/ai_studio/preview/app.js",
    "docs/THIRD_PARTY_REFERENCES.md",
  ];
  for (const rel of filesToCheck) {
    const content = fs.readFileSync(path.join(repoRoot, rel), "utf8");
    assert.ok(content.includes("Аи"), `${rel} must contain character name Аи`);
    assert.ok(!/Живая Ай|модели Ай|арт Ай|тела Ай|Голос Ай|Я Ай!|анатомия Ай|"Ай"/u.test(content), `${rel} still contains old character name Ай`);
  }
});
