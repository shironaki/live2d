/**
 * WardrobeManager — True 3D Canonical Gothic-Rock Wardrobe & Lingerie System for Аи (`Ai`) v12.0.
 *
 * Manages 12 independent watertight (`OPAQUE`, `doubleSided`) 3D SkinnedMesh garments matching
 * `artwork/source/ai_character_sheet.png` & `artwork/source/ai_fullbody_concept.png`:
 *   - `top`       (`M_Ai_CropTop_3D` — off-shoulder crimson ribbed crop top exposing shoulders & midriff)
 *   - `jacket`    (`M_Ai_Jacket_3D` — open off-the-shoulder glossy black leather biker jacket with studs & zippers)
 *   - `skirt`     (`F00_001_01_Bottoms_01_CLOTH` + `M_Ai_BeltChain_3D` — black pleated mini-skirt + eyelet belt & heart chain)
 *   - `choker`    (`M_Ai_Choker_3D` — black leather neck choker + 3D silver O-ring)
 *   - `stockings` (`M_Ai_Stockings_3D` — sheer black nylon thigh-high stockings with skin translucency)
 *   - `garters`   (`M_Ai_Garters_3D` — asymmetric right-thigh leather garter + double silver-buckled straps)
 *   - `boots`     (`M_Ai_Boots_3D` — tall glossy black chunky platform lace-up combat boots with 6 buckles)
 *   - `bra`       (`M_Ai_Bra_3D` — flush black silk & floral lace sweetheart demi-bra)
 *   - `panties`   (`M_Ai_Panties_3D` — flush black silk & floral lace bikini brief)
 *   - `sleeves`   (`M_Ai_Sleeves_3D` — detachable gothic arm warmers)
 *   - `dress`     (`Ai_Gothic_Dress_3D.vrm` — off-shoulder crimson-velvet gothic evening dress)
 *   - `shoes`     (`F00_001_01_Shoes_01_CLOTH` — classic low black gothic loafers)
 */

import * as THREE from "../vendor/three.module.min.js";
import { VRMUtils } from "../vendor/three-vrm.module.min.js";

export const GARMENT_CATALOG_3D = {
  bra: { id: "bra", labelRu: "3D Бюстгальтер", category: "underwear", matName: "M_Ai_Bra_3D" },
  panties: { id: "panties", labelRu: "3D Трусики", category: "underwear", matName: "M_Ai_Panties_3D" },
  stockings: { id: "stockings", labelRu: "Полупрозрачные чулки", category: "legwear", matName: "M_Ai_Stockings_3D" },
  garters: { id: "garters", labelRu: "Кожаный гартер (прав.)", category: "legwear", matName: "M_Ai_Garters_3D" },
  top: { id: "top", labelRu: "Бордовый кроп-топ Аи", category: "upper", matName: "M_Ai_CropTop_3D" },
  jacket: { id: "jacket", labelRu: "Кожаная косуха", category: "outer", matName: "M_Ai_Jacket_3D" },
  sleeves: { id: "sleeves", labelRu: "Готические рукава", category: "outer", matName: "M_Ai_Sleeves_3D" },
  skirt: { id: "skirt", labelRu: "Мини-юбка + цепь ♡", category: "lower", matName: "F00_001_01_Bottoms_01_CLOTH" },
  dress: { id: "dress", labelRu: "Вечернее платье", category: "onepiece", externalVrm: true },
  choker: { id: "choker", labelRu: "Чокер с кольцом O-ring", category: "accessory", matName: "M_Ai_Choker_3D" },
  shoes: { id: "shoes", labelRu: "Чёрные лоферы", category: "footwear", matName: "F00_001_01_Shoes_01_CLOTH" },
  boots: { id: "boots", labelRu: "Высокие берцы на платформе", category: "footwear", matName: "M_Ai_Boots_3D" },
};

