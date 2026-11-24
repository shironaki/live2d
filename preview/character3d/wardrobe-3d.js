import * as THREE from "../vendor/three.module.min.js";
import {
  clamp,
  lerp,
  smoothstep,
  evalTorsoPoint,
  computeTorsoSkinWeights,
  evalLegPoint,
  computeLegSkinWeights,
  evalArmPoint,
  computeArmSkinWeights,
  packTop4Weights,
  getAnimeToonGradient,
  buildParametricSkinnedGeometry,
  mergeSkinnedGeometries,
} from "./body-math.js";
import { createBoundSkinnedMesh, createAnimeOutlineMaterial } from "./anatomy-meshes.js";

/**
 * True 360° Body-Conforming 3D Wardrobe, Sculpted Volumetric Hairstyles, and Interactive 3D Cloth Tearing.
 *
 * Every garment is generated over Ai's exact analytical 3D body surface (`body-math.js`)
 * with shared 59-bone skinning weights, real 3D fabric thickness, straps, collars, pleats,
 * hoods, lapels, and per-garment UV alpha-tear + 3D vertex stretch/curl!
 */

const TEARABLE_SLOTS = new Set(["top", "bottom", "outerwear", "legwear"]);

export class Wardrobe3DManager {
  constructor(rig, options = {}) {
    this.rig = rig;
    this.toonGradient = getAnimeToonGradient();
    this.createCanvas =
      options.createCanvas ||
      ((w, h) => {
        if (typeof document !== "undefined") {
          const c = document.createElement("canvas");
          c.width = w;
          c.height = h;
          return c;
        }
        return null;
      });

    this.group = new THREE.Group();
    this.group.name = "Wardrobe3DGroup";

    this.slotGroups = {};
    this.builtCache = {}; // `${slot}:${itemId}` -> record
    this.activeEquipped = {
      underwear: "classic_black",
      top: "burgundy_offshoulder",
      bottom: "pleated_miniskirt",
      outerwear: "none",
      legwear: "sheer_stockings_garter",
      footwear: "gothic_boots",
      choker: "ring_choker",
      hairStyle: "full_bangs",
    };

    for (const slot of Object.keys(this.activeEquipped)) {
      const sg = new THREE.Group();
      sg.name = `Slot_${slot}`;
      this.slotGroups[slot] = sg;
      this.group.add(sg);
    }

    this.xrayEnabled = false;
    this.applyEquipped(this.activeEquipped);
  }

  applyEquipped(equipped = {}) {
    for (const slot of Object.keys(this.slotGroups)) {
      const nextId = equipped[slot] || (slot === "underwear" ? "classic_black" : slot === "hairStyle" ? "full_bangs" : "none");
      this.activeEquipped[slot] = nextId;
      const sg = this.slotGroups[slot];
      sg.clear();
      if (nextId === "none") continue;

      const key = `${slot}:${nextId}`;
      if (!this.builtCache[key]) {
        this.builtCache[key] = this._buildItemRecord(slot, nextId);
      }
      const rec = this.builtCache[key];
      if (rec) {
        this._applyXRayToRecord(rec, this.xrayEnabled);
        sg.add(rec.root);
      }
    }
  }

  setXRayMode(enabled) {
    this.xrayEnabled = enabled;
    for (const rec of Object.values(this.builtCache)) {
      if (rec) this._applyXRayToRecord(rec, enabled);
    }
  }

  _applyXRayToRecord(rec, enabled) {
    for (const m of rec.meshes) {
      const baseOp = m.userData.baseOpacity !== undefined ? m.userData.baseOpacity : 1.0;
      m.material.transparent = enabled || baseOp < 0.99 || Boolean(m.material.alphaMap);
      m.material.opacity = enabled ? Math.min(baseOp, 0.26) : baseOp;
      m.material.depthWrite = !enabled && baseOp >= 0.95;
    }
    for (const om of rec.outlines) {
      om.visible = !enabled;
    }
  }

  /**
   * Return array of currently visible tearable 3D SkinnedMeshes for Raycaster hit-testing.
   */
  getTearableMeshes() {
    const out = [];
    for (const slot of TEARABLE_SLOTS) {
      const id = this.activeEquipped[slot];
      if (!id || id === "none") continue;
      const rec = this.builtCache[`${slot}:${id}`];
      if (rec) {
        for (const m of rec.meshes) {
          if (m.visible) out.push(m);
        }
      }
    }
    return out;
  }

  /**
   * Stretch a 3D garment mesh around local hit point along world pullDelta.
   */
  stretchGarmentAt(mesh, localPoint, worldDelta, radius = 0.085) {
    const ud = mesh.userData;
    if (!ud || !ud.basePositions) return;
    const posAttr = mesh.geometry.getAttribute("position");
    const arr = posAttr.array;
    const base = ud.basePositions;
    const tearCurl = ud.tearCurlOffsets;
    const rSq = radius * radius;
    const dxMax = clamp(worldDelta.x, -0.055, 0.055);
    const dyMax = clamp(worldDelta.y, -0.055, 0.055);
    const dzMax = clamp(worldDelta.z, -0.055, 0.055);

    for (let i = 0, n = posAttr.count; i < n; i++) {
      const bx = base[i * 3 + 0] + tearCurl[i * 3 + 0];
      const by = base[i * 3 + 1] + tearCurl[i * 3 + 1];
      const bz = base[i * 3 + 2] + tearCurl[i * 3 + 2];
      const d2 = (bx - localPoint.x) ** 2 + (by - localPoint.y) ** 2 + (bz - localPoint.z) ** 2;
      if (d2 < rSq) {
        const w = Math.exp(-d2 / (2 * (radius * 0.48) ** 2));
        arr[i * 3 + 0] = bx + dxMax * w;
        arr[i * 3 + 1] = by + dyMax * w;
        arr[i * 3 + 2] = bz + dzMax * w;
      } else {
        arr[i * 3 + 0] = bx;
        arr[i * 3 + 1] = by;
        arr[i * 3 + 2] = bz;
      }
    }
    posAttr.needsUpdate = true;
  }

  /**
   * Release elastic grab stretch back to torn/curled equilibrium.
   */
  releaseStretch(mesh) {
    if (!mesh || !mesh.userData || !mesh.userData.basePositions) return;
    const posAttr = mesh.geometry.getAttribute("position");
    const arr = posAttr.array;
    const base = mesh.userData.basePositions;
    const curl = mesh.userData.tearCurlOffsets;
    for (let i = 0; i < arr.length; i++) {
      arr[i] = base[i] + curl[i];
    }
    posAttr.needsUpdate = true;
  }

  /**
   * Carve a ragged progressive 3D fabric tear at UV + curl surrounding fabric edges outward in 3D!
   */
  tearGarmentAt(mesh, uv, localPoint, pullDir = null, strength = 1.0) {
    const ud = mesh.userData;
    if (!ud || !ud.tearCtx || !uv) return { torn: false, damage: 0 };

    const ctx = ud.tearCtx;
    const W = ud.tearCanvas.width;
    const H = ud.tearCanvas.height;
    const cx = uv.x * W;
    const cy = (1 - uv.y) * H;
    const baseR = (10 + 13 * clamp(strength, 0.3, 1.8)) * (W / 256);

    // Paint jagged anime fiber tear in alphaMap (black = transparent hole, grey = frayed threads!)
    ctx.save();
    const angle = pullDir ? Math.atan2(-pullDir.y, pullDir.x) : Math.random() * Math.PI;
    ctx.translate(cx, cy);
    ctx.rotate(angle);

    // Outer frayed thread halo
    ctx.fillStyle = "rgb(120, 120, 120)";
    this._traceJaggedTearPolygon(ctx, baseR * 1.28, baseR * 0.62, 16);
    ctx.fill();

    // Crisp ragged through-hole revealing 3D skin/lingerie beneath!
    ctx.fillStyle = "rgb(0, 0, 0)";
    this._traceJaggedTearPolygon(ctx, baseR * 1.04, baseR * 0.44, 14);
    ctx.fill();
    ctx.restore();

    if (ud.tearTexture) {
      ud.tearTexture.needsUpdate = true;
    }

    // Curl 3D fabric edge flaps slightly outward along normals around the tear border!
    if (localPoint && ud.basePositions && ud.tearCurlOffsets) {
      const normAttr = mesh.geometry.getAttribute("normal");
      const posAttr = mesh.geometry.getAttribute("position");
      const base = ud.basePositions;
      const curl = ud.tearCurlOffsets;
      const nArr = normAttr.array;
      const pArr = posAttr.array;

      for (let i = 0, n = posAttr.count; i < n; i++) {
        const bx = base[i * 3 + 0];
        const by = base[i * 3 + 1];
        const bz = base[i * 3 + 2];
        const dist = Math.hypot(bx - localPoint.x, by - localPoint.y, bz - localPoint.z);
        if (dist > 0.012 && dist < 0.062) {
          const flap = Math.exp(-(((dist - 0.032) / 0.014) ** 2)) * 0.0038 * strength;
          curl[i * 3 + 0] = clamp(curl[i * 3 + 0] + nArr[i * 3 + 0] * flap, -0.012, 0.012);
          curl[i * 3 + 1] = clamp(curl[i * 3 + 1] + nArr[i * 3 + 1] * flap - flap * 0.35, -0.014, 0.012);
          curl[i * 3 + 2] = clamp(curl[i * 3 + 2] + nArr[i * 3 + 2] * flap, -0.012, 0.012);
        }
        pArr[i * 3 + 0] = bx + curl[i * 3 + 0];
        pArr[i * 3 + 1] = by + curl[i * 3 + 1];
        pArr[i * 3 + 2] = bz + curl[i * 3 + 2];
      }
      posAttr.needsUpdate = true;
    }

    ud.tearCount = (ud.tearCount || 0) + 1;
    ud.damageRatio = clamp((ud.damageRatio || 0) + 0.14 * strength, 0, 1);
    return {
      torn: true,
      slot: ud.slot,
      itemId: ud.itemId,
      tearCount: ud.tearCount,
      damage: ud.damageRatio,
    };
  }

