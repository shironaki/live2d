# v13.5 — separate clothing shells and full body retention

This pass follows the user's explicit requirement: clothing is a separate wardrobe layer over the body, not a replacement for anatomy.

## Changes

1. **The body is no longer switched off by outfit changes.** `WardrobeManager` keeps every skin zone (shoulders, arms, torso, midriff, legs, shins, toes and feet) visible for every outfit. Clothing remains its own mesh/layer; opaque surfaces cover body by depth ordering. This removes the coarse zone toggles that were deleting exposed limbs beneath the dress, jacket, stockings and footwear.
2. **Clearance now measures the skin triangle surface, not only its vertices.** The old guard queried the nearest skin vertex and its normal. A garment point could lie nearly on / through a broad skin triangle even when the nearest corner was over 5 cm away. The new path finds nearby skin triangles, computes closest points and barycentric normals, and pushes the garment shell out to its configured clearance. This path is used by the fitted wardrobe shells, the boot shell, and the separate dress module.
3. **Regression coverage:** tests prove a point near the middle of a large skin triangle is moved outward (the old vertex-only method missed it), already-clear points remain unchanged, and every body zone stays visible with dress, jacket, sleeves, stockings and boots.
4. Kept the v13.3 choker clipping and fine outline correction; camera controls are unchanged from v13.2.

## Rest-pose geometry audit

`tools/audit_garment_clearance.py` compares each wearable vertex to the exact canonical skin triangle surface (48 centroid-nearest candidate triangles). It found **zero vertices under 0.8 mm** across 13 active garment surfaces:

| Layer | Minimum rest-pose distance |
|---|---:|
| Skirt / legacy shoes | 4.31 / 2.50 mm |
| Crop top / jacket / belt chain | 3.20 / 6.20 / 4.10 mm |
| Choker / bra / panties | 2.20 / 1.79 / 4.82 mm |
| Stockings / garter / boots / sleeves | 2.00 / 3.80 / 5.20 / 3.60 mm |
| Separate evening dress | 2.73 mm |

This raw-input geometry check is **not** proof that rendered/skinned rest pose or animations fit. A later runtime-equivalent pose dump applies VRM skinning and found that assumption was too optimistic.

## Runtime-skinned posed audit (follow-up correction)

`tools/dump_vrma_wardrobe_pose.mjs` loads the actual VRM, applies the same mesh/skeleton preprocessing as the viewport, equips a full outfit, evaluates VRMA poses, applies the controller's post-mixer collision sanitizer, and exports world-space triangles. It also uses `SkinnedMesh.getVertexPosition` so morph targets are included. `tools/audit_posed_wardrobe.py` checks outward-facing garment surfaces; inner shell walls are intentionally inset. This remains a sampled clearance diagnostic, not a continuous collision proof or a substitute for browser inspection.

**The animated fit still fails.** Following the measured fit experiment, the builder offsets were increased for the crop top, jacket and panties; the experimental panty pose-ease morph was disabled because the corrected runtime audit showed it increased close contacts when active. Current `<0.8 mm` outward-surface vertex counts for canonical outfit are: rest 557, sanitized idle 637, walk 702, run 546, sit 527, spin-dance 570. Top remains the main unresolved area; sit/run also show panties, and some actions show jacket/accessory/hem contacts. The separate dress in sanitized sit has 29 (stockings 17, dress top 12). Some counts improved in targeted frames but the suite is still failing, so these edits are an intermediate geometry experiment, not an accepted fit.

## Validation

- `.venv/bin/python -m pytest -q` — **47 passed**.
- `node --test tests/test_wardrobe_visibility.mjs` — **2 passed**.
- `tools/audit_garment_clearance.py` — **13 surfaces audited; zero vertices below 0.8 mm**.
- Changed JavaScript syntax, manifest JSON, and `git diff --check` — passed.
- Page, manifest and VRM are served on preview port 4174; browser visual inspection and the user's 14-pin walkthrough are still required. No pin is user-accepted.