export const OUTFIT_PRESETS_3D = {
  gothic_canon: {
    labelRu: "Канон Аи — Готик-рок (косуха + кроп-топ + берцы)",
    items: ["bra", "panties", "stockings", "garters", "top", "jacket", "skirt", "choker", "boots"],
  },
  street_casual: {
    labelRu: "Кроп-топ и мини-юбка (без косухи)",
    items: ["bra", "panties", "stockings", "garters", "top", "skirt", "choker", "boots"],
  },
  gothic_jacket: {
    labelRu: "Косуха поверх кружевного белья",
    items: ["bra", "panties", "stockings", "garters", "jacket", "skirt", "choker", "boots"],
  },
  gothic_dress: {
    labelRu: "Вечернее готическое платье",
    items: ["bra", "panties", "stockings", "dress", "choker", "boots"],
  },
  lingerie_garter: {
    labelRu: "3D Шёлковое бельё, чулки и гартер",
    items: ["bra", "panties", "stockings", "garters", "choker"],
  },
  bra_panties: {
    labelRu: "3D Бюстгальтер и трусики (босиком)",
    items: ["bra", "panties"],
  },
  // Legacy / contract aliases mapped cleanly onto authentic 3D outfits of Аи
  academy: {
    labelRu: "Кроп-топ + юбка + лоферы",
    items: ["bra", "panties", "stockings", "top", "skirt", "choker", "shoes"],
  },
  academy_sleeves: {
    labelRu: "Кроп-топ с готическими рукавами",
    items: ["bra", "panties", "stockings", "garters", "top", "sleeves", "skirt", "choker", "boots"],
  },
  base_lingerie: {
    labelRu: "База тела (в 3D белье)",
    items: ["bra", "panties"],
  },
  cozy_home: {
    labelRu: "Домашний образ (кроп-топ + чулки)",
    items: ["bra", "panties", "stockings", "top", "choker"],
  },
  evening_crimson: {
    labelRu: "Вечерний бордо",
    items: ["bra", "panties", "stockings", "garters", "dress", "choker", "boots"],
  },
};

const SYNCED_HUMANOID_BONES = [
  "hips", "spine", "chest", "upperChest", "neck", "head",
  "leftShoulder", "leftUpperArm", "leftLowerArm", "leftHand",
  "rightShoulder", "rightUpperArm", "rightLowerArm", "rightHand",
  "leftUpperLeg", "leftLowerLeg", "leftFoot", "leftToes",
  "rightUpperLeg", "rightLowerLeg", "rightFoot", "rightToes",
];

function getMeshMaterialName(mesh) {
  if (!mesh?.material) return "";
  return (Array.isArray(mesh.material) ? mesh.material[0]?.name : mesh.material?.name) || "";
}

export class WardrobeManager {
  constructor(vrm, scene, loader, dressModuleUrl, collisionSolver = null) {
    this.vrm = vrm;
    this.scene = scene;
    this.loader = loader;
    this.dressModuleUrl = dressModuleUrl;
    this.collision = collisionSolver;

    this.meshesByMat = new Map();
    this.bareFeetMesh = null;
    this.bodySkinMesh = null;

    vrm.scene.traverse((obj) => {
      if (!obj.isMesh) return;
      if (obj.name === "Bodybaked") this.bodySkinMesh = obj;
      if (obj.name === "Bodybaked_1") this.bareFeetMesh = obj;
      const mn = getMeshMaterialName(obj);
      if (mn) {
        if (!this.meshesByMat.has(mn)) this.meshesByMat.set(mn, []);
        this.meshesByMat.get(mn).push(obj);
      }
    });

    this.dressVrm = null;
    this._dressLoadPromise = null;
    this.dressShoesMeshes = [];

    // Default to Аи's authentic Canonical Gothic-Rock outfit (`artwork/source/ai_fullbody_concept.png`)!
    this.equipped = new Set(OUTFIT_PRESETS_3D.gothic_canon.items);
    this.activePreset = "gothic_canon";

    this._refreshVisibilityAndColliders();
  }