  repairAll() {
    for (const rec of Object.values(this.builtCache)) {
      if (!rec) continue;
      for (const m of rec.meshes) {
        const ud = m.userData;
        if (ud && ud.tearCtx) {
          ud.tearCtx.fillStyle = "#ffffff";
          ud.tearCtx.fillRect(0, 0, ud.tearCanvas.width, ud.tearCanvas.height);
          if (ud.tearTexture) ud.tearTexture.needsUpdate = true;
          ud.tearCount = 0;
          ud.damageRatio = 0;
        }
        if (ud && ud.tearCurlOffsets && ud.basePositions) {
          ud.tearCurlOffsets.fill(0);
          const posAttr = m.geometry.getAttribute("position");
          posAttr.array.set(ud.basePositions);
          posAttr.needsUpdate = true;
        }
      }
    }
  }

  getDamageSummary() {
    const summary = {};
    for (const slot of TEARABLE_SLOTS) {
      const id = this.activeEquipped[slot];
      const rec = id && id !== "none" ? this.builtCache[`${slot}:${id}`] : null;
      let maxDmg = 0;
      if (rec) {
        for (const m of rec.meshes) {
          maxDmg = Math.max(maxDmg, (m.userData && m.userData.damageRatio) || 0);
        }
      }
      summary[slot] = maxDmg;
    }
    return summary;
  }

