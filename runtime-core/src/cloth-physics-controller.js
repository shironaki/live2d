/**
 * Interactive 2D Deformable & Tearable Cloth Physics Controller.
 *
 * Simulates a spring-damped vertex grid (cols x rows) per garment slot so
 * clothing reacts to:
 *  - direct touch / grab / stretch / drag in any direction,
 *  - body motion & soft-body impulses,
 *  - realistic elastic snap-back when released,
 *  - procedural fabric tearing / ripping when local tension exceeds the
 *    garment's toughness threshold (with toggleable tearable mode & repair).
 */
function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

export function createClothPhysicsController(options = {}) {
  const cols = options.cols ?? 11;
  const rows = options.rows ?? 13;
  const slotIds = options.slots ?? ["top", "bottom", "outerwear", "legwear", "underwear"];
  let tearEnabled = options.tearEnabled !== false;
  let globalToughnessScale = options.toughnessScale ?? 1.0;

  const garments = new Map();
  const tearListeners = new Set();

  function createGarmentGrid(slotId) {
    const count = cols * rows;
    return {
      slotId,
      cols,
      rows,
      dx: new Float32Array(count),
      dy: new Float32Array(count),
      vx: new Float32Array(count),
      vy: new Float32Array(count),
      pinned: new Uint8Array(count),
      tears: [], // { u, v, radiusU, radiusV, angle, seed, frayed }
      integrity: 1.0,
      maxTension: 0.0,
      toughness: 1.0,
      tearable: slotId !== "underwear",
    };
  }

  for (const slotId of slotIds) {
    const g = createGarmentGrid(slotId);
    // Top row of anchors has higher structural attachment (collar / waistband)
    for (let c = 0; c < cols; c++) {
      g.pinned[c] = 1;
    }
    garments.set(slotId, g);
  }

  let activeGrab = null; // { slotId, u, v, startX, startY, curX, curY, boundsW, boundsH }

  function configureSlot(slotId, { tearable, toughness } = {}) {
    const g = garments.get(slotId);
    if (!g) return;
    if (typeof tearable === "boolean") g.tearable = tearable;
    if (typeof toughness === "number" && Number.isFinite(toughness)) {
      g.toughness = clamp(toughness, 0.3, 3.0);
    }
  }

  function startGrab(slotId, u, v, worldX, worldY, boundsW = 280, boundsH = 320) {
    const g = garments.get(slotId);
    if (!g) return false;
    activeGrab = {
      slotId,
      u: clamp(u, 0, 1),
      v: clamp(v, 0, 1),
      startX: worldX,
      startY: worldY,
      curX: worldX,
      curY: worldY,
      boundsW: Math.max(40, boundsW),
      boundsH: Math.max(40, boundsH),
      tornDuringGrab: false,
    };
    return true;
  }

  function updateGrab(worldX, worldY) {
    if (!activeGrab) return null;
    activeGrab.curX = worldX;
    activeGrab.curY = worldY;

    const g = garments.get(activeGrab.slotId);
    if (!g) return null;

    const pullX = worldX - activeGrab.startX;
    const pullY = worldY - activeGrab.startY;
    const pullDist = Math.hypot(pullX, pullY);

    // Apply Gaussian falloff displacement around grabbed UV point
    const maxStretchPx = 135;
    const clampedScale = pullDist > maxStretchPx ? maxStretchPx / pullDist : 1.0;
    const effX = pullX * clampedScale;
    const effY = pullY * clampedScale;

    for (let r = 0; r < rows; r++) {
      const nv = r / (rows - 1);
      // Collar/waistband stretches slightly less than free hem
      const anchorFactor = g.pinned[r * cols] ? 0.38 : 1.0;
      for (let c = 0; c < cols; c++) {
        const nu = c / (cols - 1);
        const du = nu - activeGrab.u;
        const dv = nv - activeGrab.v;
        const dist2 = du * du + dv * dv;
        const weight = Math.exp(-dist2 / 0.14) * anchorFactor;
        const idx = r * cols + c;
        g.dx[idx] = effX * weight;
        g.dy[idx] = effY * weight;
      }
    }

    const tearThresholdPx = 88 * g.toughness * globalToughnessScale;
    g.maxTension = clamp(pullDist / tearThresholdPx, 0, 1.5);

    if (
      tearEnabled &&
      g.tearable &&
      !activeGrab.tornDuringGrab &&
      pullDist >= tearThresholdPx &&
      g.tears.length < 14
    ) {
      activeGrab.tornDuringGrab = true;
      const angle = Math.atan2(pullY, pullX);
      const tear = addTear(activeGrab.slotId, activeGrab.u, activeGrab.v, {
        angle,
        intensity: clamp((pullDist - tearThresholdPx) / 60 + 0.65, 0.5, 1.35),
      });
      // Release part of elastic tension on rip for tactile snap!
      activeGrab.startX = worldX - pullX * 0.35;
      activeGrab.startY = worldY - pullY * 0.35;
      return { torn: true, slotId: activeGrab.slotId, tear, tension: g.maxTension };
    }

    return { torn: false, slotId: activeGrab.slotId, tension: g.maxTension };
  }

  function endGrab() {
    if (!activeGrab) return;
    const g = garments.get(activeGrab.slotId);
    if (g) {
      // Give slight rebound velocity on release
      for (let i = 0; i < g.dx.length; i++) {
        g.vx[i] -= g.dx[i] * 3.5;
        g.vy[i] -= g.dy[i] * 3.5;
      }
      g.maxTension = 0;
    }
    activeGrab = null;
  }

  function addTear(slotId, u, v, opts = {}) {
    const g = garments.get(slotId);
    if (!g) return null;
    const intensity = opts.intensity ?? 0.85;
    const seed = opts.seed ?? ((Math.sin(u * 127.1 + v * 311.7 + g.tears.length * 19.3) * 43758.5453) % 1 + 1) % 1;
    const tear = {
      u: clamp(u, 0.08, 0.92),
      v: clamp(v, 0.08, 0.94),
      radiusU: clamp(0.085 * intensity, 0.045, 0.20),
      radiusV: clamp(0.105 * intensity, 0.055, 0.24),
      angle: opts.angle ?? 0.35,
      seed,
      flapDrop: clamp(14 * intensity, 8, 28),
    };
    g.tears.push(tear);
    g.integrity = clamp(1.0 - g.tears.length * 0.18, 0.0, 1.0);
    for (const fn of tearListeners) {
      fn({ slotId, tear, integrity: g.integrity, tearsCount: g.tears.length });
    }
    return tear;
  }

  function applyImpulse(slotId, impulseX, impulseY, centerU = 0.5, centerV = 0.65) {
    const targets = slotId === "all" ? Array.from(garments.values()) : [garments.get(slotId)].filter(Boolean);
    for (const g of targets) {
      for (let r = 0; r < rows; r++) {
        const nv = r / (rows - 1);
        const freeWeight = 0.25 + 0.75 * nv;
        for (let c = 0; c < cols; c++) {
          const nu = c / (cols - 1);
          const d2 = (nu - centerU) ** 2 + (nv - centerV) ** 2;
          const w = Math.exp(-d2 / 0.35) * freeWeight;
          const idx = r * cols + c;
          g.vx[idx] += impulseX * w;
          g.vy[idx] += impulseY * w;
        }
      }
    }
  }

  function step(dtSeconds, bodyVelocity = { vx: 0, vy: 0 }) {
    const dt = clamp(dtSeconds, 0.001, 0.05);
    const stiffness = 68.0;
    const damping = 9.2;

    for (const [slotId, g] of garments.entries()) {
      const isGrabbed = activeGrab && activeGrab.slotId === slotId;
      for (let r = 0; r < rows; r++) {
        const nv = r / (rows - 1);
        const swayFactor = nv * nv; // hems swing freely!
        for (let c = 0; c < cols; c++) {
          const idx = r * cols + c;
          if (isGrabbed) continue;

          const fx = -stiffness * g.dx[idx] - damping * g.vx[idx] - bodyVelocity.vx * swayFactor * 0.45;
          const fy = -stiffness * g.dy[idx] - damping * g.vy[idx] - bodyVelocity.vy * swayFactor * 0.35;

          g.vx[idx] += fx * dt;
          g.vy[idx] += fy * dt;
          g.dx[idx] = clamp(g.dx[idx] + g.vx[idx] * dt, -145, 145);
          g.dy[idx] = clamp(g.dy[idx] + g.vy[idx] * dt, -145, 145);
        }
      }
    }
  }

  function repairSlot(slotId) {
    const g = garments.get(slotId);
    if (!g) return;
    g.tears.length = 0;
    g.integrity = 1.0;
    g.dx.fill(0);
    g.dy.fill(0);
    g.vx.fill(0);
    g.vy.fill(0);
    g.maxTension = 0;
  }

  function repairAll() {
    for (const slotId of garments.keys()) repairSlot(slotId);
  }

  function setTearEnabled(enabled) {
    tearEnabled = Boolean(enabled);
  }

  function setToughnessScale(scale) {
    globalToughnessScale = clamp(Number(scale) || 1.0, 0.4, 2.5);
  }

  function getSlotState(slotId) {
    return garments.get(slotId) ?? null;
  }

  function getSummary() {
    const summary = {};
    for (const [slotId, g] of garments.entries()) {
      summary[slotId] = {
        integrity: g.integrity,
        tearsCount: g.tears.length,
        maxTension: g.maxTension,
        tearable: g.tearable,
      };
    }
    return {
      tearEnabled,
      toughnessScale: globalToughnessScale,
      activeGrab: activeGrab ? { slotId: activeGrab.slotId, u: activeGrab.u, v: activeGrab.v } : null,
      slots: summary,
    };
  }

  function onTear(fn) {
    tearListeners.add(fn);
    return () => tearListeners.delete(fn);
  }

  return {
    cols,
    rows,
    configureSlot,
    startGrab,
    updateGrab,
    endGrab,
    addTear,
    applyImpulse,
    step,
    repairSlot,
    repairAll,
    setTearEnabled,
    setToughnessScale,
    getSlotState,
    getSummary,
    onTear,
  };
}