  async ensureDressModuleLoaded() {
    if (this.dressVrm) return this.dressVrm;
    if (this._dressLoadPromise) return this._dressLoadPromise;

    this._dressLoadPromise = this.loader
      .loadAsync(this.dressModuleUrl)
      .then((gltf) => {
        const dvrm = gltf.userData.vrm;
        VRMUtils.rotateVRM0(dvrm);
        dvrm.scene.traverse((obj) => {
          if (obj.isMesh) {
            obj.frustumCulled = false;
            const mn = getMeshMaterialName(obj);
            if (mn.includes("Shoes")) {
              this.dressShoesMeshes.push(obj);
            }
          }
        });
        dvrm.scene.visible = false;
        if (this.scene) {
          this.scene.add(dvrm.scene);
        }
        this.dressVrm = dvrm;
        return dvrm;
      })
      .finally(() => {
        this._dressLoadPromise = null;
      });

    return this._dressLoadPromise;
  }

  /**
   * Equip or unequip an individual 3D garment item with smart compatibility:
   * NOTE: `top` (`M_Ai_CropTop_3D`) and `jacket` (`M_Ai_Jacket_3D` open biker jacket) ARE compatible
   * and worn together in Аи's canonical Gothic-Rock outfit!
   */
  async setItemEquipped(itemId, enabled) {
    if (!(itemId in GARMENT_CATALOG_3D)) return this.getState();

    if (enabled) {
      if (itemId === "dress") {
        await this.ensureDressModuleLoaded();
        this.equipped.delete("top");
        this.equipped.delete("skirt");
        this.equipped.delete("jacket");
        this.equipped.delete("sleeves");
      } else if (itemId === "top") {
        this.equipped.delete("dress");
      } else if (itemId === "jacket") {
        this.equipped.delete("dress");
        this.equipped.delete("sleeves");
      } else if (itemId === "sleeves") {
        this.equipped.delete("dress");
        this.equipped.delete("jacket");
      } else if (itemId === "skirt") {
        this.equipped.delete("dress");
      } else if (itemId === "shoes") {
        this.equipped.delete("boots");
      } else if (itemId === "boots") {
        this.equipped.delete("shoes");
      }
      this.equipped.add(itemId);
    } else {
      this.equipped.delete(itemId);
    }

    this.activePreset = this._detectMatchingPreset();
    this._refreshVisibilityAndColliders();
    return this.getState();
  }

  async toggleItem(itemId) {
    return this.setItemEquipped(itemId, !this.equipped.has(itemId));
  }

  isEquipped(itemId) {
    return this.equipped.has(itemId);
  }

  /**
   * Map a Three.js Mesh / Material name back to a toggleable `itemId` (for direct click-on-model toggling & pin tagging!).
   */
  resolveGarmentIdFromMesh(mesh) {
    const mn = getMeshMaterialName(mesh);
    if (!mn) return null;
    if (mn === "M_Ai_BeltChain_3D" || mn.includes("Bottoms")) return "skirt";
    if (mn === "M_Ai_CropTop_3D") return "top";
    if (mn === "M_Ai_Jacket_3D") return "jacket";
    if (mn === "M_Ai_Sleeves_3D") return "sleeves";
    if (mn === "M_Ai_Choker_3D") return "choker";
    if (mn === "M_Ai_Boots_3D") return "boots";
    if (mn.includes("Shoes")) return this.equipped.has("dress") ? "boots" : "shoes";
    if (mn === "M_Ai_Stockings_3D") return "stockings";
    if (mn === "M_Ai_Garters_3D") return "garters";
    if (mn === "M_Ai_Bra_3D") return "bra";
    if (mn === "M_Ai_Panties_3D") return "panties";
    if (mn.includes("Onepiece") || mn.includes("Tops_01")) return "dress";
    return null;
  }

  async applyPreset(presetId) {
    let resolved = presetId;
    if (presetId === "lingerie" || presetId === "crimson_garter" || presetId === "gothic_lace") {
      resolved = "lingerie_garter";
    } else if (presetId === "bare" || presetId === "bare_anatomy" || presetId === "white_lace") {
      resolved = "bra_panties";
    }
    const preset = OUTFIT_PRESETS_3D[resolved] || OUTFIT_PRESETS_3D.gothic_canon;
    if (preset.items.includes("dress")) {
      await this.ensureDressModuleLoaded();
    }
    this.equipped = new Set(preset.items);
    this.activePreset = resolved in OUTFIT_PRESETS_3D ? resolved : "gothic_canon";
    this._refreshVisibilityAndColliders();
    return this.getState();
  }