  _traceJaggedTearPolygon(ctx, rx, ry, spikes) {
    ctx.beginPath();
    for (let i = 0; i < spikes; i++) {
      const a = (i / spikes) * Math.PI * 2;
      const jitter = i % 2 === 0 ? 1.0 : 0.56 + ((i * 37) % 19) / 65;
      const x = Math.cos(a) * rx * jitter;
      const y = Math.sin(a) * ry * jitter;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
  }

  _makeGarmentMesh(slot, itemId, name, geom, colorHex, opts = {}) {
    const tearable = TEARABLE_SLOTS.has(slot) && opts.tearable !== false;
    let tearCanvas = null;
    let tearCtx = null;
    let tearTexture = null;

    if (tearable) {
      tearCanvas = this.createCanvas(256, 256);
      if (tearCanvas) {
        tearCtx = tearCanvas.getContext("2d");
        tearCtx.fillStyle = "#ffffff";
        tearCtx.fillRect(0, 0, 256, 256);
        tearTexture = new THREE.CanvasTexture(tearCanvas);
        tearTexture.minFilter = THREE.LinearFilter;
        tearTexture.magFilter = THREE.LinearFilter;
        tearTexture.generateMipmaps = false;
      }
    }

    const baseOpacity = opts.opacity !== undefined ? opts.opacity : 1.0;
    const mat = new THREE.MeshToonMaterial({
      color: colorHex,
      gradientMap: this.toonGradient,
      vertexColors: Boolean(geom.getAttribute("color")),
      side: opts.doubleSided !== false ? THREE.DoubleSide : THREE.FrontSide,
      transparent: baseOpacity < 0.99 || Boolean(tearTexture),
      opacity: baseOpacity,
      alphaMap: tearTexture || null,
      alphaTest: tearTexture ? 0.35 : 0.0,
    });

    const mesh = createBoundSkinnedMesh(name, geom, mat, this.rig);
    const posArr = geom.getAttribute("position").array;
    mesh.userData = {
      slot,
      itemId,
      baseOpacity,
      tearCanvas,
      tearCtx,
      tearTexture,
      basePositions: new Float32Array(posArr),
      tearCurlOffsets: new Float32Array(posArr.length),
      tearCount: 0,
      damageRatio: 0,
    };

    let outline = null;
    if (opts.outline !== false && baseOpacity > 0.85) {
      const outMat = createAnimeOutlineMaterial(opts.outlineColor || 0x1a1018, opts.outlineWidth || 0.0014);
      if (tearTexture) {
        outMat.alphaMap = tearTexture;
        outMat.alphaTest = 0.35;
      }
      outline = createBoundSkinnedMesh(`${name}_Outline`, geom, outMat, this.rig, true);
    }

    return { mesh, outline };
  }

  _buildItemRecord(slot, itemId) {
    const root = new THREE.Group();
    root.name = `Item_${slot}_${itemId}`;
    const meshes = [];
    const outlines = [];
    const addPart = (part) => {
      root.add(part.mesh);
      meshes.push(part.mesh);
      if (part.outline) {
        root.add(part.outline);
        outlines.push(part.outline);
      }
    };

    if (slot === "hairStyle") {
      this._buildHairStyle3D(itemId, addPart);
    } else if (slot === "underwear") {
      this._buildUnderwear3D(itemId, addPart);
    } else if (slot === "choker") {
      this._buildChoker3D(itemId, addPart);
    } else if (slot === "legwear") {
      this._buildLegwear3D(itemId, addPart);
    } else if (slot === "bottom") {
      this._buildBottom3D(itemId, addPart);
    } else if (slot === "top") {
      this._buildTop3D(itemId, addPart);
    } else if (slot === "outerwear") {
      this._buildOuterwear3D(itemId, addPart);
    } else if (slot === "footwear") {
      this._buildFootwear3D(itemId, addPart);
    }

    return { root, meshes, outlines };
  }

  // ============================================================================
  // 1. SCULPTED 360° VOLUMETRIC 3D HAIRSTYLES (`full_bangs`, `open_forehead`, `short_bob`)
  // ============================================================================
  _buildHairStyle3D(styleId, addPart) {
    const bi = this.rig.boneIndex;
    const isBob = styleId === "short_bob";
    const isOpen = styleId === "open_forehead";

    // A. Upper-Back Skull Hair Dome (`y = 1.462 .. 1.666`, leaves front face open!)
    const domeGeom = buildParametricSkinnedGeometry({
      uSteps: 56,
      vSteps: 32,
      closedU: true,
      flipWinding: false,
      evalVertex: (u, v) => {
        const theta = u <= 0.5 ? u * Math.PI * 2 : (u - 1) * Math.PI * 2;
        const nx = Math.sin(theta);
        const nz = Math.cos(theta);

        // Front hairline arch: stays high above forehead (`v >= 0.62` on +Z) while wrapping down nape (`v = 0` on -Z)!
        const frontFactor = smoothstep(-0.15, 0.65, nz);
        const minPolar = lerp(0.14 * Math.PI, 0.64 * Math.PI, frontFactor);
        const polar = lerp(minPolar, Math.PI, v);

        const sinP = Math.sin(polar);
        const cosP = -Math.cos(polar);

        const y = 1.549 + 0.117 * cosP;
        const rx = 0.095 * Math.pow(sinP, 0.80);
        const rz = (nz >= 0 ? 0.098 : 0.106) * Math.pow(sinP, 0.80);

        // Anime Angel-Halo Specular Band around y ≈ 1.602!
        const halo = Math.exp(-(((y - 1.602) / 0.011) ** 2)) * (0.65 + 0.35 * Math.sin(theta * 5));
        const col = [
          lerp(0.12, 0.42, halo),
          lerp(0.08, 0.20, halo),
          lerp(0.15, 0.38, halo),
        ];

        return {
          pos: [rx * nx, y, rz * nz],
          uv: [u, v],
          skin: packTop4Weights([[bi.Head, 1.0]]),
          color: col,
        };
      },
    });

    // B. Sculpted 3D Tapered Hair Locks Helper
    const makeLock = (pts, rRoot, rMid, rTip, weightsFn) =>
      this._buildHairRibbonTube(pts, rRoot, rMid, rTip, weightsFn);

    const lockGeoms = [domeGeom];
    const headOnly = () => packTop4Weights([[bi.Head, 1.0]]);

    // Front Fringe Locks (`full_bangs` vs `open_forehead` vs `short_bob`)
    const bangAngles = isOpen
      ? [-0.58, -0.44, -0.31, 0.31, 0.44, 0.58] // Swept parted curtain bangs exposing center forehead!
      : [-0.54, -0.37, -0.20, -0.04, 0.12, 0.30, 0.49]; // Lush feathered full anime fringe!

    for (let k = 0; k < bangAngles.length; k++) {
      const ang = bangAngles[k];
      const sideCurve = isOpen ? Math.sign(ang) * 0.018 : (k % 2 === 0 ? 0.004 : -0.004);
      const lenDrop = isOpen ? 0.125 : 0.112 - Math.abs(ang) * 0.025;
      const sx = Math.sin(ang);
      const cz = Math.cos(ang);
      lockGeoms.push(
        makeLock(
          [
            [0.042 * sx, 1.648, 0.062 * cz],
            [0.078 * sx, 1.602, 0.096 * cz],
            [0.086 * sx + sideCurve * 0.5, 1.548, 0.101 * cz],
            [0.084 * sx + sideCurve, 1.648 - lenDrop, 0.095 * cz],
          ],
          0.015,
          0.016,
          0.0025,
          headOnly
        )
      );
    }

    // Framing Cheek / Side Locks (weighted to `HairSideL` & `HairSideR` physics!)
    for (const side of [+1, -1]) {
      const sideBone = side > 0 ? bi.HairSideL : bi.HairSideR;
      const endY = isBob ? 1.405 : 1.265;
      const inwardCurl = isBob ? -0.018 : 0.008;
      lockGeoms.push(
        makeLock(
          [
            [side * 0.068, 1.635, 0.040],
            [side * 0.096, 1.545, 0.038],
            [side * 0.098, lerp(1.545, endY, 0.58), 0.042],
            [side * (0.088 + inwardCurl), endY, 0.048],
          ],
          0.018,
          0.020,
          0.0035,
          (v) => {
            const wPhys = smoothstep(0.22, 0.85, v);
            return packTop4Weights([
              [bi.Head, 1 - wPhys],
              [sideBone, wPhys],
            ]);
          }
        )
      );
      // Secondary temple lock just in front of the ear
      lockGeoms.push(
        makeLock(
          [
            [side * 0.082, 1.610, 0.012],
            [side * 0.102, 1.520, 0.014],
            [side * 0.100, isBob ? 1.415 : 1.335, 0.020],
            [side * (isBob ? 0.078 : 0.092), isBob ? 1.385 : 1.295, 0.026],
          ],
          0.016,
          0.017,
          0.003,
          (v) => {
            const wPhys = smoothstep(0.25, 0.90, v);
            return packTop4Weights([
              [bi.Head, 1 - wPhys],
              [sideBone, wPhys],
            ]);
          }
        )
      );
    }

    // Lush 13-Strand 3D Back Hair Cascade (`HairBack1 -> HairBack2 -> HairBack3` spring chain!)
    const backCount = 13;
    for (let i = 0; i < backCount; i++) {
      const frac = i / (backCount - 1) - 0.5; // -0.5 .. +0.5 across back arc
      const theta = Math.PI + frac * 1.82; // wraps smoothly from right temple around -Z back to left temple!
      const sx = Math.sin(theta);
      const cz = Math.cos(theta); // negative on back!

      if (isBob) {
        // Chic rounded chin/nape bob curving neatly inward around neck (`y = 1.385`)
        lockGeoms.push(
          makeLock(
            [
              [0.065 * sx, 1.625, 0.070 * cz],
              [0.102 * sx, 1.535, 0.108 * cz],
              [0.104 * sx, 1.448, 0.106 * cz],
              [0.078 * sx, 1.382, 0.078 * cz],
            ],
            0.022,
            0.025,
            0.006,
            (v) => {
              const w1 = smoothstep(0.35, 0.95, v) * 0.65;
              return packTop4Weights([
                [bi.Head, 1 - w1],
                [bi.HairBack1, w1],
              ]);
            }
          )
        );
      } else {
        // Long flowing gothic anime hair cascading gracefully behind shoulders & spine down to waist (`y = 0.95`)!
        const tipWave = (i % 2 === 0 ? 1 : -1) * 0.012;
        const lenVar = (1 - Math.abs(frac) * 0.32) * 0.66;
        const yEnd = 1.60 - lenVar; // ~0.94 at center back, ~1.07 at outer sides!
        lockGeoms.push(
          makeLock(
            [
              [0.068 * sx, 1.625, 0.072 * cz],
              [0.106 * sx, 1.505, 0.114 * cz - 0.008],
              [0.135 * sx, lerp(1.48, yEnd, 0.48), 0.118 * cz - 0.026], // clears upper back & jacket cleanly!
              [0.142 * sx + tipWave, yEnd, 0.108 * cz - 0.032],
            ],
            0.022,
            0.027,
            0.004,
            (v) => {
              if (v < 0.25) {
                const s = smoothstep(0, 0.25, v);
                return packTop4Weights([
                  [bi.Head, 1 - s],
                  [bi.HairBack1, s],
                ]);
              } else if (v < 0.62) {
                const s = smoothstep(0.25, 0.62, v);
                return packTop4Weights([
                  [bi.HairBack1, 1 - s],
                  [bi.HairBack2, s],
                ]);
              } else {
                const s = smoothstep(0.62, 1.0, v);
                return packTop4Weights([
                  [bi.HairBack2, 1 - s],
                  [bi.HairBack3, s],
                ]);
              }
            }
          )
        );
      }
    }

    // Signature Lively `Ahoge` Cowlick on Crown!
    lockGeoms.push(
      makeLock(
        [
          [0.005, 1.652, 0.012],
          [0.018, 1.695, 0.024],
          [0.004, 1.722, 0.018],
          [-0.016, 1.708, 0.010],
        ],
        0.0075,
        0.0065,
        0.0018,
        (v) => {
          const wA = smoothstep(0.1, 0.7, v);
          return packTop4Weights([
            [bi.Head, 1 - wA],
            [bi.HairAhoge, wA],
          ]);
        }
      )
    );

    const fullHairGeom = mergeSkinnedGeometries(lockGeoms);
    addPart(
      this._makeGarmentMesh("hairStyle", styleId, `Hair_${styleId}`, fullHairGeom, 0xffffff, {
        tearable: false,
        doubleSided: false,
        outlineColor: 0x0e0812,
        outlineWidth: 0.0016,
      })
    );
  }

  _buildHairRibbonTube(ctrlPts, rRoot, rMid, rTip, weightsFn) {
    const curve = new THREE.CatmullRomCurve3(ctrlPts.map((p) => new THREE.Vector3(...p)));
    return buildParametricSkinnedGeometry({
      uSteps: 10,
      vSteps: 14,
      closedU: true,
      flipWinding: false,
      evalVertex: (u, v) => {
        const phi = u * Math.PI * 2;
        const pt = curve.getPoint(v);
        const tan = curve.getTangent(v).normalize();
        // Orthonormal frame around hair strand tangent
        const ref = Math.abs(tan.y) > 0.92 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0);
        const b1 = new THREE.Vector3().crossVectors(tan, ref).normalize();
        const b2 = new THREE.Vector3().crossVectors(b1, tan).normalize(); // Note: b1 x b2 = -tan? Wait:
        // Check right-handedness: b2 = tan x b1 -> b2 x tan = +b1 (OUTWARD!!)!
        const b2Right = new THREE.Vector3().crossVectors(tan, b1).normalize();

        const rBase = v < 0.5 ? lerp(rRoot, rMid, v * 2) : lerp(rMid, rTip, (v - 0.5) * 2);
        // Slightly flattened anime ribbon cross-section (`1.18x` wide, `0.62x` thick) for crisp sculpted anime locks!
        const pos = pt
          .clone()
          .addScaledVector(b1, rBase * 1.15 * Math.cos(phi))
          .addScaledVector(b2Right, rBase * 0.62 * Math.sin(phi));

        // Anime hair sheen band + tip plum gradient
        const halo = Math.exp(-(((pos.y - 1.60) / 0.016) ** 2)) * Math.max(0, Math.sin(phi));
        const tipTint = smoothstep(0.60, 1.0, v) * 0.14;
        const col = [
          lerp(0.12 + tipTint * 0.7, 0.44, halo),
          lerp(0.08 + tipTint * 0.15, 0.21, halo),
          lerp(0.15 + tipTint * 0.5, 0.40, halo),
        ];

        return {
          pos: [pos.x, pos.y, pos.z],
          uv: [u, v],
          skin: weightsFn(v),
          color: col,
        };
      },
    });
  }

