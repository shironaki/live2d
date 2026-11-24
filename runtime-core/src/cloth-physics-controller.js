/**
 * Interactive 2D Localized Mass-Spring & Progressive Slit-Tearable Cloth Controller (v6.0).
 *
 * Simulates a coupled structural + home-tether mass-spring vertex mesh (cols x rows)
 * per garment slot so clothing reacts with:
 *  - tight, localized pinch-and-tent stretching around the exact grabbed UV spot,
 *  - coupled Laplacian neighbor spring smoothing (no rigid block shifts),
 *  - realistic elastic snap-back + gravity flap sag when torn,
 *  - directional fibrous slit tearing perpendicular to the pull tension axis,
 *    with physical edge parting (`restDx`, `restDy`) so torn fabric edges gape open.
 */
function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

export function createClothPhysicsController(options = {}) {
  const cols = options.cols ?? 13;
  const rows = options.rows ?? 15;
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
      restDx: new Float32Array(count), // Permanent parting/sag of torn fabric flaps
      restDy: new Float32Array(count),
      pinned: new Uint8Array(count),
      tears: [], // { u, v, radiusU, radiusV, angle, pullAngle, seed, flapDrop, slitLenU, slitWidthV }
      integrity: 1.0,
      maxTension: 0.0,
      toughness: 1.0,
      tearable: slotId !== "underwear",
    };
  }

  for (const slotId of slotIds) {
    const g = createGarmentGrid(slotId);
    // Collar / waistband top row is anchored more firmly to the body
    for (let c = 0; c < cols; c++) {
      g.pinned[c] = 1;
    }
    garments.set(slotId, g);
  }

  let activeGrab = null;

  function configureSlot(slotId, { tearable, toughness } = {}) {
    const g = garments.get(slotId);
    if (!g) return;
    if (typeof tearable === "boolean") g.tearable = tearable;
    if (typeof toughness === "number" && Number.isFinite(toughness)) {
      g.toughness = clamp(toughness, 0.3, 3.0);
    }
  }

  function startGrab(slotId, u, v, worldX, worldY, boundsW = 280, boundsH = 320, partKey = null) {
    const g = garments.get(slotId);
    if (!g) return false;
    activeGrab = {
      slotId,
      partKey,
      u: clamp(u, 0, 1),
      v: clamp(v, 0, 1),
      startX: worldX,
      startY: worldY,
      curX: worldX,
      curY: worldY,
      boundsW: Math.max(40, boundsW),
      boundsH: Math.max(40, boundsH),
      tornCountThisGrab: 0,
    };
    return true;
  }

  function bakeTearParting(g, tear) {
    // Vertices flanking opposite sides of the slit recoil apart + lower edge sags slightly!
    const cosP = Math.cos(tear.pullAngle);
    const sinP = Math.sin(tear.pullAngle);
    for (let r = 0; r < rows; r++) {
      const nv = r / (rows - 1);
      const anchorScale = g.pinned[r * cols] ? 0.25 : 1.0;
      for (let c = 0; c < cols; c++) {
        const nu = c / (cols - 1);
        const du = nu - tear.u;
        const dv = nv - tear.v;
        const dist2 = du * du + dv * dv;
        const near = Math.exp(-dist2 / 0.022) * anchorScale;
        if (near < 0.02) continue;
        // Signed projection along pull direction separates the two sides of the slit!
        const proj = du * cosP + dv * sinP;
        const side = proj >= 0 ? 1 : -1;
        const idx = r * cols + c;
        g.restDx[idx] = clamp(g.restDx[idx] + cosP * side * 6.5 * near, -24, 24);
        g.restDy[idx] = clamp(
          g.restDy[idx] + sinP * side * 6.5 * near + (nv > tear.v ? tear.flapDrop * 0.45 * near : 0),
          -18,
          32,
        );
      }
    }
  }

  function addTear(slotId, u, v, opts = {}) {
    const g = garments.get(slotId);
    if (!g) return null;
    const intensity = opts.intensity ?? 0.85;
    const seed =
      opts.seed ??
      (((Math.sin(u * 127.1 + v * 311.7 + g.tears.length * 19.3) * 43758.5453) % 1) + 1) % 1;
    const pullAngle = opts.pullAngle ?? opts.angle ?? 0.35;
    // Fabric rips perpendicular to tensile stress (or slightly diagonal along weave grain)
    const grainJitter = (seed - 0.5) * 0.36;
    const slitAngle = opts.angle !== undefined && opts.pullAngle === undefined
      ? opts.angle
      : pullAngle + Math.PI * 0.5 + grainJitter;

    const tear = {
      partKey: opts.partKey || null,
      u: clamp(u, 0.07, 0.93),
      v: clamp(v, 0.07, 0.94),
      radiusU: clamp(0.092 * intensity, 0.050, 0.19),
      radiusV: clamp(0.022 * intensity, 0.012, 0.048), // Realistic narrow fibrous fabric slit!
      angle: slitAngle,
      pullAngle,
      seed,
      flapDrop: clamp(14 * intensity, 7, 26),
    };
    g.tears.push(tear);
    g.integrity = clamp(1.0 - g.tears.length * 0.16, 0.0, 1.0);
    bakeTearParting(g, tear);

    for (const fn of tearListeners) {
      fn({ slotId, tear, integrity: g.integrity, tearsCount: g.tears.length });
    }
    return tear;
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

    // Localized pinch cone: stretches fabric around the grabbed spot while edges stay fitted!
    const maxStretchPx = 92;
    const clampedScale = pullDist > maxStretchPx ? maxStretchPx / pullDist : 1.0;
    const effX = pullX * clampedScale;
    const effY = pullY * clampedScale;
    const aspect = clamp(activeGrab.boundsW / Math.max(40, activeGrab.boundsH), 0.45, 2.2);

    for (let r = 0; r < rows; r++) {
      const nv = r / (rows - 1);
      const collarPin = g.pinned[r * cols] ? 0.22 : 0.45 + 0.55 * Math.sin(Math.min(1, nv * 1.25) * Math.PI * 0.5);
      for (let c = 0; c < cols; c++) {
        const nu = c / (cols - 1);
        const du = (nu - activeGrab.u) * aspect;
        const dv = nv - activeGrab.v;
        const dist2 = du * du + dv * dv;
        // Sharp local pinch + gentle surrounding fabric tension tent
        const pinch = 0.76 * Math.exp(-dist2 / 0.024) + 0.24 * Math.exp(-dist2 / 0.095);
        const weight = pinch * collarPin;
        const idx = r * cols + c;
        g.dx[idx] = g.restDx[idx] + effX * weight;
        g.dy[idx] = g.restDy[idx] + effY * weight;
      }
    }

    const tearThresholdPx = 76 * g.toughness * globalToughnessScale;
    g.maxTension = clamp(pullDist / tearThresholdPx, 0, 1.5);

    if (
      tearEnabled &&
      g.tearable &&
      activeGrab.tornCountThisGrab < 3 &&
      pullDist >= tearThresholdPx &&
      g.tears.length < 16
    ) {
      activeGrab.tornCountThisGrab += 1;
      const pullAngle = Math.atan2(pullY, pullX);
      // Slight UV advance along pull vector for progressive rips
      const shiftU = clamp(activeGrab.u + (pullX / Math.max(80, activeGrab.boundsW)) * 0.16, 0.08, 0.92);
      const shiftV = clamp(activeGrab.v + (pullY / Math.max(80, activeGrab.boundsH)) * 0.16, 0.08, 0.93);
      const tear = addTear(activeGrab.slotId, shiftU, shiftV, {
        partKey: activeGrab.partKey || null,
        pullAngle,
        intensity: clamp((pullDist - tearThresholdPx) / 55 + 0.78, 0.6, 1.4),
      });
      // Tactile snap-release when threads rip, allowing continued drag to rip further!
      activeGrab.u = shiftU;
      activeGrab.v = shiftV;
      activeGrab.startX = worldX - pullX * 0.28;
      activeGrab.startY = worldY - pullY * 0.28;
      for (let i = 0; i < g.vx.length; i++) {
        g.vx[i] -= effX * 2.2;
        g.vy[i] -= effY * 2.2;
      }
      return { torn: true, slotId: activeGrab.slotId, tear, tension: g.maxTension };
    }

    return { torn: false, slotId: activeGrab.slotId, tension: g.maxTension };
  }

  function endGrab() {
    if (!activeGrab) return;
    const g = garments.get(activeGrab.slotId);
    if (g) {
      for (let i = 0; i < g.dx.length; i++) {
        g.vx[i] -= (g.dx[i] - g.restDx[i]) * 4.2;
        g.vy[i] -= (g.dy[i] - g.restDy[i]) * 4.2;
      }
      g.maxTension = 0;
    }
    activeGrab = null;
  }

  function applyImpulse(slotId, impulseX, impulseY, centerU = 0.5, centerV = 0.65) {
    const targets = slotId === "all" ? Array.from(garments.values()) : [garments.get(slotId)].filter(Boolean);
    for (const g of targets) {
      for (let r = 0; r < rows; r++) {
        const nv = r / (rows - 1);
        const freeWeight = g.pinned[r * cols] ? 0.12 : 0.22 + 0.78 * nv;
        for (let c = 0; c < cols; c++) {
          const nu = c / (cols - 1);
          const d2 = (nu - centerU) ** 2 + (nv - centerV) ** 2;
          const w = Math.exp(-d2 / 0.28) * freeWeight;
          const idx = r * cols + c;
          g.vx[idx] += impulseX * w;
          g.vy[idx] += impulseY * w;
        }
      }
    }
  }

  function step(dtSeconds, bodyVelocity = { vx: 0, vy: 0 }) {
    const dt = clamp(dtSeconds, 0.001, 0.05);
    const homeStiffness = 64.0;
    const shearCoupling = 26.0;
    const damping = 9.0;

    for (const [slotId, g] of garments.entries()) {
      const isGrabbed = activeGrab && activeGrab.slotId === slotId;
      if (isGrabbed) continue;

      for (let r = 0; r < rows; r++) {
        const nv = r / (rows - 1);
        const swayFactor = g.pinned[r * cols] ? 0.08 : nv * nv;
        for (let c = 0; c < cols; c++) {
          const idx = r * cols + c;
          const targetX = g.restDx[idx];
          const targetY = g.restDy[idx];

          // 4-neighbor structural Laplacian coupling keeps cloth surface silky smooth
          let sumNx = 0;
          let sumNy = 0;
          let nCount = 0;
          if (c > 0) { sumNx += g.dx[idx - 1]; sumNy += g.dy[idx - 1]; nCount++; }
          if (c < cols - 1) { sumNx += g.dx[idx + 1]; sumNy += g.dy[idx + 1]; nCount++; }
          if (r > 0) { sumNx += g.dx[idx - cols]; sumNy += g.dy[idx - cols]; nCount++; }
          if (r < rows - 1) { sumNx += g.dx[idx + cols]; sumNy += g.dy[idx + cols]; nCount++; }

          const lapX = nCount > 0 ? sumNx / nCount - g.dx[idx] : 0;
          const lapY = nCount > 0 ? sumNy / nCount - g.dy[idx] : 0;

          const fx =
            -homeStiffness * (g.dx[idx] - targetX) +
            shearCoupling * lapX -
            damping * g.vx[idx] -
            bodyVelocity.vx * swayFactor * 0.48;
          const fy =
            -homeStiffness * (g.dy[idx] - targetY) +
            shearCoupling * lapY -
            damping * g.vy[idx] -
            bodyVelocity.vy * swayFactor * 0.38;

          g.vx[idx] += fx * dt;
          g.vy[idx] += fy * dt;
          g.dx[idx] = clamp(g.dx[idx] + g.vx[idx] * dt, -120, 120);
          g.dy[idx] = clamp(g.dy[idx] + g.vy[idx] * dt, -120, 120);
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
    g.restDx.fill(0);
    g.restDy.fill(0);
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
