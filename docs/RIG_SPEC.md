# Ai rig and motion implementation specification

Status: renderer-neutral design specification. It is not a Cubism Editor project and does not create a compiled model.

## Rig graph
`model/rig_spec.json` defines ten logical mesh groups, draw-order targets, deformer ordering, parameter bindings, four proposed physics groups, and release gates. It is tied to the exact parameter IDs in `model/parameters.json`.

Build from broad transforms toward local details: character root → body/head roots → face warp/rotation → eye and mouth roots → hair roots → outfit and lower-body deformers. Validate at parameter minimum, default, and maximum before adding physics.

## Draw-order intent
- Back hair sits behind body/outfit.
- Torso and arms continue underneath the jacket and sleeve cuffs.
- Face sits above neck; eyes, brows, and mouth sit above face base.
- Front bangs and face-framing locks sit above the face, with hidden face and eye paint underneath.
- Butterflies/particles remain separate from deformable meshes.

## Physics tuning
Four initial physics groups are specified for front hair, left/right long hair, and jacket accents. Stiffness, damping, and delay are normalized design targets only. Tune them in Cubism after the real meshes and deformers exist.

## Motion clips
`model/motions.json` indexes:
- `idle.json`: 4-second looping breath and subtle hair/jacket sway.
- `greeting.json`: 2.2-second one-shot head tilt, gentle smile, and blink.

These are renderer-neutral parameter keyframes, not Cubism `.motion3.json` exports. The host must blend them with tracking, expressions, and physics, honoring fade-in/out and priority metadata. Values require visual tuning against the final rig.

## Runtime API
`runtime-core/src/motion-player.js` exposes `validateMotionClip`, `evaluateMotionClip`, and `createMotionPlayer`. Interpolation modes are `linear`, `smoothstep`, and `hold`. Looping clips wrap; one-shots clamp and stop at their final frame. No Cubism SDK calls or rendering occur here.

## Validation
```bash
python tools/validate_rig_spec.py
python -m unittest discover -s tests -v
cd runtime-core && npm test
```
These checks validate JSON references, parameter ranges, motion timing, and player behavior. They do not inspect PSD pixels, prove hidden overlap paint, import a Cubism project, or certify runtime performance.

## Remaining release blockers
1. Produce and review the actual editable full-body PSD with hidden overlap coverage.
2. Import it into Cubism Editor and create ArtMeshes/deformers from this design.
3. Tune expressions, physics, and motions on actual geometry.
4. Export model, physics, textures, and motions from Cubism Editor.
5. Verify in VTube Studio and each target platform.