  _detectMatchingPreset() {
    for (const [pid, def] of Object.entries(OUTFIT_PRESETS_3D)) {
      if (def.items.length === this.equipped.size && def.items.every((i) => this.equipped.has(i))) {
        return pid;
      }
    }
    return "custom";
  }

  _refreshVisibilityAndColliders() {
    const hasDress = this.equipped.has("dress") && Boolean(this.dressVrm);
    const hasTop = this.equipped.has("top") && !hasDress;
    const hasJacket = this.equipped.has("jacket") && !hasDress;
    const hasSleeves = this.equipped.has("sleeves") && !hasDress;
    const hasSkirt = this.equipped.has("skirt") && !hasDress;
    const hasBra = this.equipped.has("bra");
    const hasPanties = this.equipped.has("panties");
    const hasStockings = this.equipped.has("stockings");
    const hasGarters = this.equipped.has("garters");
    const hasChoker = this.equipped.has("choker");
    const hasShoes = this.equipped.has("shoes");
    const hasBoots = this.equipped.has("boots");

    // Off-shoulder crimson crop top (`top`) & off-shoulder `dress` leave shoulders bare, so hide over-shoulder
    // `bra` straps when `top` or `dress` is worn; when `top` is taken off under open `jacket`, 3D Bra shines right through!
    const showBraMesh = hasBra && !hasTop && !hasDress;
    const showPantiesMesh = hasPanties && !hasDress;
    const showGartersMesh = hasGarters && !hasDress;
    const showStockingsMesh = hasStockings;

    const setMatVis = (matName, vis) => {
      const list = this.meshesByMat.get(matName);
      if (list) {
        for (const m of list) m.visible = Boolean(vis);
      }
    };

    // Permanently hide legacy generic schoolgirl sweater-vest & ribbon (`Sendagaya_Shino`)!
    setMatVis("F00_001_01_Tops_01_CLOTH", false);
    setMatVis("F00_001_01_AccessoryNeck_01_CLOTH", false);

    // Authentic 3D Wardrobe of Аи (`v12.0`)
    setMatVis("M_Ai_Bra_3D", showBraMesh);
    setMatVis("M_Ai_Panties_3D", showPantiesMesh);
    setMatVis("M_Ai_Stockings_3D", showStockingsMesh);
    setMatVis("M_Ai_Garters_3D", showGartersMesh);
    setMatVis("M_Ai_CropTop_3D", hasTop);
    setMatVis("M_Ai_Jacket_3D", hasJacket);
    setMatVis("M_Ai_Sleeves_3D", hasSleeves);
    setMatVis("F00_001_01_Bottoms_01_CLOTH", hasSkirt);
    setMatVis("M_Ai_BeltChain_3D", hasSkirt);
    setMatVis("M_Ai_Choker_3D", hasChoker);
    setMatVis("F00_001_01_Shoes_01_CLOTH", hasShoes && !hasDress);
    setMatVis("M_Ai_Boots_3D", hasBoots && !hasDress);

    // Seamless shared-vertex anatomical skin occlusion zones (`v12.3`):
    // When bare (`bra_panties`), 100% of skin zones stay visible with zero seam;
    // when covered by opaque garments, inner zones hide cleanly so 0.000% poke-through is possible in any pose!
    setMatVis("M_Ai_Skin_Shoulders_3D", !hasDress);
    setMatVis("M_Ai_Skin_Forearms_3D", !hasDress && !hasJacket && !hasSleeves);
    setMatVis("M_Ai_Skin_BustTorso_3D", !hasDress && !hasTop);
    setMatVis("M_Ai_Skin_Midriff_3D", !hasDress);
    setMatVis("M_Ai_Skin_Legs_3D", !hasStockings);
    setMatVis("M_Ai_Skin_Shins_3D", !hasStockings && !hasBoots);

    const hasSplitToes = this.meshesByMat.has("M_Ai_Skin_Toes_3D");
    if (hasSplitToes) {
      setMatVis("M_Ai_Skin_Toes_3D", !hasShoes && !hasBoots && !hasStockings);
    } else if (this.bareFeetMesh) {
      this.bareFeetMesh.visible = !hasShoes && !hasBoots && !hasStockings;
    }

    if (this.dressVrm) {
      this.dressVrm.scene.visible = hasDress;
      for (const sm of this.dressShoesMeshes) {
        sm.visible = hasDress && (hasShoes || hasBoots);
      }
    }

    if (this.collision) {
      this.collision.setEquippedSlots({
        bra: hasBra,
        panties: hasPanties,
        top: hasTop,
        skirt: hasSkirt,
        jacket: hasJacket,
        sleeves: hasSleeves,
        dress: hasDress,
        stockings: hasStockings,
        garters: hasGarters,
        choker: hasChoker,
        shoes: hasShoes,
        heels: hasBoots || (hasDress && (hasShoes || hasBoots)),
      });
    }
  }

