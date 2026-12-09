# v13.6 — live browser audit continuation (partial)

This is an incremental pass after `REVIEW_FIXES_13.2.md`–`13.5.md`. It does **not** accept any pin or garment fit, and it is not a completion report.

## Animation/IK changes in this pass

- Removed the two-manual-arm early exit from `sanitizeAnimatedPose`; the remaining animation post-processing now runs while both manual arm IK targets are active. Per-arm mocap corrections remain disabled for manual targets.
- The previous clap path aligned wrist orientation but only used the hand-pair collision code to push wrists apart. Added a narrowly gated, character-local wrist convergence for `clapping`: it only engages when both mocap wrists are already near each other, at chest height and in front of the torso. It preserves the source motion outside that region, keeps a small left/right wrist separation, and does not run for manual IK or `surprised`.
- During clap-like wrist correction, the target hand basis aligns inward-facing palms and upward fingers in the rotated character frame. Exported the existing basis conversion helper for tests.
- Added JS regressions for two-manual-arm post-processing, rotated clap hand basis, and near-chest convergence versus distant wrists.

## Live browser observation

The actual preview server on port 4174 loaded the VRM and the `clapping.vrma` clip in headless Chromium using the bundled Amazon Linux libraries from `/tmp`; the earlier missing `libnspr4.so` was resolved for this run. The viewport capture includes the saved 14-pin panel and the model. Clean sequential clapping frames are in:

- `preview/annotations/qa-vrma-clapping-clean-0.png`
- `preview/annotations/qa-vrma-clapping-clean-1.png`
- `preview/annotations/qa-vrma-clapping-clean-2.png`

The hands now approach and meet in the captured sequence. In the close contact frame they still look somewhat folded/interlaced rather than a clearly flat, anatomically convincing palm clap; this remains a partial improvement, not visual acceptance. The captures are snapshots, not a video, and do not establish natural rebound over a full clip cycle.

A front/back underwear preview was captured at `preview/annotations/qa-lingerie_garter-front.png` and `qa-lingerie_garter-back.png`. The back close-up still shows an uneven/dark lower edge and must be investigated across nearby poses before any geometry change. No shell thickness was increased in this pass.

## Validation and remaining work

- `node --test tests/*.mjs`: **5 passed**.
- `.venv/bin/python -m pytest -q`: **47 passed**.
- `git diff --check`: passed.
- The page booted without fatal JS errors during browser capture; browser console emitted VRMA spec-version warnings on the smoke pass.
- All 14 saved annotations were present in the live UI, but this pass did **not** walk each annotation camera/state individually. Sitting, full-cycle walk/run/spin, physical cloth intermediates, all garment surfaces, side/three-quarter views, and mobile-quality behavior remain unverified. Do not treat the pins' statuses or these sampled captures as acceptance.

## Follow-up audit — pins 1 and 4–8, 12–14 (still partial)

### v13.7 follow-up — spin hair spring stability

- A live browser A/B comparison identified the hair spring simulation as the main source of the sharp/folded strand burst in `spin_dance`; simply changing custom wind, stiffness and damping did not resolve it. Holding only the 63 hair spring joints at their bind orientations during the pirouette produced a visibly smoother fall of the hair while it continues to follow the animated head. On leaving the clip, the joints are reseeded and restored to the SpringBoneManager. Browser transition check: manager held 24 non-hair joints during spin and returned to 87 total in idle; every hair joint was present again.
- Implemented this narrow spin-only hold in `preview/character3d/hair-physics.js`; viewport disposal also releases the hold defensively. Version/cache marker is now v13.7. New live captures: `preview/annotations/qa-pin-13-spin-v137-front-50.png` and `qa-pin-13-spin-v137-back-50.png`.
- Added `tests/test_hair_physics_spin.mjs`; current validation: `node --test tests/*.mjs` **9 passed**, Python **47 passed**, `git diff --check` passed. This addresses the visible hair burst, not full pin #13 acceptance: limb/glute silhouettes and other spin phases still need review.

