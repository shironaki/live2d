# AI — Living Character

Cross-platform Live2D character project for Ai, based on the user-provided portrait.

## Current status
Repository contains character/art specifications, a renderer-neutral JavaScript runtime, expression/motion templates, and automated validators. **It is not yet a working Live2D model.** Production layered PSD, Cubism authoring project, compiled `.moc3`, physics exports, and platform apps are still missing.

## Character identity
- Long straight black hair with subtle crimson highlights
- Crimson eyes and a soft, playful expression
- Burgundy off-shoulder top, black leather jacket, black choker with ring
- Red butterflies and restrained particles as optional overlays

Lower-body details are a proposed extension and remain subject to approval.

## Repository map
- `artwork/layer_manifest.json` — 12-group / 92-layer PSD production plan, not artwork
- `model/parameters.json` — stable Cubism parameter IDs and ranges
- `model/input_contract.json` — tracking, speech, expression, audio, and physics inputs
- `model/rig_spec.json` — ten mesh-group rig design and physics targets
- `model/motions/` — idle and greeting renderer-neutral keyframe clips
- `model/expressions/` — eight expression templates
- `runtime-core/src/` — parameter mapper, motion player, character runtime orchestrator, and parameter-frame adapter contract
- `runtime-core/test/` — Node tests for mapping, motion, frame composition, and adapter writes
- `tools/`, `tests/` — Python preflight and artwork/rig validators
- `docs/` — art, rig, runtime, renderer-boundary, and release specifications

## Validate
```bash
python tools/preflight.py
python tools/validate_artwork_manifest.py
python tools/validate_rig_spec.py
python -m unittest discover -s tests -v
cd runtime-core && npm test
```

The runtime emits parameter frames only. A platform adapter must implement the documented host contract against the actual Cubism SDK. No placeholder binaries are presented as model exports.

## Targets
VTube Studio / Cubism, Windows, Android, and Telegram via rendered media or a separate companion bridge. Telegram messages themselves cannot host an interactive Cubism canvas.
