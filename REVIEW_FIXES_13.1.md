# v13.1 follow-up — status of the 14 review pins

Status: **implemented and pushed on the existing open PR branch; not accepted**. Offline QA is not a substitute for the user's live 14-pin re-walk. The open items below remain open until that walk.

## This follow-up

- Panty shell guard increased from 3.6 mm to 6.0 mm in the rest-space skin guard (the outer shell target is 1.4 mm beyond the guard). Rebuilt `Ai_Canonical_3D.vrm` and the companion panties GLB as v13.1.
- PoseEase is now conservative and data-driven: retained only for walk/run (run=0.60); disabled for sit/spin and unmeasured modes. QA had shown the old nonzero sit/spin weights were harmful. In frame samples with v13.1 geometry, OUTER<1 mm panty vertices were **sit 143** (v12.8 reference 187), **spin frame 84: 54** (reference 75), **run frame 15: 166** (reference 259). Spin frame 24 was 137; this is not a whole-clip guarantee.
- Added a spin-only maximum knee-span correction. At the marked frame 84, knee-center distance reduced from about **0.347 m to 0.275 m**; the hip turn and knee bend are not clamped.
- Pin 2 cheek-contact IK sends less twist through the lower forearm (38% instead of 55%); remainder stays at the wrist. Current pin-camera render shows palm/fingers on cheek.
- Pin 5/6 `fix_sleeve`: left hand uses a relaxed preset while right hand grips, and the left cuff target moved from navel to upper chest. The current render reads as hands at the upper chest/arm; it is **not yet unmistakably a sleeve-cuff adjustment**. Keep this item open for user judgment.
- Pin 9 target labels now derive from the pinned material/bone, so legacy pins on the body are not falsely labeled as a leather jacket. Forearm touch-zone labels now say “Предплечье Аи” rather than “Рукав кожаной косухи” when the item may not be equipped.
- Cache-bust/title/version bumped to 13.1.

## Pin-by-pin honest status

| Pin | Result now | Remaining / acceptance |
|---:|---|---|
| 1 | Handshake pose from v12.9 remains. | No new defect found offline; confirm the gesture reads correctly in live orbit. |
| 2 | Palm contacts cheek; lower-forearm twist reduced. | Pinch/narrowness improved in the pose, but the forearm is not re-meshed. Live side view needed. |
| 3 | Hand sits on side-hair shell, clear of head in pin-camera QA. | Live orbit still needed. |
| 4 | Choker pose from v12.9 remains. | Live confirm. |
| 5 | Cuff hold moved up and hands given distinct roles. | Current raster still reads as upper-chest/arm hold, not unmistakable cuff-fixing. **Not fully solved.** |
| 6 | Same updated cuff-hold pose. | Same limitation as pin 5; **not fully solved.** |
| 7 | Skirt-side hem pose from v12.9 remains. | Live confirm. |
| 8 | Walk knee clearance guard and arm push-out remain; earlier walk arm metrics were shallow and not visibly penetrating. | Need live crossed-leg gait check; static frame metrics alone do not prove separation throughout the cycle. |
| 9 | False jacket text removed from annotation UI; pin editor/list show body material + actual bone. | Offline shoulder silhouette looked acceptable; marker placement difficulty remains a live UX check. |
| 10 | Sit shell clearance improved: 143 OUTER<1 mm (reference 187). | Back raster still shows a dark compressed-looking center edge. **Visual seam not fully resolved.** |
| 11 | Shell/body clearance improved in sit as above. | Glute contour itself is still not independently deformation-corrected; the sitting back view remains a live judgment. |
| 12 | Run clearance improved: 166 OUTER<1 mm (reference 259). | Extreme close-up still shows an uneven/dark leg-opening/waist edge. **Not fully resolved visually.** |
| 13 | Spin knee span constrained (0.347→0.275 m at frame 84); pirouette visual is less split; glute/panty clearance improved (54 vs 75 at frame 84). | The source clip still has a strong diagonal leg extension; inspect full spin live. Other spin frames have different contact counts (frame 24: 137). |
| 14 | Spin panty shell clearance improved at frame 84 (54 OUTER<1 mm vs 75 reference). | Rear spin raster still shows the center/leg-opening dark edge; not a complete visual fix. |

## Validation

- `.venv/bin/python -m pytest -q` — **43 passed**.
- `node --check` on changed JavaScript modules — passed.
- `git diff --check` and JSON parse of `preview/assets/vrm/manifest.json` — passed.
- 3D pose QA used the existing headless VRMA harness plus `tools/measure_panty_clearance.py` and `tools/rasterize_3d.py`; **no browser/live-user acceptance was performed**.

All 14 pins remain open pending live sign-off. No files were shared to Dropbox or Google Drive.