  // ============================================================================
  // 2. TRUE 360° 3D UNDERWEAR (`classic_black`, `crimson_lace`, `pure_white`)
  // ============================================================================
  _buildUnderwear3D(itemId, addPart) {
    const palette = {
      classic_black: { main: 0x1d1a24, trim: 0x352d42 },
      crimson_lace: { main: 0x921534, trim: 0x26121c },
      pure_white: { main: 0xf5f1f6, trim: 0xdccfe0 },
    }[itemId] || { main: 0x1d1a24, trim: 0x352d42 };

    // 2A. 360° Sculpted Bralette (molded cups + V-gore + 360° back strap!)
    const braBody = buildParametricSkinnedGeometry({
      uSteps: 68,
      vSteps: 22,
      closedU: true,
      flipWinding: false,
      evalVertex: (u, v) => {
        const theta = u * Math.PI * 2;
        const nx = Math.sin(theta);
        const nz = Math.cos(theta);

        // Front forms twin triangle/sweetheart cups over breasts (`v: 0.54..0.72`) with V-plunge at sternum `nx=0`
        // Back forms sleek horizontal 3D bra strap + clasp (`v: 0.56..0.605`) wrapping 360° around ribcage!
        const frontMask = smoothstep(-0.15, 0.35, nz);
        const cupPeak = Math.exp(-0.5 * ((Math.abs(nx) - 0.48) / 0.28) ** 2);
        const sternalDip = Math.exp(-((nx / 0.16) ** 2)) * 0.055;
        const laceScallop = itemId === "crimson_lace" ? Math.sin(theta * 28) * 0.004 : 0;

        const vBot = lerp(0.562, 0.542, frontMask);
        const vTop = lerp(0.602, 0.615 + cupPeak * 0.105 - sternalDip + laceScallop, frontMask);
        const tv = lerp(vBot, Math.max(vBot + 0.012, vTop), v);

        const pt = evalTorsoPoint(tv, theta, { offset: 0.0024, cupBridge: 0.05, bustScale: 1.0 });
        const skin = computeTorsoSkinWeights(this.rig, pt, pt.wBustL, pt.wBustR);
        const isTrim = v < 0.12 || v > 0.88;
        const c = new THREE.Color(isTrim ? palette.trim : palette.main);
        return { pos: [pt.x, pt.y, pt.z], uv: [u, v], skin, color: [c.r, c.g, c.b] };
      },
    });

    // 2B. Two True 3D Over-Shoulder Bra Straps (arching cleanly from front cup apex over clavicle to back band!)
    const strapL = this._buildOverShoulderStrap(+1, 0.46, 0.715, 0.598, 0.0055, 0.0026, palette.trim);
    const strapR = this._buildOverShoulderStrap(-1, 0.46, 0.715, 0.598, 0.0055, 0.0026, palette.trim);

    // 2C. 360° Sculpted Bikini Panties (high-leg arch + enclosed groin saddle + cheeky glute fit!)
    const pantiesGeom = buildParametricSkinnedGeometry({
      uSteps: 68,
      vSteps: 22,
      closedU: true,
      flipWinding: false,
      evalVertex: (u, v) => {
        const theta = u * Math.PI * 2;
        const nx = Math.sin(theta);
        const nz = Math.cos(theta);

        // High-cut leg opening arch at sides (`|nx| -> 1`), full coverage at groin (`vBot = 0.00` at center!)
        const sideArch = Math.pow(Math.abs(nx), 1.6);
        const vBot = sideArch * 0.105;
        // Cute V-dip front waistband (`vTop = 0.145` front center, `0.178` hips, `0.165` back)
        const vTop = 0.176 - Math.max(0, nz) * (1 - sideArch) * 0.028;
        const tv = lerp(vBot, vTop, v);

        const pt = evalTorsoPoint(tv, theta, { offset: 0.0022, cupBridge: 0.15, bustScale: 1.0 });
        const skin = computeTorsoSkinWeights(this.rig, pt, 0, 0);
        const isTrim = v > 0.86 || v < 0.10;
        const c = new THREE.Color(isTrim ? palette.trim : palette.main);
        return { pos: [pt.x, pt.y, pt.z], uv: [u, v], skin, color: [c.r, c.g, c.b] };
      },
    });

    const merged = mergeSkinnedGeometries([braBody, strapL, strapR, pantiesGeom]);
    addPart(
      this._makeGarmentMesh("underwear", itemId, `Underwear_${itemId}`, merged, 0xffffff, {
        tearable: false,
        outlineWidth: 0.0011,
      })
    );
  }

  _buildOverShoulderStrap(side, nxCup, vFrontStart, vBackEnd, halfWidth, offset, hexColor) {
    const col = new THREE.Color(hexColor);
    // Trace theta from front cup (`thetaF`) over top shoulder (`thetaS = side * PI/2`, `v = 0.855`) to back (`thetaB`)
    const thetaF = Math.asin(clamp(side * nxCup, -0.95, 0.95));
    const thetaB = side > 0 ? Math.PI - 0.42 : -Math.PI + 0.42;

    return buildParametricSkinnedGeometry({
      uSteps: 8,
      vSteps: 22,
      closedU: true,
      flipWinding: false,
      evalVertex: (u, v) => {
        const phi = u * Math.PI * 2;
        // Centerline along torso surface over shoulder ridge!
        let tv;
        let th;
        if (v <= 0.48) {
          const s = v / 0.48;
          tv = lerp(vFrontStart, 0.855, s);
          th = lerp(thetaF, side * 1.15, s * 0.55);
        } else {
          const s = (v - 0.48) / 0.52;
          tv = lerp(0.855, vBackEnd, s);
          th = lerp(side * 1.95, thetaB, smoothstep(0, 1, s));
        }

        // Smooth interpolation of surface point from front -> shoulder crest -> back
        const pFront = evalTorsoPoint(lerp(vFrontStart, 0.845, Math.min(1, v * 2)), thetaF, { offset: offset + 0.001 });
        const pTop = { x: side * 0.088, y: 1.368, z: -0.004 };
        const pBack = evalTorsoPoint(lerp(0.845, vBackEnd, Math.max(0, v * 2 - 1)), thetaB, { offset: offset + 0.001 });

        let cx, cy, cz;
        if (v < 0.5) {
          const s = smoothstep(0, 0.5, v);
          cx = lerp(pFront.x, pTop.x, s);
          cy = lerp(pFront.y, pTop.y + Math.sin(s * Math.PI) * 0.006, s);
          cz = lerp(pFront.z, pTop.z, s);
        } else {
          const s = smoothstep(0.5, 1.0, v);
          cx = lerp(pTop.x, pBack.x, s);
          cy = lerp(pTop.y, pBack.y + Math.sin(s * Math.PI) * 0.006, s);
          cz = lerp(pTop.z, pBack.z, s);
        }

        const x = cx + Math.cos(phi) * halfWidth;
        const y = cy + Math.sin(phi) * 0.0018;
        const z = cz + Math.sin(phi) * 0.0018;

        const skin = computeTorsoSkinWeights(this.rig, { x, y, z }, 0, 0);
        return { pos: [x, y, z], uv: [u, v], skin, color: [col.r, col.g, col.b] };
      },
    });
  }

  // ============================================================================
  // 3. CHOKER (`ring_choker`)
  // ============================================================================
  _buildChoker3D(itemId, addPart) {
    if (itemId !== "ring_choker") return;
    const bi = this.rig.boneIndex;

    const bandGeom = buildParametricSkinnedGeometry({
      uSteps: 48,
      vSteps: 6,
      closedU: true,
      flipWinding: false,
      evalVertex: (u, v) => {
        const theta = u * Math.PI * 2;
        const tv = lerp(0.922, 0.952, v);
        const pt = evalTorsoPoint(tv, theta, { offset: 0.0026 });
        const skin = computeTorsoSkinWeights(this.rig, pt, 0, 0);
        return { pos: [pt.x, pt.y, pt.z], uv: [u, v], skin, color: [0.11, 0.09, 0.14] };
      },
    });

    // 3D Silver O-Ring at front of throat!
    const ringGeom = buildParametricSkinnedGeometry({
      uSteps: 14,
      vSteps: 24,
      closedU: true,
      flipWinding: false,
      evalVertex: (u, v) => {
        const a = v * Math.PI * 2;
        const b = u * Math.PI * 2;
        const R = 0.013;
        const r = 0.0022;
        const x = (R + r * Math.cos(b)) * Math.cos(a);
        const y = 1.406 + (R + r * Math.cos(b)) * Math.sin(a);
        const z = 0.049 + r * Math.sin(b);
        return {
          pos: [x, y, z],
          uv: [u, v],
          skin: packTop4Weights([[bi.Neck, 0.85], [bi.UpperChest, 0.15]]),
          color: [0.86, 0.88, 0.93],
        };
      },
    });

    addPart(
      this._makeGarmentMesh(
        "choker",
        itemId,
        "Choker_Ring",
        mergeSkinnedGeometries([bandGeom, ringGeom]),
        0xffffff,
        { tearable: false, outlineWidth: 0.0009 }
      )
    );
  }

