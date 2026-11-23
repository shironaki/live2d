# Ai — PSD layer naming and overlap standard

Status: production-art handoff specification. Use this naming convention when preparing the editable PSD for Cubism Editor. It is not an inventory of the supplied PSD; that file has not yet been inspected.

## Required hierarchy

Use numbered groups to make painter order explicit. Keep each deformable part on its own transparent layer; do not merge facial features or clothing pieces that need independent movement.

```text
00_REFERENCE (hidden; guides only)
01_BACK_HAIR
  HairBack_Base, HairBack_L_Mid, HairBack_L_Tips, HairBack_R_Mid, HairBack_R_Tips
02_BODY
  Neck, Shoulder_L, Shoulder_R, Torso_Base
03_FACE
  Face_Base, Ear_L, Ear_R, Nose_Shadow
04_EYES
  EyeL_White, EyeL_Iris, EyeL_Pupil, EyeL_Highlight_Main, EyeL_Highlight_Sub
  EyeR_White, EyeR_Iris, EyeR_Pupil, EyeR_Highlight_Main, EyeR_Highlight_Sub
  EyeL_Lid_Upper, EyeL_Lid_Lower, EyeR_Lid_Upper, EyeR_Lid_Lower
05_BROWS_AND_MOUTH
  Brow_L, Brow_R, Mouth_Neutral, Mouth_Smile, Mouth_Open, Mouth_Frown
06_FRONT_HAIR
  Bangs_Base, Bang_L_01..n, Bang_R_01..n, FaceLock_L, FaceLock_R
07_OUTFIT
  Top, Choker, Choker_Metal, Jacket_Back, Jacket_Lapel_L, Jacket_Lapel_R
  Jacket_Sleeve_L, Jacket_Sleeve_R, Jacket_Cuff_L, Jacket_Cuff_R
08_HANDS
  Hand_L, Hand_R
09_LOWER_BODY
  Skirt_Base, Skirt_Panel_01..n, Tights_L, Tights_R, Boot_L, Boot_R
10_OPTIONAL_EFFECTS
  Blush_L, Blush_R, Eye_Glint, Accent_Glow
```

The list is a target structure. Only create a layer when the corresponding visible design element exists. Character left/right always means Ai's anatomical perspective.

## Hidden overlap paint — mandatory

- Hair: paint hair beneath the face, neck and shoulders far enough to survive the full head-angle range. Side locks need hidden continuation behind the cheek and shoulder.
- Face: extend face colour beneath bangs, ears and jaw/neck joins; no transparent slivers at yaw extremes.
- Eyes: keep complete eye whites, irises, pupils and highlights behind eyelid masks. Lids must cover the eye at full blink without revealing gaps.
- Mouth: paint a clean neutral face base below all mouth variants. Keep variants aligned to one anchor.
- Jacket: continue lapels under the torso/top; extend sleeves under cuffs and hands. Hands overlap cuffs.
- Skirt: panels overlap the waistline and each other at the maximum body tilt; tights continue behind skirt and boots.
- Boots: hide the upper edge beneath tights; no exposed ankle gaps during lower-body deformation.

## File and export rules

- Preserve a layered master PSD; never flatten the only editable source.
- Keep reference art in a locked, non-exporting group.
- Use transparent pixels outside artwork; avoid baked background, drop shadows, or glow on deformable parts.
- Keep colour/line-art split only where recolouring or deformation requires it; avoid unnecessary layer explosion.
- Use consistent names, no duplicate IDs, and no spaces in canonical layer identifiers.
- Before import, export a flattened preview and compare it against the approved reference at identical canvas size.
- Maintain a change log for repainting, layer splits, and any design deviation.

## Art acceptance

The PSD is ready for rigging only when: every listed visible part is independently editable; hidden overlap exists at deformation boundaries; the neutral composite matches the approved design; no part is clipped by canvas bounds; and the creator/license permits the intended private or public use.