- Pins #13–14: the browser `spin_dance` clip (1.667 s) was inspected at five normalized phases and then again at a steady-state middle phase from front and rear. The limb silhouette varies substantially through the turn; these frames alone do not confirm a dislocation, so #13 remains open. A separate conspicuous issue is the hair spring system producing very sharp, folded/spiked strand shapes at the middle phase; investigate this rather than treating the pose as accepted. For #14, runtime surface sampling at 16 times (0.1–1.6 s in 0.1 s increments) found panty vertices within 0.8 mm of skin ranging from **0 to 181** of about 2.2–2.6k outer vertices; this is proximity evidence, not signed penetration. The panties remain visually very tight through the high-flexion part of the turn. Captures include `preview/annotations/qa-pin-13-spin-front-30.png`, `qa-pin-13-spin-front-50.png`, `qa-pin-13-spin-steady-front-50.png`, and `qa-pin-13-spin-steady-back-50.png`.

- Pin #12 was inspected in browser front, side, and rear views while the real `run` clip played with the saved `bra_panties` outfit. Close clothing/skin contact remains visually apparent near the hip/leg opening; the screenshots do not alone prove mesh intersection. Runtime pose dumps at 0.10, 0.20, 0.30, 0.40, and 0.49 s measured panty outer-shell vertices within 0.8 mm of skin: **101, 51, 82, 52, 18** respectively (about 2.4k outer vertices per sample). The bra also has many close contacts (582–1041) and needs separate fit work. Sweeping the panty pose-ease morph 0–1 on four run frames increased close-vertex counts at every nonzero tested weight, so it remains disabled; this is not a visual fix. Captures: `preview/annotations/qa-pin-12-run-front-1.png`, `qa-pin-12-run-side-2.png`, `qa-pin-12-run-rear-3.png` (additional phase captures are alongside them).

- Pin #8 was replayed in the real browser at several points of the 0.767 s `walk` clip (`bra_panties`), using frontal, side, and saved high rear camera angles. The front/rear projections show strong silhouette overlap during the stride; the side view near phase 0.47 shows the legs separated in depth. This does not establish a mesh intersection, but the visible result still resembles the user's report and is not accepted. Captures: `preview/annotations/qa-pin-08-walk-front-mid-v3.png` and `qa-pin-08-walk-side-mid-v3.png`.
- A temporary stronger knee-spread constraint raised the sampled minimum lower-leg-joint distance in the offline simulation but did not materially improve the browser silhouette; that experiment was reverted rather than kept as an unverified visual fix. The original walk issue remains open.

- Replayed pin #1 in the live browser using its inferred `handshake` pose. A fresh front and three-quarter view shows the extended hand outside the torso silhouette, but the open hand and absence of a partner leave the handshake itself ambiguous; this is not accepted. Captures: `preview/annotations/qa-pin-01-handshake-current.png` and `qa-pin-01-handshake-three-quarter.png`.

- Restored target outfits while selecting saved pins: #4 `street_casual`, #5–6 `gothic_canon`, #7 `street_casual`; the saved notes themselves are unchanged. Live browser screenshots are `preview/annotations/qa-pin-04-live.png` and `qa-pin-05/06/07-context-autorestore.png`.
- #4: front view shows the raised hand no longer blocking the mouth, but it still reads more as a hand laid across the upper chest than a clear choker pinch. Lowered the `fix_choker` contact target by 35 mm to move away from the chin; this is a partial visual improvement, not acceptance. Requires a close three-quarter check and likely further finger/contact refinement.
- #5–6: the fingers visibly meet the opposite cuff and are more distinct in the saved front captures, but the forearm still crosses the chest; front-only images cannot establish absence of penetration or validate elbow/forearm shape from side angles. Not accepted.
- #7: both hands are visibly separated on the front-side skirt/hip region, but do not clearly read as grasping the skirt hem. Not accepted; adjust/check from close front and three-quarter views before concluding.
- `preview/app.js`, `preview/index.html`, `preview/character3d/vrm-character-viewport.js`, and `preview/assets/vrm/manifest.json` cache/version labels now point to v13.6 so the reviewed runtime modules reload consistently.
- Latest validation after this follow-up: `node --test tests/*.mjs` **7 passed**, `.venv/bin/python -m pytest -q` **47 passed**, `git diff --check` passed. These results do not replace the outstanding visual checks above.