  // ============================================================================
  // 4. LEGWEAR (`sheer_stockings_garter`, `crimson_ribbon_thighhighs`, `white_kneehighs`)
  // ============================================================================
  _buildLegwear3D(itemId, addPart) {
    if (itemId === "sheer_stockings_garter") {
      // Sheer translucent nylon stockings (thigh t=0.16 down to ankle + foot!)
      const sheerGeoms = [+1, -1].map((side) =>
        this._buildConformingStockingTube(side, 0.165, 1.0, 0.0016, [0.16, 0.11, 0.15])
      );
      addPart(
        this._makeGarmentMesh(
          "legwear",
          itemId,
          "Stockings_Sheer",
          mergeSkinnedGeometries(sheerGeoms),
          0xffffff,
          { opacity: 0.68, outline: false }
        )
      );

      // Opaque 3D Leather Garter Waist Belt (`v=0.20..0.23`) + Thigh Welt Bands + 4 Vertical Suspender Straps!
      const garterParts = [];
      // High-hip leather garter waist strap (strictly leather strap — ZERO skirt pleats!)
      garterParts.push(
        buildParametricSkinnedGeometry({
          uSteps: 56,
          vSteps: 5,
          closedU: true,
          flipWinding: false,
          evalVertex: (u, v) => {
            const theta = u * Math.PI * 2;
            const tv = lerp(0.195, 0.222, v);
            const pt = evalTorsoPoint(tv, theta, { offset: 0.0032 });
            return {
              pos: [pt.x, pt.y, pt.z],
              uv: [u, v],
              skin: computeTorsoSkinWeights(this.rig, pt, 0, 0),
              color: [0.12, 0.09, 0.14],
            };
          },
        })
      );

      for (const side of [+1, -1]) {
        // Opaque thigh lace welt band (`t = 0.140 .. 0.175`)
        garterParts.push(this._buildConformingStockingTube(side, 0.140, 0.178, 0.0028, [0.12, 0.08, 0.13]));

        // Front (+Z) & Back (-Z) vertical suspender garter straps connecting hip belt to thigh band!
        for (const zDir of [+1, -1]) {
          const thetaTorso = zDir > 0 ? side * 0.52 : Math.PI - side * 0.52;
          const thetaLeg = zDir > 0 ? 0.0 : Math.PI;
          const pTop = evalTorsoPoint(0.20, thetaTorso, { offset: 0.0036 });
          const pBot = evalLegPoint(side, 0.148, thetaLeg, 0.0034);
          garterParts.push(this._buildLinearSkinnedStrap(pTop, pBot, side, 0.0065, [0.13, 0.10, 0.15]));
        }
      }

      addPart(
        this._makeGarmentMesh(
          "legwear",
          itemId,
          "Stockings_GarterHarness",
          mergeSkinnedGeometries(garterParts),
          0xffffff,
          { tearable: true, outlineWidth: 0.0010 }
        )
      );
      return;
    }

    if (itemId === "crimson_ribbon_thighhighs") {
      const parts = [];
      for (const side of [+1, -1]) {
        parts.push(this._buildConformingStockingTube(side, 0.17, 1.0, 0.0020, [0.46, 0.07, 0.16], [0.92, 0.85, 0.88]));
        // Cute 3D Satin Bow on front of thigh (`t = 0.175`, `+Z`)!
        const bowCenter = evalLegPoint(side, 0.175, 0, 0.006);
        const legBone = side > 0 ? this.rig.boneIndex.UpperLegL : this.rig.boneIndex.UpperLegR;
        parts.push(this._build3DBowGeometry(bowCenter, legBone, [0.85, 0.14, 0.28], 0.024));
      }
      addPart(
        this._makeGarmentMesh("legwear", itemId, "Legwear_CrimsonThighhighs", mergeSkinnedGeometries(parts), 0xffffff, {
          outlineWidth: 0.0012,
        })
      );
      return;
    }

    if (itemId === "white_kneehighs") {
      const parts = [+1, -1].map((side) =>
        this._buildConformingStockingTube(side, 0.54, 1.0, 0.0022, [0.94, 0.92, 0.90], [0.48, 0.10, 0.18])
      );
      addPart(
        this._makeGarmentMesh("legwear", itemId, "Legwear_WhiteKneehighs", mergeSkinnedGeometries(parts), 0xffffff, {
          outlineWidth: 0.0012,
        })
      );
    }
  }

  _buildConformingStockingTube(side, tTop, tBot, offset, mainRgb, cuffRgb = null) {
    return buildParametricSkinnedGeometry({
      uSteps: 36,
      vSteps: Math.max(8, Math.round((tBot - tTop) * 44)),
      closedU: true,
      flipWinding: false,
      evalVertex: (u, v) => {
        const t = lerp(tBot, tTop, v); // v goes bottom -> top so winding is outward!
        const theta = u * Math.PI * 2;
        const pt = evalLegPoint(side, t, theta, offset);
        const skin = computeLegSkinWeights(this.rig, side, t);
        const isStripe = cuffRgb && v > 0.89 && v < 0.96;
        const color = isStripe ? cuffRgb : mainRgb;
        return { pos: [pt.x, pt.y, pt.z], uv: [u, v], skin, color };
      },
    });
  }

  _buildLinearSkinnedStrap(pTop, pBot, side, halfW, rgb) {
    const bi = this.rig.boneIndex;
    const legIdx = side > 0 ? bi.UpperLegL : bi.UpperLegR;
    return buildParametricSkinnedGeometry({
      uSteps: 8,
      vSteps: 10,
      closedU: true,
      flipWinding: true,
      evalVertex: (u, v) => {
        const phi = u * Math.PI * 2;
        const x = lerp(pTop.x, pBot.x, v) + Math.cos(phi) * halfW;
        const y = lerp(pTop.y, pBot.y, v);
        const z = lerp(pTop.z, pBot.z, v) + Math.sin(phi) * 0.0016;
        const skin = packTop4Weights([
          [bi.Hips, 1 - v],
          [legIdx, v],
        ]);
        return { pos: [x, y, z], uv: [u, v], skin, color: rgb };
      },
    });
  }

  _build3DBowGeometry(center, boneIdx, rgb, scale = 0.022) {
    const skin = packTop4Weights([[boneIdx, 1.0]]);
    return buildParametricSkinnedGeometry({
      uSteps: 16,
      vSteps: 12,
      closedU: true,
      flipWinding: false,
      evalVertex: (u, v) => {
        const a = u * Math.PI * 2;
        const b = (v - 0.5) * 2; // -1 .. +1 across left & right bow loops
        const loopR = 0.22 + 0.78 * Math.abs(b);
        const x = center.x + b * scale;
        const y = center.y + Math.sin(a) * scale * 0.48 * loopR;
        const z = center.z + Math.cos(a) * scale * 0.22 * loopR;
        return { pos: [x, y, z], uv: [u, v], skin, color: rgb };
      },
    });
  }

