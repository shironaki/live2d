# v13.3 — historical screenshot review (superseded)

This pass is superseded by `REVIEW_FIXES_13.4.md`. Its camera clamp was unrelated to the user's reported rendering defects and was reverted; do not treat that change as current or as a fix.

## What the screenshots establish

- **image-41, image-46, image-48, image-52, image-53:** strong bright/dark contour bands make the skin/clothing boundaries and narrow edges look heavy; several close views also show arms/hands crowded against the torso or one another.
- **image-42 and image-43:** the camera can reach an intrusive below/inside-clothing view and very tight close-ups.
- **image-45…image-48:** sleeve, hand, hair and torso silhouettes are crowded in the raised-arm poses; these screenshots do not establish that every overlap is fixed by changing outlines alone.
- **image-49:** the choker band has visibly jagged top and bottom edges.
- **image-50 and image-51:** cheek-contact hand shape/contact needs visual re-check; do not infer acceptance from the earlier offline status.

## Implemented in this pass

1. **Choker cut geometry:** replaced the vertex-snap cut, which left full triangles pinched onto the cut plane, with actual triangle clipping to the neck band. This creates interpolated edge vertices and interpolates UVs and skin weights. Rebuilt the main VRM and the standalone choker GLB.
2. **Over-heavy world-space outlines:** reduced MToon width from 0.05–0.075 m to 0.012 m for garments and 0.018 m for skin (the narrow boundary contours visible across several captures). This is a targeted material correction; it does not claim to repair separate body/garment intersections.
3. **Unsafe orbit range:** increased minimum camera distance from 0.42 m to 0.68 m and restricted the lower orbit from 0.88π to 1.60 rad, preventing the most intrusive below-model view while preserving ordinary orbit inspection.
4. **Accurate status display:** pins 1, 3, 4, 5 and 6 were downgraded from offline-green to partial in `preview/annotations/review_notes.json`, because the screenshots show or leave unverified the corresponding concerns. Pins 2 and 8–14 remain partial; pin 7 remains offline-green, not user-accepted.
5. Bumped page/module cache versions and the VRM manifest to **13.3.0**.

## Still open / not claimed fixed

- The screen captures still call for focused pose/mesh QA on handshake/torso contact (**pin 1**), cheek and hair/arm contact (**pins 2–3**), cuff/hand shape (**pins 4–6**), and skirt-side arm silhouette (**pin 7**).
- The underwear/leg contact and silhouette issues in close views and motion (**pins 8, 10, 12, 14**) are not repaired by this pass; the earlier single-frame clearance measurements are not whole-cycle proof.
- Sitting contour and spin limb/glute shape (**pins 9, 11, 13**) remain open. The screenshot-specific geometry needs pose-frame review before a safe body/garment change can be selected.
- The camera and outline edits may improve the captures, but need browser visual confirmation with the same poses, outfit and viewpoints. In particular, the choker result has not yet been inspected by the user in the live browser.

## Validation performed

- `.venv/bin/python tools/build_ai_vrm_3d.py` — succeeded; rebuilt `Ai_Canonical_3D.vrm` v13.3 (**13.85 MB**) and the companion garment outputs.
- `.venv/bin/python -m pytest -q` — **45 passed** (including two tests for exact band clipping and skin-weight preservation).
- `node --check` on the changed JS modules, manifest JSON parse, and `git diff --check` — passed.
- Live server on `4174`: page, manifest **13.3.0**, and model return HTTP 200.
- No browser screenshot run was available in this environment. Offline geometry/tests and HTTP responses are not a substitute for checking all 14 pins in the live preview.
