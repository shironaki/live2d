/**
 * WardrobeManager — True 3D Modular Garment & Lingerie System for Аи (`Ai`) v11.0.
 *
 * Manages 12 independent real 3D SkinnedMesh garments (ZERO UV-painted underwear!):
 *   - `bra`       (`M_Ai_Bra_3D` — 2 cups, gore, 3D bow, wings, straps, back band, 3D clasp)
 *   - `panties`   (`M_Ai_Panties_3D` — waistband, 3D bow, front V-panel, sides, full 3D back)
 *   - `stockings` (`M_Ai_Stockings_3D` — thigh-high sheer 3D stockings + scalloped lace cuffs)
 *   - `garters`   (`M_Ai_Garters_3D` — 360° high-hip 3D satin belt + 4 straps + 4 silver clips)
 *   - `top`       (`F00_001_01_Tops_01_CLOTH` — crimson knit vest & blouse collar)
 *   - `skirt`     (`F00_001_01_Bottoms_01_CLOTH` — pleated mini-skirt with 10 spring chains)
 *   - `jacket`    (`M_Ai_Jacket_3D` — cropped gothic bolero jacket)
 *   - `sleeves`   (`M_Ai_Sleeves_3D` — long flared gothic sleeves with spring-bone cuffs)
 *   - `dress`     (`Ai_Gothic_Dress_3D.vrm` — off-shoulder crimson-velvet gothic evening dress)
 *   - `choker`    (`F00_001_01_AccessoryNeck_01_CLOTH` — crimson satin neck choker)
 *   - `shoes`     (`F00_001_01_Shoes_01_CLOTH` — gothic Mary-Jane loafers)
 *   - `boots`     (`M_Ai_Boots_3D` — gothic lace-up ankle boots / heels)
 */

import * as THREE from "../vendor/three.module.min.js";
import { VRMUtils } from "../vendor/three-vrm.module.min.js";

export const GARMENT_CATALOG_3D = {
  bra: { id: "bra", labelRu: "3D Бюстгальтер", category: "underwear", matName: "M_Ai_Bra_3D" },
  panties: { id: "panties", labelRu: "3D Трусики", category: "underwear", matName: "M_Ai_Panties_3D" },
  stockings: { id: "stockings", labelRu: "3D Чулки с кружевом", category: "legwear", matName: "M_Ai_Stockings_3D" },
  garters: { id: "garters", labelRu: "3D Пояс и подвязки", category: "legwear", matName: "M_Ai_Garters_3D" },
  top: { id: "top", labelRu: "Жилет и блузка", category: "upper", matName: "F00_001_01_Tops_01_CLOTH" },
  jacket: { id: "jacket", labelRu: "Готический жакет", category: "outer", matName: "M_Ai_Jacket_3D" },
  sleeves: { id: "sleeves", labelRu: "Длинные рукава", category: "outer", matName: "M_Ai_Sleeves_3D" },
  skirt: { id: "skirt", labelRu: "Плиссированная юбка", category: "lower", matName: "F00_001_01_Bottoms_01_CLOTH" },
  dress: { id: "dress", labelRu: "Вечернее платье", category: "onepiece", externalVrm: true },
  choker: { id: "choker", labelRu: "Чокер с лентой", category: "accessory", matName: "F00_001_01_AccessoryNeck_01_CLOTH" },
  shoes: { id: "shoes", labelRu: "Туфли Мэри-Джейн", category: "footwear", matName: "F00_001_01_Shoes_01_CLOTH" },
  boots: { id: "boots", labelRu: "Ботильоны на каблуке", category: "footwear", matName: "M_Ai_Boots_3D" },
};