  // ============================================================================
  // 5. BOTTOMS (`pleated_miniskirt`, `denim_shorts`, `crimson_pencil_skirt`, `lounge_shorts`)
  // ============================================================================
  _buildBottom3D(itemId, addPart) {
    const bi = this.rig.boneIndex;
    const skirtBoneNames = [
      "SkirtF", "SkirtFL", "SkirtL", "SkirtBL",
      "SkirtB", "SkirtBR", "SkirtR", "SkirtFR",
    ];

    if (itemId === "pleated_miniskirt") {
      // True 360° 28-Pleat Gothic A-Line Miniskirt + Leather Belt + Silver Buckle!
      const pleats = 28;
      const skirtGeom = buildParametricSkinnedGeometry({
        uSteps: pleats * 4,
        vSteps: 24,
        closedU: true,
        flipWinding: false,
        evalVertex: (u, v) => {
          // v = 0 at hem (y = 0.752), v = 1 at high waist (y = 0.975) -> v goes UP so winding is outward!
          const drop = 1 - v; // 0 at waist, 1 at hem
          const theta = u * Math.PI * 2;
          const nx = Math.sin(theta);
          const nz = Math.cos(theta);

          // Sample waist/hip contour and flare gracefully outward into an A-line pleated silhouette!
          const waistPt = evalTorsoPoint(0.255, theta, { offset: 0.0055, cupBridge: 0.8 });
          const hipPt = evalTorsoPoint(0.115, theta, { offset: 0.012, cupBridge: 0.8 });

          // Crisp 3D knife-pleat sawtooth modulation increasing from 0 at waistband to ±7.5 mm at hem!
          const pleatPhase = (u * pleats) % 1.0;
          const sawtooth = (pleatPhase < 0.72 ? pleatPhase / 0.72 : (1 - pleatPhase) / 0.28) - 0.5;
          const pleatAmp = smoothstep(0.14, 0.95, drop) * 0.013;

          const baseX = lerp(waistPt.x, hipPt.x * 1.18, Math.pow(drop, 0.85));
          const baseZ = lerp(waistPt.z, hipPt.z * 1.16, Math.pow(drop, 0.85));
          const rHoriz = Math.hypot(baseX, baseZ) || 1e-4;
          const flare = drop * 0.042 + sawtooth * pleatAmp;

          const x = baseX + (baseX / rHoriz) * flare;
          const z = baseZ + (baseZ / rHoriz) * flare;
          const y = lerp(0.976, 0.752, drop);

          // Blend Hips at waistband -> 2 nearest radial Skirt physics bones toward hem!
          const sector = ((theta < 0 ? theta + Math.PI * 2 : theta) / (Math.PI * 2)) * 8;
          const s0 = Math.floor(sector) % 8;
          const s1 = (s0 + 1) % 8;
          const frac = sector - Math.floor(sector);
          const physW = smoothstep(0.12, 0.92, drop) * 0.88;
          const skin = packTop4Weights([
            [bi.Hips, 1 - physW],
            [bi[skirtBoneNames[s0]], physW * (1 - frac)],
            [bi[skirtBoneNames[s1]], physW * frac],
          ]);

          // Belt band (`drop < 0.14`) vs crimson hem stripe (`drop > 0.88 && drop < 0.93`) vs dark gothic charcoal wool
          let color = [0.15, 0.12, 0.18];
          if (drop < 0.13) {
            // Black leather waist belt + silver front buckle
            color = Math.abs(nx) < 0.12 && nz > 0.85 ? [0.84, 0.86, 0.91] : [0.09, 0.08, 0.11];
          } else if (drop > 0.87 && drop < 0.93) {
            color = [0.62, 0.10, 0.22]; // signature crimson gothic stripe near hem!
          } else {
            const pleatShade = 1.0 + sawtooth * 0.18;
            color = [0.15 * pleatShade, 0.11 * pleatShade, 0.17 * pleatShade];
          }

          return { pos: [x, y, z], uv: [u, v], skin, color };
        },
      });

      addPart(
        this._makeGarmentMesh("bottom", itemId, "Bottom_PleatedSkirt", skirtGeom, 0xffffff, {
          outlineWidth: 0.0014,
        })
      );
      return;
    }

    if (itemId === "crimson_pencil_skirt") {
      // Sleek Figure-Hugging 3D Crimson Satin Pencil Skirt (`y = 1.005` high waist down to `y = 0.625` mid-thigh) + Left Slit!
      const pencilGeom = buildParametricSkinnedGeometry({
        uSteps: 64,
        vSteps: 28,
        closedU: true,
        flipWinding: false,
        evalVertex: (u, v) => {
          const theta = u * Math.PI * 2;
          const nx = Math.sin(theta);
          const nz = Math.cos(theta);

          // Elegant side-front slit on left thigh (`theta ≈ 0.58 rad`) rising up from hem!
          const slitDist = Math.abs(theta - 0.58);
          const slitLift = slitDist < 0.22 ? (1 - slitDist / 0.22) * 0.115 : 0;

          const y = lerp(0.625 + slitLift, 1.005, v);

          let x, z, skin;
          if (y >= 0.875) {
            const tv = clamp(0.12 + ((y - 0.875) / (1.005 - 0.875)) * 0.19, 0.12, 0.32);
            const pt = evalTorsoPoint(tv, theta, { offset: 0.0085, cupBridge: 0.78 });
            x = pt.x;
            z = pt.z;
            skin = computeTorsoSkinWeights(this.rig, pt, 0, 0);
          } else {
            // Super-elliptical figure-hugging sheath outside BOTH round thighs (`zFront >= +0.098`, `|x| >= 0.178`)!
            const s = (0.875 - y) / (0.875 - 0.625);
            const superEll = 1.0 + 0.16 * Math.sin(theta * 2) ** 2; // bulges cleanly over ±35° front/back thighs!
            const rxTap = lerp(0.184, 0.166, s) * superEll;
            const rzF = lerp(0.100, 0.092, s) * superEll;
            const rzB = lerp(0.126, 0.104, s) * superEll;
            x = rxTap * nx;
            z = -0.005 + (nz >= 0 ? rzF : rzB) * nz;

            const wLegL = clamp((nx * 0.5 + 0.5) * smoothstep(0, 0.85, s) * 0.80, 0, 0.80);
            const wLegR = clamp((-nx * 0.5 + 0.5) * smoothstep(0, 0.85, s) * 0.80, 0, 0.80);
            skin = packTop4Weights([
              [bi.Hips, Math.max(0, 1 - wLegL - wLegR)],
              [bi.UpperLegL, wLegL],
              [bi.UpperLegR, wLegR],
            ]);
          }

          const isGoldTrim = v > 0.93 || v < 0.05 || (slitLift > 0.01 && v < 0.32);
          const color = isGoldTrim ? [0.85, 0.68, 0.42] : [0.58, 0.08, 0.20];
          return { pos: [x, y, z], uv: [u, v], skin, color };
        },
      });

      addPart(
        this._makeGarmentMesh("bottom", itemId, "Bottom_CrimsonPencilSkirt", pencilGeom, 0xffffff, {
          outlineWidth: 0.0014,
        })
      );
      return;
    }

    if (itemId === "denim_shorts" || itemId === "lounge_shorts") {
      const isDenim = itemId === "denim_shorts";
      const mainRgb = isDenim ? [0.22, 0.35, 0.52] : [0.60, 0.63, 0.68];
      const trimRgb = isDenim ? [0.54, 0.68, 0.84] : [0.95, 0.96, 0.98];

      // Pelvis Saddle Body (`v = 0.00 .. 0.235`) + Seamless Overlapping Thigh Cuffs (`t = 0.00 .. 0.150`)!
      const pelvisPart = buildParametricSkinnedGeometry({
        uSteps: 64,
        vSteps: 22,
        closedU: true,
        flipWinding: false,
        evalVertex: (u, v) => {
          const theta = u * Math.PI * 2;
          const tv = lerp(0.00, isDenim ? 0.235 : 0.215, v);
          const pt = evalTorsoPoint(tv, theta, { offset: 0.0078, cupBridge: 0.72 });
          const skin = computeTorsoSkinWeights(this.rig, pt, 0, 0);
          const isWaist = v > 0.86;
          const color = isWaist ? (isDenim ? [0.17, 0.27, 0.42] : trimRgb) : mainRgb;
          return { pos: [pt.x, pt.y, pt.z], uv: [u, v * 0.62], skin, color };
        },
      });

      const legCuffs = [+1, -1].map((side, sIdx) =>
        buildParametricSkinnedGeometry({
          uSteps: 36,
          vSteps: 12,
          closedU: true,
          flipWinding: false,
          evalVertex: (u, v) => {
            const theta = u * Math.PI * 2;
            const nx = Math.sin(theta);
            // Dolphin side-notch curve on lounge_shorts!
            const sideNotch = !isDenim && side * nx > 0.3 ? (side * nx - 0.3) * 0.045 : 0;
            const t = lerp(0.152 - sideNotch, 0.00, v);
            const cuffThick = v < 0.22 ? 0.0082 : 0.0068;
            const pt = evalLegPoint(side, t, theta, cuffThick);
            const skin = computeLegSkinWeights(this.rig, side, t);
            const color = v < 0.20 ? trimRgb : mainRgb;
            const uvBase = sIdx === 0 ? 0.66 : 0.84;
            return { pos: [pt.x, pt.y, pt.z], uv: [u, uvBase + v * 0.15], skin, color };
          },
        })
      );

      addPart(
        this._makeGarmentMesh(
          "bottom",
          itemId,
          `Bottom_${itemId}`,
          mergeSkinnedGeometries([pelvisPart, ...legCuffs]),
          0xffffff,
          { outlineWidth: 0.0014 }
        )
      );
    }
  }