  updateCompanionGarments(dt, proportions) {
    if (!this.dressVrm || !this.dressVrm.scene.visible || !this.vrm?.humanoid) return;

    const srcHum = this.vrm.humanoid;
    const dstHum = this.dressVrm.humanoid;
    const hipsSrc = srcHum.getNormalizedBoneNode("hips");
    const hipsDst = dstHum.getNormalizedBoneNode("hips");
    if (hipsSrc && hipsDst) {
      hipsDst.position.copy(hipsSrc.position);
    }
    for (const bName of SYNCED_HUMANOID_BONES) {
      const s = srcHum.getNormalizedBoneNode(bName);
      const d = dstHum.getNormalizedBoneNode(bName);
      if (s && d) d.quaternion.copy(s.quaternion);
    }

    if (proportions) {
      const { bustScale = 1, hipScale = 1, waistScale = 1, legScale = 1 } = proportions;
      const safeHip = Math.max(0.8, hipScale);
      const safeWaist = Math.max(0.8, waistScale);
      const setRawScale = (bName, sx, sy, sz) => {
        const rb = dstHum.getRawBoneNode(bName);
        if (rb) rb.scale.set(sx, sy, sz);
      };
      setRawScale("hips", safeHip, legScale, safeHip);
      setRawScale("spine", safeWaist / safeHip, 1.0 / Math.max(0.85, legScale), safeWaist / safeHip);
      setRawScale("chest", 1.0 / safeWaist, 1.0, 1.0 / safeWaist);
      setRawScale("leftUpperLeg", 1.0 / safeHip, 1.0, 1.0 / safeHip);
      setRawScale("rightUpperLeg", 1.0 / safeHip, 1.0, 1.0 / safeHip);

      this.dressVrm.scene.traverse((o) => {
        if (o.name === "J_Sec_L_Bust1" || o.name === "J_Sec_R_Bust1") {
          o.scale.setScalar(bustScale);
        }
      });
    }

    // Sync normalized -> raw humanoid FIRST, align world Hips BEFORE stepping dress SpringBones!
    dstHum.update();
    const rawHipsSrc = srcHum.getRawBoneNode("hips");
    const rawHipsDst = dstHum.getRawBoneNode("hips");
    if (rawHipsSrc && rawHipsDst && rawHipsDst.parent) {
      const targetWorld = new THREE.Vector3();
      rawHipsSrc.getWorldPosition(targetWorld);
      rawHipsDst.parent.worldToLocal(targetWorld);
      rawHipsDst.position.copy(targetWorld);
      rawHipsDst.updateMatrixWorld(true);
    }

    if (this.dressVrm.springBoneManager) {
      const steps = dt > 1 / 48 ? 2 : 1;
      const subDt = Math.min(dt / steps, 1 / 50);
      for (let s = 0; s < steps; s++) {
        this.dressVrm.springBoneManager.update(subDt);
      }
    } else {
      this.dressVrm.update(dt);
    }
  }

  getState() {
    return {
      activePreset: this.activePreset,
      equippedItems: Array.from(this.equipped),
    };
  }
}
