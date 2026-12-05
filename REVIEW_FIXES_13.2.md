# v13.2 — latest pin-status pass

This pass is live in the preview on port **4174**. Status badges in the annotation drawer are attached to all 14 saved pins. A green/offline badge means the corresponding pose/UI change passed this offline review; it is not user acceptance.

## Changes in v13.2

- **Pins 5/6:** retuned `fix_sleeve` so the left forearm is brought across the torso and the right hand grips the left wrist near the cuff. Left hand is relaxed; right hand uses the cuff grip. Current pin-camera render now reads as one hand holding/adjusting the opposite wrist rather than both hands clasped on the belly. Marked corrected offline, pending live confirmation.
- **Pin 11:** increased glute projection in the body sculpt from 9.5 mm to 14.5 mm, localized to the posterior hip mask. This is a modest contour correction, not a full pose-specific body morph.
- **Pins 10/12/14:** raised the panty shell skin guard from 6 to 8 mm. This nudged measured close-contact counts down in sit/spin, while run rose slightly but remains below the v12.8 reference.
- **Pin labels:** dynamic body/bone targets and forearm labels from v13.1 retained; the drawer now shows explicit status badges for the saved pin set.
- Built `Ai_Canonical_3D.vrm` v13.2 (13.82 MB); page/cache version is v13.2.

## Latest measurements (one sampled frame per pose)

| Pose | OUTER panty vertices <1 mm | v12.8 reference | Delta |
|---|---:|---:|---:|
| sit, frame 60 | 141 | 187 | −46 |
| spin, frame 84 | 58 | 75 | −17 |
| run, frame 15 | 175 | 259 | −84 |
| walk, frame 45 | 178 | no comparable baseline | — |

These counts are samples, not a whole-cycle guarantee. Walk_45 arm clearances remain 3.1 mm / 1.6 mm; knee-to-knee is 13.7 mm with no detected overlap.

## Pin badges

**✅ Corrected in offline QA** · **🟡 Partial / requires live inspection** · **🔴 Not corrected**

| Pin | Status | Remaining caveat |
|---:|:---:|---|
| 1 | ✅ | Live orbit confirmation. |
| 2 | 🟡 | Cheek contact fixed; forearm silhouette still needs side-view/user confirmation. |
| 3 | ✅ | Hand-on-hair contact shown in offline pin camera; live orbit confirmation. |
| 4 | ✅ | Choker pose from v12.9; live confirmation. |
| 5 | ✅ | Wrist/cuff grasp reads clearly in current offline pin-camera frame; jacket/sleeve-equipped live check. |
| 6 | ✅ | Same cuff pose; confirm the wrist shape in live orbit. |
| 7 | ✅ | Skirt-side hem pose from v12.9; live confirmation. |
| 8 | 🟡 | Measured walk frame separates knees; inspect the full gait cycle live. |
| 9 | 🟡 | False jacket label removed and shoulder looked acceptable offline; marker placement UX remains unverified live. |
| 10 | 🟡 | Clearance count improved; dark/compressed-looking underwear edge still visible in close back views. |
| 11 | 🟡 | Glute projection increased; sitting contour still needs a hair-free live rear/three-quarter view. |
| 12 | 🟡 | Run count improved; dark/uneven edge remains visible in the pin close-up. |
| 13 | 🟡 | Knee span reduced in marked frame; strong diagonal leg extension persists in some spin frames. |
| 14 | 🟡 | Spin count improved; dark edge at the center/leg opening is not fully resolved. |

No pin is user-accepted yet. Please re-walk all 14 in the live preview; use the status badges to distinguish offline corrections from partials. Any pin you still see unchanged remains my bug to fix.

## Validation

- `.venv/bin/python -m pytest -q`: **43 passed**.
- JS syntax checks, manifest JSON parse, and `git diff --check`: passed.
- Headless VRMA dump/clearance/raster QA only; this is not browser or user acceptance.
