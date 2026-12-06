import test from "node:test";
import assert from "node:assert/strict";
import { WardrobeManager } from "../preview/character3d/wardrobe-manager.js";

const SKIN_MATERIALS = [
  "M_Ai_Skin_Shoulders_3D",
  "M_Ai_Skin_Forearms_3D",
  "M_Ai_Skin_BustTorso_3D",
  "M_Ai_Skin_Midriff_3D",
  "M_Ai_Skin_Legs_3D",
  "M_Ai_Skin_Shins_3D",
  "M_Ai_Skin_Toes_3D",
];

function buildManager() {
  const meshes = SKIN_MATERIALS.map((name) => ({
    isMesh: true,
    name: `mesh_${name}`,
    material: { name },
    visible: false,
  }));
  const bareFeet = {
    isMesh: true,
    name: "Bodybaked_1",
    material: { name: "F00_001_01_Body_00_SKIN" },
    visible: false,
  };
  const vrm = { scene: { traverse: (visit) => [...meshes, bareFeet].forEach(visit) } };
  const manager = new WardrobeManager(vrm, { add() {} }, {}, "", null);
  return { manager, meshes, bareFeet };
}

test("all body zones remain present under the independent dress layer", () => {
  const { manager, meshes, bareFeet } = buildManager();
  manager.equipped = new Set(["dress", "stockings", "boots"]);
  manager.dressVrm = { scene: { visible: false } };
  manager._refreshVisibilityAndColliders();

  assert.ok(meshes.every((mesh) => mesh.visible), "no skin zone may disappear under a dress outfit");
  assert.equal(bareFeet.visible, true);
  assert.equal(manager.dressVrm.scene.visible, true);
});

test("body zones remain present under jacket and arm-warmer layers", () => {
  const { manager, meshes, bareFeet } = buildManager();
  manager.equipped = new Set(["jacket", "sleeves", "stockings", "boots"]);
  manager._refreshVisibilityAndColliders();

  assert.ok(meshes.every((mesh) => mesh.visible), "outer garments must not toggle off the body");
  assert.equal(bareFeet.visible, true);
});