  // ============================================================================
  // 6. TOPS (`burgundy_offshoulder`, `white_shirt_tied`, `cropped_hoodie`, `silk_camisole`)
  // ============================================================================
  _buildTop3D(itemId, addPart) {
    const bi = this.rig.boneIndex;

    if (itemId === "burgundy_offshoulder") {
      // 1. Conforming Ribbed Knit Sweater Torso (`v = 0.35` waist hem -> `v = 0.765` bardot off-shoulder neckline!)
      const sweaterBody = buildParametricSkinnedGeometry({
        uSteps: 72,
        vSteps: 52,
        closedU: true,
        flipWinding: false,
        evalVertex: (u, v) => {
          const theta = u * Math.PI * 2;
          const tv = lerp(0.345, 0.765, v);
          // Fold-over thick ribbed bardot collar at top (`v > 0.82`) + ribbed waist cuff (`v < 0.12`)
          const collarBump = v > 0.82 ? Math.sin(((v - 0.82) / 0.18) * Math.PI) * 0.0065 : 0;
          const ribKnit = Math.sin(theta * 36) * 0.0007;
          const pt = evalTorsoPoint(tv, theta, {
            offset: 0.0074 + collarBump + ribKnit,
            cupBridge: 0.62,
          });
          const skin = computeTorsoSkinWeights(this.rig, pt, pt.wBustL, pt.wBustR);
          const isRib = v > 0.82 || v < 0.11;
          const color = isRib ? [0.31, 0.06, 0.14] : [0.40, 0.09, 0.18];
          return { pos: [pt.x, pt.y, pt.z], uv: [u, v * 0.66], skin, color };
        },
      });

      // 2. Full-Length Off-Shoulder Knit Sleeves (`t = 0.08` off-shoulder deltoid -> `t = 1.0` flared wrist cuff!)
      const sleeves = [+1, -1].map((side) =>
        this._buildConformingSleeve(side, 0.08, 1.0, 0.0055, [0.40, 0.09, 0.18], [0.31, 0.06, 0.14], true)
      );

      addPart(
        this._makeGarmentMesh(
          "top",
          itemId,
          "Top_BurgundyOffshoulder",
          mergeSkinnedGeometries([sweaterBody, ...sleeves]),
          0xffffff,
          { outlineWidth: 0.0015 }
        )
      );
      return;
    }

    if (itemId === "white_shirt_tied") {
      // Crisp Ivory Cropped Tie-Front Blouse + Spread Collar + Button Placket + 3D Tie Knot + Cuffed Short Sleeves!
      const shirtBody = buildParametricSkinnedGeometry({
        uSteps: 68,
        vSteps: 36,
        closedU: true,
        flipWinding: false,
        evalVertex: (u, v) => {
          const theta = u * Math.PI * 2;
          const nx = Math.sin(theta);
          const nz = Math.cos(theta);

          // Front center arches upward at midriff (`vBot = 0.45` at front knot!) and dips into V-neckline (`vTop = 0.77` front, `0.90` collar back!)
          const frontNotch = Math.exp(-((nx / 0.24) ** 2)) * Math.max(0, nz);
          const vBot = 0.415 + frontNotch * 0.055;
          const vTop = 0.895 - frontNotch * 0.125;
          const tv = lerp(vBot, vTop, v);

          // Flared spread collar around neck (`tv > 0.855`)
          const isCollar = tv > 0.855;
          const collarFlare = isCollar ? (tv - 0.855) * 0.18 : 0;

          const pt = evalTorsoPoint(tv, theta, {
            offset: 0.0056 + collarFlare,
            cupBridge: 0.58,
          });
          const skin = computeTorsoSkinWeights(this.rig, pt, pt.wBustL, pt.wBustR);

          // Front button placket stripe!
          const isPlacket = Math.abs(nx) < 0.045 && nz > 0.85 && v > 0.15 && v < 0.85;
          const color = isPlacket ? [0.86, 0.84, 0.90] : [0.96, 0.95, 0.98];
          return { pos: [pt.x, pt.y, pt.z], uv: [u, v], skin, color };
        },
      });

      const shortSleeves = [+1, -1].map((side) =>
        this._buildConformingSleeve(side, 0.02, 0.34, 0.0062, [0.96, 0.95, 0.98], [0.88, 0.87, 0.92], false)
      );

      // 3D Tied Midriff Knot + Twin Tails at `(0, 1.115, +0.092)`!
      const knotGeom = this._build3DBowGeometry({ x: 0, y: 1.115, z: 0.092 }, bi.Spine, [0.95, 0.94, 0.97], 0.032);

      addPart(
        this._makeGarmentMesh(
          "top",
          itemId,
          "Top_WhiteShirtTied",
          mergeSkinnedGeometries([shirtBody, ...shortSleeves, knotGeom]),
          0xffffff,
          { outlineWidth: 0.0015 }
        )
      );
      return;
    }

    if (itemId === "cropped_hoodie") {
      // Cozy Charcoal-Plum Cropped Fleece Hoodie + 3D Draped Back Hood + Long Ribbed Sleeves!
      const hoodieBody = buildParametricSkinnedGeometry({
        uSteps: 68,
        vSteps: 34,
        closedU: true,
        flipWinding: false,
        evalVertex: (u, v) => {
          const theta = u * Math.PI * 2;
          const tv = lerp(0.41, 0.885, v);
          const pt = evalTorsoPoint(tv, theta, { offset: 0.0082, cupBridge: 0.74 });
          const skin = computeTorsoSkinWeights(this.rig, pt, pt.wBustL * 0.85, pt.wBustR * 0.85);
          const isRib = v < 0.12;
          const color = isRib ? [0.17, 0.15, 0.21] : [0.23, 0.21, 0.28];
          return { pos: [pt.x, pt.y, pt.z], uv: [u, v], skin, color };
        },
      });

      // Sculpted 3D Draped Hood resting on Upper Back (`-Z`, `y = 1.29 .. 1.43`)!
      const backHood = buildParametricSkinnedGeometry({
        uSteps: 28,
        vSteps: 16,
        closedU: true,
        flipWinding: false,
        evalVertex: (u, v) => {
          const phi = u * Math.PI * 2;
          const s = Math.sin(phi);
          const c = Math.cos(phi);
          const rW = lerp(0.088, 0.022, v);
          const rD = lerp(0.036, 0.014, v);
          const x = rW * c;
          const y = lerp(1.395, 1.285, v) + s * 0.018 * (1 - v);
          const z = lerp(-0.062, -0.108, Math.sin(v * Math.PI * 0.8)) - Math.abs(s) * rD;
          return {
            pos: [x, y, z],
            uv: [u, v],
            skin: packTop4Weights([[bi.UpperChest, 0.8], [bi.Neck, 0.2]]),
            color: [0.19, 0.17, 0.24],
          };
        },
      });

      const sleeves = [+1, -1].map((side) =>
        this._buildConformingSleeve(side, 0.01, 1.0, 0.0075, [0.23, 0.21, 0.28], [0.17, 0.15, 0.21], false)
      );

      addPart(
        this._makeGarmentMesh(
          "top",
          itemId,
          "Top_CroppedHoodie",
          mergeSkinnedGeometries([hoodieBody, backHood, ...sleeves]),
          0xffffff,
          { outlineWidth: 0.0016 }
        )
      );
      return;
    }

    if (itemId === "silk_camisole") {
      // Figure-Hugging Crimson Satin Corset Camisole + Over-Shoulder Spaghetti Straps (clean bare arms!)
      const camiBody = buildParametricSkinnedGeometry({
        uSteps: 72,
        vSteps: 48,
        closedU: true,
        flipWinding: false,
        evalVertex: (u, v) => {
          const theta = u * Math.PI * 2;
          const nx = Math.sin(theta);
          const nz = Math.cos(theta);

          const frontMask = smoothstep(-0.15, 0.35, nz);
          const cupPeak = Math.exp(-0.5 * ((Math.abs(nx) - 0.48) / 0.30) ** 2);
          const sternalDip = Math.exp(-((nx / 0.18) ** 2)) * 0.045;
          // Corset V-point waist hem in front (`vBot = 0.31` at front center, `0.36` at sides/back!)
          const vBot = 0.365 - Math.max(0, nz) * (1 - Math.abs(nx)) * 0.052;
          const vTop = lerp(0.625, 0.655 + cupPeak * 0.075 - sternalDip, frontMask);
          const tv = lerp(vBot, vTop, v);

          const pt = evalTorsoPoint(tv, theta, { offset: 0.0068, cupBridge: 0.22 });
          const skin = computeTorsoSkinWeights(this.rig, pt, pt.wBustL, pt.wBustR);

          const isTrim = v > 0.90 || v < 0.07;
          const color = isTrim ? [0.22, 0.05, 0.11] : [0.64, 0.09, 0.22];
          return { pos: [pt.x, pt.y, pt.z], uv: [u, v], skin, color };
        },
      });

      const strapL = this._buildOverShoulderStrap(+1, 0.47, 0.725, 0.622, 0.0045, 0.0044, 0x380b18);
      const strapR = this._buildOverShoulderStrap(-1, 0.47, 0.725, 0.622, 0.0045, 0.0044, 0x380b18);

      addPart(
        this._makeGarmentMesh(
          "top",
          itemId,
          "Top_SilkCamisole",
          mergeSkinnedGeometries([camiBody, strapL, strapR]),
          0xffffff,
          { outlineWidth: 0.0014 }
        )
      );
    }
  }

