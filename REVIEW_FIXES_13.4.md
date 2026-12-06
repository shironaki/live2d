# v13.4 — historical body/arm visibility correction (superseded by v13.5)

The v13.5 pass replaces the remaining outfit-specific skin hiding described below with an all-outfits body-preservation policy, and adds exact triangle-surface clearance checks for garment shells.

## Confirmed cause and correction

`WardrobeManager._refreshVisibilityAndColliders()` hid the *entire* `M_Ai_Skin_Shoulders_3D` zone whenever a dress was worn, and hid the entire `M_Ai_Skin_Forearms_3D` zone for dress, jacket, or arm-warmer outfits. These are coarse anatomical zones, not masks of the exact area covered by the garment. The dress mesh only overlaps part of those zones; hiding the whole zone removed exposed shoulder/upper-arm triangles along with covered ones. This matches the missing-body/arm failure in the captures.

- Keep the shoulder skin zone visible for the off-shoulder outfit.
- Keep the upper-arm zone visible under the dress; the dress builder enforces a 6.2 mm skin clearance, so cloth stays in front while uncovered body triangles remain rendered.
- Continue hiding that dedicated arm zone beneath the jacket/arm-warmer shell, whose geometry covers it.

A geometry check of the built assets found **1,291 shoulder-zone skin triangles**, with the dress covering only a subset; the dress/arm-region count similarly covers only part of the dedicated upper-arm zone. That is why whole-zone visibility toggles created missing patches.

## Kept from v13.3

- Exact triangle clipping for choker edges and reduced excessive world-space outlines remain in the current build.
- The unrelated camera min-distance/polar-angle change was removed; it is not part of v13.4.

## Verification

- Added `tests/test_wardrobe_visibility.mjs`: both dress visibility (shoulders and uncovered upper arm remain visible) and jacket occlusion behavior pass under Node's test runner.
- The prior Python geometry-band clipping tests remain in place.
- The live preview should now be checked in the same dress and poses as the supplied screenshots. Browser visual inspection is still needed to confirm actual rendered appearance and verify the rest of the clothing intersections; this pass does not claim every image defect is solved.
- All 14 review pins remain subject to the user's live walkthrough; offline status is not acceptance.
