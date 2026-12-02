# v12.8 / v12.9 — Pin pass status (honest, updated 2026-12-02)

> Status after this pass, before ANY live sign-off by the user. Nothing in this
> file is a claim of "fixed" — live confirmation in the preview is the only acceptance.

## What changed

### Asset rebuild (v12.8, VRM bytes)
- Panty shell: back-fold seam thickened (`d_out` +0.0055→0.0070, wider mask), side
  band +0.0028→+0.0042, trim raised — targets pin #10/#12/#14 glute-fold clipping.
  Measured result: **NOT sufficient** — sit_60 still shows 187 outer verts < 1 mm
  (min 0.01 mm), spin_84 shows 75 verts < 1 mm (min 0.03 mm). Offset-inflation is
  a dead end for the glute fold; requires cloth-sim or mesh Variant B/C.

### Contact poses (v12.9, JS only — no VRM rebuild)
- Pin 1 (handshake, "переливается с грудью"): target moved from chest±0.22/z+0.37 to
  **±0.345 lateral, waist height (chest.y−0.125), z+0.28**, elbow pole pushed out to
  −0.43/−0.19/−0.06. Forearm no longer crosses the bust silhouette from front views;
  verified offline (`/tmp/v12_6_qa/v130_handshake_front.png`). Offline dumps confirm
  the pose engages (baked hand cluster at (−0.22, 1.12, 0.38)).
- Pin 2 (touch_cheek, "рука узкая, ладонь неестественная"): pole vector pushed
  out-forward (−0.30/−0.06/+0.26), finger direction steepened; palm-on-cheek cup
  reads naturally now (offline: `/tmp/v12_6_qa/v129_touch_cheek_front.png`).
- Pin 4 (fix_choker, "рука сливается с телом"): elbow pole pushed out to
  (−0.40 / chest.y−0.02 / +0.24); wrist offset −0.054→−0.048. Hand sits at the
  throat clear of the chest (offline: `/tmp/v12_6_qa/v129_fix_choker_front.png`).
- Pin 7 (fix_skirt, "руки сливаются с телом"): reworked to an explicit side-seam
  **hem pinch** — palms on the hip sides, fingers hooked UP-forward over the hem
  edge, elbows pushed out/back (offline: `/tmp/v12_6_qa/v131_fix_skirt_front.png`).
- Pin 3 (fix_hair) and pin 5/6 (fix_sleeve) were already visually engaging; anchors
  unchanged this turn.
- Pin focus bug (pin click restores locomotion + contact pose + outfit) landed earlier
  in 831c9dd.
- Pin 8 (walk knee-spread) from v12.7 stands; re-measured unchanged (legs 13.7 mm
  clear, 0 overlaps; walk arm micro-gaps 1.6–2.1 mm with 32–37 verts under the
  audit threshold — unchanged by this pass).
- Cache-bust bumped to `?v=12.9` across index/app/viewport; title/HUD/badge show v12.9.

## Known remaining issues (not fixed)
1. Panty ↔ body <1 mm contact in sit / spin_dance persists (Variant B/C territory).
2. Walk arm-through-torso micro-gaps persist (32–37 audit verts, 1.6–2.1 mm).
3. The 14 review cameras (pins 1–7) are steep high-angle shots (cam y≈3.11,
   fov 25.1°). Any forward reach foreshortens badly from that angle — several
   "broken" pins look acceptable from normal orbit angles. Live orbit is the
   intended review surface; do not judge the pose from the pin camera alone.
4. Poses were validated by offline rasterization only (`tools/rasterize_3d.py`),
   never in a live browser. Camera/physics differences are possible.

## Acceptance
Nothing above is user-accepted. The 14 pins stay open until the user re-walks
them live and signs off per pin.