  _buildConformingSleeve(side, tStart, tEnd, offset, mainRgb, cuffRgb, flareWrist = false) {
    const uvBase = side > 0 ? 0.70 : 0.86;
    return buildParametricSkinnedGeometry({
      uSteps: 28,
      vSteps: Math.max(10, Math.round((tEnd - tStart) * 32)),
      closedU: true,
      flipWinding: side > 0, // matches armL / armR outward winding!
      evalVertex: (u, v) => {
        const t = lerp(tStart, tEnd, v);
        const phi = u * Math.PI * 2;
        const flare = flareWrist && v > 0.82 ? ((v - 0.82) / 0.18) * 0.0085 : 0;
        const pt = evalArmPoint(side, t, phi, offset + flare);
        const skin = computeArmSkinWeights(this.rig, side, t);
        const isCuff = v > 0.86 || (tStart > 0.05 && v < 0.10);
        const color = isCuff ? cuffRgb : mainRgb;
        return { pos: [pt.x, pt.y, pt.z], uv: [u, uvBase + v * 0.13], skin, color };
      },
    });
  }

  // ============================================================================
  // 7. OPEN-FRONT 360° OUTERWEAR (`biker_jacket`, `oversized_cardigan`)
  // ============================================================================
  _buildOuterwear3D(itemId, addPart) {
    const isBiker = itemId === "biker_jacket";
    const mainRgb = isBiker ? [0.11, 0.10, 0.14] : [0.87, 0.82, 0.75];
    const lapelRgb = isBiker ? [0.22, 0.21, 0.27] : [0.78, 0.72, 0.64];
    const vBot = isBiker ? 0.37 : 0.10; // biker cropped at waist; cardigan drapes over hips!
    const shellOff = isBiker ? 0.0115 : 0.0145;

    // Open-Front 3D Coat Shell: wraps from +0.42 rad (left chest lapel) all the way around +X, -Z back, -X to 2PI - 0.42 rad!
    const coatBody = buildParametricSkinnedGeometry({
      uSteps: 56,
      vSteps: 32,
      closedU: false,
      flipWinding: false,
      evalVertex: (u, v) => {
        const openAngle = isBiker ? 0.40 : 0.36;
        const theta = lerp(openAngle, Math.PI * 2 - openAngle, u);

        // Turn-back notched lapels along the two open front edges (`u < 0.07` or `u > 0.93`, upper chest `v > 0.45`)!
        const edgeDist = Math.min(u, 1 - u);
        const isLapel = edgeDist < 0.075 && v > (isBiker ? 0.42 : 0.20);
        const lapelFold = isLapel ? (1 - edgeDist / 0.075) * 0.010 : 0;

        const tv = lerp(vBot, 0.875, v);
        const pt = evalTorsoPoint(tv, theta, {
          offset: shellOff + lapelFold,
          cupBridge: 0.75,
        });
        const skin = computeTorsoSkinWeights(this.rig, pt, pt.wBustL * 0.6, pt.wBustR * 0.6);
        const color = isLapel || v < 0.08 ? lapelRgb : mainRgb;
        return { pos: [pt.x, pt.y, pt.z], uv: [u, v], skin, color };
      },
    });

    const sleeves = [+1, -1].map((side) =>
      this._buildConformingSleeve(side, 0.00, 0.98, shellOff * 0.88, mainRgb, lapelRgb, !isBiker)
    );

    addPart(
      this._makeGarmentMesh(
        "outerwear",
        itemId,
        `Outerwear_${itemId}`,
        mergeSkinnedGeometries([coatBody, ...sleeves]),
        0xffffff,
        { outlineWidth: 0.0016 }
      )
    );
  }

  // ============================================================================
  // 8. 3D FOOTWEAR (`gothic_boots`, `strap_heels`)
  // ============================================================================
  _buildFootwear3D(itemId, addPart) {
    const bi = this.rig.boneIndex;

    if (itemId === "gothic_boots") {
      const parts = [];
      for (const side of [+1, -1]) {
        // Calf boot shaft (`t = 0.77 .. 1.00`, `y ≈ 0.26 .. 0.09`) + laces stripe on +Z!
        parts.push(
          buildParametricSkinnedGeometry({
            uSteps: 32,
            vSteps: 16,
            closedU: true,
            flipWinding: false,
            evalVertex: (u, v) => {
              const t = lerp(1.0, 0.77, v);
              const theta = u * Math.PI * 2;
              const nz = Math.cos(theta);
              const nx = Math.sin(theta);
              const pt = evalLegPoint(side, t, theta, 0.0068);
              const skin = computeLegSkinWeights(this.rig, side, t);
              // Criss-cross crimson/silver lace tongue on front (+Z)!
              const isLace = Math.abs(nx) < 0.22 && nz > 0.85 && Math.sin(v * Math.PI * 10) > 0.25;
              const color = isLace ? [0.72, 0.16, 0.28] : [0.10, 0.09, 0.13];
              return { pos: [pt.x, pt.y, pt.z], uv: [u, v], skin, color };
            },
          })
        );

        // Chunky Platform Boot Foot + Toe Box + Lug Sole (`y = 0.000 .. 0.095`, `z = -0.058 .. +0.155`)!
        parts.push(this._buildBootFootShell(side, true));
      }

      addPart(
        this._makeGarmentMesh("footwear", itemId, "Footwear_GothicBoots", mergeSkinnedGeometries(parts), 0xffffff, {
          tearable: false,
          outlineWidth: 0.0015,
        })
      );
      return;
    }

    if (itemId === "strap_heels") {
      const parts = [];
      for (const side of [+1, -1]) {
        const footIdx = side > 0 ? bi.FootL : bi.FootR;
        // Ankle Strap (`t = 0.95 .. 0.985`)
        parts.push(this._buildConformingStockingTube(side, 0.945, 0.985, 0.0042, [0.52, 0.07, 0.18]));
        // Sleek Crimson Heel Cup, Sole & Pointed Toe Vamp + Stiletto Heel Post!
        parts.push(this._buildBootFootShell(side, false));
        // Stiletto Heel Post under calcaneus (`(side*0.078, y=0.000..0.048, z=-0.036)`)
        parts.push(
          buildParametricSkinnedGeometry({
            uSteps: 12,
            vSteps: 6,
            closedU: true,
            flipWinding: false,
            evalVertex: (u, v) => {
              const theta = u * Math.PI * 2;
              const r = lerp(0.0045, 0.011, v);
              return {
                pos: [side * 0.078 + Math.sin(theta) * r, lerp(0.000, 0.045, v), -0.036 + Math.cos(theta) * r],
                uv: [u, v],
                skin: packTop4Weights([[footIdx, 1.0]]),
                color: [0.14, 0.06, 0.10],
              };
            },
          })
        );
      }

      addPart(
        this._makeGarmentMesh("footwear", itemId, "Footwear_StrapHeels", mergeSkinnedGeometries(parts), 0xffffff, {
          tearable: false,
          outlineWidth: 0.0013,
        })
      );
    }
  }

  _buildBootFootShell(side, isBoot) {
    const bi = this.rig.boneIndex;
    const footIdx = side > 0 ? bi.FootL : bi.FootR;
    const toesIdx = side > 0 ? bi.ToesL : bi.ToesR;

    return buildParametricSkinnedGeometry({
      uSteps: 28,
      vSteps: 18,
      closedU: true,
      flipWinding: true,
      evalVertex: (u, v) => {
        // v = 0 at heel back (z = -0.056) -> v = 1 at rounded/pointed toe tip (z = +0.156)!
        const phi = u * Math.PI * 2;
        const cosP = Math.cos(phi);
        const sinP = Math.sin(phi);

        const z = lerp(-0.070, 0.158, v);
        const endCap = v < 0.06 ? smoothstep(0, 0.06, v) : v > 0.88 ? smoothstep(1.0, 0.88, v) : 1.0;
        const width = (isBoot ? 0.049 : 0.044 * (1 - smoothstep(0.65, 1.0, v) * 0.35)) * Math.pow(endCap, 0.45);

        // Boot encloses full instep & heel up into boot shaft; strap_heels dips open across mid-instep (`v = 0.30..0.68`)!
        const instepDip = !isBoot && sinP > 0.15 ? Math.exp(-(((v - 0.48) / 0.18) ** 2)) * 0.026 : 0;
        const topH = (isBoot ? lerp(0.104, 0.046, smoothstep(0.18, 0.72, v)) : lerp(0.062, 0.028, v) - instepDip) * Math.pow(endCap, 0.38);

        const x = side * 0.079 + width * cosP;
        let y = sinP >= 0 ? 0.018 + topH * sinP : 0.018 * (1 + sinP);
        if (y < 0.000) y = 0.000;

        const wToes = smoothstep(0.62, 0.90, v);
        const isPlatformSole = isBoot && y < 0.018;
        const color = isBoot
          ? isPlatformSole
            ? [0.06, 0.05, 0.08]
            : [0.11, 0.10, 0.14]
          : y < 0.008
            ? [0.12, 0.05, 0.08]
            : [0.52, 0.07, 0.18];

        return {
          pos: [x, y, z],
          uv: [u, v],
          skin: packTop4Weights([
            [footIdx, 1 - wToes],
            [toesIdx, wToes],
          ]),
          color,
        };
      },
    });
  }
}
