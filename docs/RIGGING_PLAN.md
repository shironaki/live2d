# Live2D rigging plan

## Scope

Target a full-body model with a high-quality face and upper-body rig. A full-body model is required, but the supplied reference only defines the upper body. Do not fabricate missing anatomy as if it were in the reference; approve the lower-body extension before final illustration.

## Rigging order

1. Validate layered PSD groups and naming.
2. Create ArtMeshes for face, eyes, mouth, hair, clothing, arms, and body.
3. Build deformers from inside out: face, neck, torso, hair groups, sleeves, arms, lower body.
4. Add parameter-driven eye tracking, blinking, mouth shapes, head angles, body angles, breathing, and hair sway.
5. Add physics for hair tips, jacket edges, choker/ring accents, and optional accessory motion.
6. Create expressions and motion presets.
7. Export model3, moc3, physics3, expressions, and texture atlases using Live2D Cubism Editor.
8. Validate in VTube Studio and the other target runtimes.

## Parameter convention

Use the IDs in `model/parameters.json`. Keep parameter ranges and defaults stable after integration begins. Any rename requires updating all motion, expression, and runtime mappings.

## Initial acceptance tests

- Face turns do not expose empty canvas or broken seams.
- Eye tracking remains aligned at parameter extremes.
- Blink closes both eyes naturally without iris artifacts.
- Mouth forms remain readable during speech.
- Hair physics settles without jitter or clipping through the face.
- Body breathing does not distort clothing seams.
- Expressions restore cleanly to neutral.
- Model loads in VTube Studio with no missing texture or physics references.

## Export limitation

This repository does not claim to contain a compiled model until a real Cubism project has been rigged and exported. The model binary and Cubism project are deliverables for a later production stage.
