# v13.0 — historical first-pass status (superseded by `REVIEW_FIXES_13.1.md`)

> Chained on v12.9 (fc94548). Nothing below is user-accepted; live confirmation required per pin.

## What changed in v13.0

### 3D asset rebuild (Ai_Canonical_3D.vrm = v13.0, 13.82 MB)
- **New morph target `Ai_Panties_PoseEase`** on the `M_Ai_Panties_3D` primitive (builder:
  `panties_pose_ease_deltas()` in `tools/garment_3d_sculptor.py`; wired in `tools/build_ai_vrm_3d.py`;
  exported `mesh.weights=[0]`, `targetNames`). It LIFTS the center gusset **+21 mm** out of the thigh
  sandwich and INFLATES the three strain zones (under-butt bridge +13 mm, side panels +10.5 mm,
  front crest +9.5 mm). Verified present in the built VRM (accessor 203, 4810 verts).
- Runtime driver: `_updatePantyPoseEase()` in `vrm-character-viewport.js` — per-frame smoothed
  influence by locomotion mode (idle 0 · walk/catwalk 0.35 · run 0.6 · jump 0.5 · sit 1.0 · spin 0.9 ·
  stretch 0.45 · clapping 0.25 · others 0.1–0.2). QA harness (`/tmp/qa_clip.mjs`) drives the same
  influence for offline measurements.
- **Why**: the static shell gets sandwiched between the thighs past ~60° hip flexion —
  signed-depth penetration measured **median 2.8 mm / max 12.2 mm (sit)** and
  **median 3.8 mm / max 13.4 mm (spin)** over ~700–1400 shell verts. No static offset fixes that.
- Measured after morph (frame 60/84/15): OUTER<1 mm = 207 (sit) / 147 (spin) / 221 (run) —
  the residual contacts migrate to the leg-opening RIM band (frac≈0.41, y[0.89..0.99]) which a
  static shell cannot clear by construction. **Honest: this does NOT "fix" pins 10/12/14 —
  it adds real clearance and is strictly better; the rim sandwich itself needs cloth-sim
  (or a Variant-B high-rise shell swap), which is next-level work.**
- In idle the morph influence is 0 → slim fit unchanged.

### Contact poses / UI (JS only)
- Pin 5/6 (`fix_sleeve` "киста вывернута" / рука вливается в грудь): new `cuff_hold` gesture
  (ring/pinky retain curl, index relaxed), right hand rolled laterally onto the **top** of the left
  cuff (back of hand toward camera) instead of the twisted under-grip. Verified visually.
- Pin 2 (`touch_cheek` «щеку не трогает»): wrist offset −0.048→−0.038 and finger direction
  steepened (0.20/0.82/0.52) so the palm lands ON the cheek; pole pushed out-forward.
- Pin 3 (`fix_hair` «рука сливается с волосами/с головой»): ear-anchor pushed to
  172 mm out / 78 mm up / 82 mm fwd — hand now rests ON TOP of the side-hair shell,
  clear of the head. Verified visually.
- Pin 9 annotation-card placeholder no longer hardcodes «Кожаная косуха» (now «3D-метка»);
  the editor header itself always showed the pin's real garment (`garmentRu · boneName`).
- Walk arms: hand push-out sphere 0.020→0.022, forearm segment push 0.020→0.024 in
  `sanitizeAnimatedPose()`. walk_45 armR min measured 2.1→3.1 mm.
- cache-bust `?v=13.0`; title/HUD/badge «v13.0»; `manifest.json` → 13.0.0.

## What is NOT fixed (honest)
1. Pin 10/12/14 panty↔body: residual rim-band contact persists (see above) — needs cloth sim / Variant-B mesh; planned under «новый уровень».
2. Pin 9 shoulder "ломается форма плеч": shoulders read acceptable in all offline sit frames I can render (back/3/4/pin-cam); no pose/limit fix exists for deltoid weight-painting. Needs live orbit + possibly a deformation variant — not done. Pin placement difficulty in that view is a UX matter, not a mesh bug I can see offline.
3. Pin 13 "ноги так словно вывих": the knee-spread guard already applies to all clips; the extreme leg rotation is baked into `spin_dance.vrma` itself and may require clip retargeting — not done. The glute-region panty ease is improved via the morph (see above).
4. Audit "arms inside torso" metric (walk): the residual ~60–70 «inside» verts are the inner deltoid/armpit web that is anatomically overlapping but invisible from any outside view (measured depth is into the torso interior under the arm crease). Not visually interpenetrating; metric cannot reach 0 for this topology.
5. Pin 2 "рука становится узкой": IK twist pinch on the slim forearm mesh — pose-level, not mesh-level; no fix in this pass.
6. Pins 1–7 review cameras are steep high-angle shots; forward reaches foreshorten badly there. Live orbit review is the intended surface — please judge from the live preview.
7. Poses validated by offline rasterization only; never in a live browser by me.

## Acceptance
All 14 pins remain OPEN. Live sign-off per pin is the only acceptance.