export const OUTFIT_PRESETS_3D = {
  academy: {
    labelRu: "Академия (жилет + юбка + чулки)",
    items: ["bra", "panties", "stockings", "top", "skirt", "choker", "shoes"],
  },
  gothic_jacket: {
    labelRu: "Готический жакет и ботильоны",
    items: ["bra", "panties", "stockings", "garters", "jacket", "sleeves", "skirt", "choker", "boots"],
  },
  academy_sleeves: {
    labelRu: "Жилет с длинными рукавами",
    items: ["bra", "panties", "stockings", "top", "sleeves", "skirt", "choker", "shoes"],
  },
  gothic_dress: {
    labelRu: "Вечернее готическое платье",
    items: ["bra", "panties", "stockings", "dress", "choker", "boots"],
  },
  lingerie_garter: {
    labelRu: "3D Кружевное бельё, чулки и подвязки",
    items: ["bra", "panties", "stockings", "garters", "choker"],
  },
  bra_panties: {
    labelRu: "3D Бюстгальтер и трусики (босиком)",
    items: ["bra", "panties"],
  },
  // Canonical `model/wardrobe.json` preset contract mappings (100% real 3D garments)
  gothic_canon: {
    labelRu: "Готик-рок (канон)",
    items: ["bra", "panties", "stockings", "garters", "jacket", "sleeves", "skirt", "choker", "boots"],
  },
  base_lingerie: {
    labelRu: "База тела (в 3D белье)",
    items: ["bra", "panties"],
  },
  street_casual: {
    labelRu: "Городской стрит",
    items: ["bra", "panties", "stockings", "top", "skirt", "choker", "shoes"],
  },
  cozy_home: {
    labelRu: "Домашний уют",
    items: ["bra", "panties", "sleeves", "top"],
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

    // Map material name -> Mesh[] + capture bare feet (`Bodybaked_1`) & torso skin (`Bodybaked`)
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

    // Companion Evening Dress VRM module (lazy-loaded on first equip)
    this.dressVrm = null;
    this._dressLoadPromise = null;
    this.dressShoesMeshes = [];

    // Equipped state set (defaults to signature Academy outfit with real 3D Bra, Panties & Stockings!)
    this.equipped = new Set(OUTFIT_PRESETS_3D.academy.items);
    this.activePreset = "academy";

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
   * Equip or unequip an individual 3D garment item with smart mutual-exclusion compatibility!
   */
  async setItemEquipped(itemId, enabled) {
    if (!(itemId in GARMENT_CATALOG_3D)) return this.getState();

    if (enabled) {
      if (itemId === "dress") {
        await this.ensureDressModuleLoaded();
        // Evening dress replaces separate upper/lower bodice pieces (`top`, `skirt`, `jacket`, `sleeves`)
        this.equipped.delete("top");
        this.equipped.delete("skirt");
        this.equipped.delete("jacket");
        this.equipped.delete("sleeves");
      } else if (itemId === "top") {
        this.equipped.delete("dress");
        this.equipped.delete("jacket");
      } else if (itemId === "jacket") {
        this.equipped.delete("dress");
        this.equipped.delete("top");
      } else if (itemId === "skirt") {
        this.equipped.delete("dress");
      } else if (itemId === "sleeves") {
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

  async applyPreset(presetId) {
    // Support legacy v10.0 preset aliases cleanly too (`lingerie` -> `lingerie_garter`, `bare` -> `bra_panties`)
    let resolved = presetId;
    if (presetId === "lingerie" || presetId === "crimson_garter" || presetId === "gothic_lace") {
      resolved = "lingerie_garter";
    } else if (presetId === "bare" || presetId === "bare_anatomy" || presetId === "white_lace") {
      resolved = "bra_panties";
    }
    const preset = OUTFIT_PRESETS_3D[resolved] || OUTFIT_PRESETS_3D.academy;
    if (preset.items.includes("dress")) {
      await this.ensureDressModuleLoaded();
    }
    this.equipped = new Set(preset.items);
    this.activePreset = resolved in OUTFIT_PRESETS_3D ? resolved : "academy";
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

  /**
   * Apply visibility across all 12 3D garment modules + body occlusion rules so inner layers
   * never poke through tight outer garments while immediately revealing real 3D underwear when
   * outer layers are removed!
   */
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

    // Smart body/under-layer occlusion:
    // - `bra` is visible whenever neither opaque `top` nor `dress` covers the entire torso,
    //   OR under open-front/cropped `jacket`? No: `jacket` is buttoned in front, so occluding `bra`
    //   when `top` or `jacket` or `dress` is active guarantees zero shoulder-strap poke-through,
    //   and unequipping `top`/`jacket`/`dress` immediately reveals the full 3D Bra!
    const showBraMesh = hasBra && !hasTop && !hasJacket && !hasDress;
    // - `panties` stay visible in 3D under `skirt` (skirt has +2.8mm clearance & lifts dynamically in spins/jumps!),
    //   occluded only under full-length fitted `dress`.
    const showPantiesMesh = hasPanties && !hasDress;
    // - `garters` stay visible in lingerie/skirt looks (`Bottoms_01` has +2.8mm clearance!), occluded under `dress`.
    const showGartersMesh = hasGarters && !hasDress;
    const showStockingsMesh = hasStockings;

    const setMatVis = (matName, vis) => {
      const list = this.meshesByMat.get(matName);
      if (list) {
        for (const m of list) m.visible = Boolean(vis);
      }
    };

    setMatVis("M_Ai_Bra_3D", showBraMesh);
    setMatVis("M_Ai_Panties_3D", showPantiesMesh);
    setMatVis("M_Ai_Stockings_3D", showStockingsMesh);
    setMatVis("M_Ai_Garters_3D", showGartersMesh);
    setMatVis("F00_001_01_Tops_01_CLOTH", hasTop);
    setMatVis("M_Ai_Jacket_3D", hasJacket);
    setMatVis("M_Ai_Sleeves_3D", hasSleeves);
    setMatVis("F00_001_01_Bottoms_01_CLOTH", hasSkirt);
    setMatVis("F00_001_01_AccessoryNeck_01_CLOTH", hasChoker);
    setMatVis("F00_001_01_Shoes_01_CLOTH", hasShoes && !hasDress);
    setMatVis("M_Ai_Boots_3D", hasBoots && !hasDress);

    // Anatomical skin sub-meshes (`v11.1`):
    // 1. Mid-arm skin (`M_Ai_Skin_Arms_3D`: `0.180 < |X| < 0.495`) hidden ONLY under opaque long sleeves (`sleeves` or `dress`),
    //    keeping shoulders (`|X| <= 0.180`), wrists (`|X| >= 0.495`), and hands (`Bodybaked_2`) 100% visible!
    setMatVis("M_Ai_Skin_Arms_3D", !hasSleeves && !hasDress);

    // 2. Ankles & upper instep (`Bodybaked_1`: `Y >= 0.056m`) NEVER disappear — even in shoes, boots, or barefoot dress!
    //    Forefoot & toes (`M_Ai_Skin_Toes_3D`: `Y < 0.056m`) tuck cleanly inside shoes, boots, or closed-toe stockings,
    //    and stay 100% visible whenever barefoot (including barefoot `Вечернее платье`!).
    const hasSplitToes = this.meshesByMat.has("M_Ai_Skin_Toes_3D");
    if (hasSplitToes) {
      if (this.bareFeetMesh) this.bareFeetMesh.visible = true;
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

    // Sync exact outer garment thickness into the unified CollisionContactSolver!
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

  /**
   * Synchronize companion `dressVrm` skeleton + proportion scales + spring physics each frame when active.
   */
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

    // Apply identical raw-bone proportion scales as `IkFkSolver._applyProportionsToRawSkeleton`!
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

    this.dressVrm.update(dt);

    // Lock raw `hips` world translation of companion dress 1:1 to Ai's raw `hips` world translation (fixes squat/sit drift!)
    const rawHipsSrc = srcHum.getRawBoneNode("hips");
    const rawHipsDst = dstHum.getRawBoneNode("hips");
    if (rawHipsSrc && rawHipsDst && rawHipsDst.parent) {
      const targetWorld = new THREE.Vector3();
      rawHipsSrc.getWorldPosition(targetWorld);
      rawHipsDst.parent.worldToLocal(targetWorld);
      rawHipsDst.position.copy(targetWorld);
      rawHipsDst.updateMatrixWorld(true);
    }
  }

  getState() {
    return {
      activePreset: this.activePreset,
      equippedItems: Array.from(this.equipped),
    };
  }
}
