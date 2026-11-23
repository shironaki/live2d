# Ai — Cubism parameter map

Status: implementation contract for the future Cubism Editor project. Values below are recommended starting ranges, not measurements from a rigged model. `model/parameters.json` remains the machine-readable source of truth for currently implemented IDs.

## Canonical parameters

| ID | Range | Default | Purpose / rig target |
|---|---:|---:|---|
| ParamAngleX | -30..30 | 0 | Head yaw; face, eyes, ears, front/back hair |
| ParamAngleY | -30..30 | 0 | Head pitch; face and hair perspective |
| ParamAngleZ | -30..30 | 0 | Head roll; face, neck, hair |
| ParamBodyAngleX | -10..10 | 0 | Torso yaw; jacket and skirt follow with reduced influence |
| ParamBodyAngleY | -10..10 | 0 | Torso pitch |
| ParamBodyAngleZ | -10..10 | 0 | Torso roll |
| ParamEyeLOpen / ParamEyeROpen | 0..1 | 1 | Independent blink / wink |
| ParamEyeBallX / ParamEyeBallY | -1..1 | 0 | Iris and pupil tracking, clipped by eye masks |
| ParamBrowLY / ParamBrowRY | -1..1 | 0 | Independent brow pose |
| ParamMouthForm | -1..1 | 0 | Frown to smile |
| ParamMouthOpenY | 0..1 | 0 | Mouth opening / speech |
| ParamBreath | 0..1 | 0 | Subtle chest/shoulder breathing |
| ParamHairFront | -1..1 | 0 | Bang tips and front locks secondary motion |
| ParamHairSideL / ParamHairSideR | -1..1 | 0 | Long side/back hair tips |
| ParamJacket | -1..1 | 0 | Jacket hem, lapel and loose fabric |

## Optional additions (only add to the canonical JSON after the art supports them)

- `ParamEyeLSmile`, `ParamEyeRSmile`: 0..1, eye-smile shape independent of blink.
- `ParamCheek`: 0..1, blush overlay opacity for shy/laugh expressions.
- `ParamSkirt`: -1..1, skirt hem secondary motion.
- `ParamHairBack`: -1..1, back-hair tip motion if the PSD has independently paintable sections.
- `ParamMouthFunnel`: 0..1, optional phoneme/viseme shaping if speech animation requires it.

Do not introduce these IDs into runtime clips until they are added to `model/parameters.json`, the input contract, rig spec, and validators together.

## Rig influence rules

1. Head parameters affect the head hierarchy, not the torso root. Use decreasing influence from face centre to hair tips.
2. Eye tracking must be clipped to each sclera/eyelid mask. Iris, pupil and highlights move as one optical group; highlights must not drift independently.
3. Blink closes upper/lower lids over the eye. Do not scale the entire eye group vertically as a shortcut.
4. Body rotation is deliberately smaller than head rotation. Jacket and skirt follow with lag, not rigidly.
5. Physics outputs are secondary motion only. They must never override tracking, eye closure, or mouth articulation.
6. Keep all parameter defaults neutral so a newly loaded model has a stable resting pose.

## Calibration sequence

- Test every parameter at min, default and max.
- Test combined extremes: head yaw + pitch + roll; body yaw + jacket physics; blink + gaze; mouth open + smile.
- Record corrected ranges only after the production PSD is imported and the mesh deformation is visible in Cubism Editor.
- Export parameter IDs and ranges from the final authored model and compare them against `model/parameters.json`.

## Non-claim

This document does not create a Cubism project or prove that the current reference artwork contains the layers needed for these controls.
