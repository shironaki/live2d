# AI — Living Character

Cross-platform Live2D character project for Ai, based on the user-provided portrait.

## Current status
Repository contains character/art specifications, a renderer-neutral JavaScript runtime, expression/motion templates, and automated validators. **It is not yet a working Live2D model.** Production layered PSD, Cubism authoring project, compiled `.moc3`, physics exports, and platform apps are still missing.

## Character identity
- Long straight black hair with subtle crimson highlights
- Crimson eyes and a soft, playful expression
- Burgundy off-shoulder top, black leather jacket, black choker with ring
- Red butterflies and restrained particles as optional overlays

The full-body extension (pleated skirt, dark stockings, straps, and platform boots) is accepted as the working design direction; the final PSD still requires visual review.

## Repository map
- `artwork/layer_manifest.json` — 12-group / 92-layer PSD production plan, not artwork
- `artwork/inspections/alta_frost_psd_report.json` — machine-readable inspection report for donor kit `Vtuber_Base_-_Alta_Frost.psd`
- `model/parameters.json` — stable Cubism parameter IDs and ranges
- `model/input_contract.json` — tracking, speech, expression, audio, and physics inputs
- `model/rig_spec.json` — ten mesh-group rig design and physics targets
- `model/motions/` — six renderer-neutral keyframe clips: idle, greeting, blink, curious, laugh, farewell
- `model/expressions/` — eleven expression parameter templates (all eight canonical Ai expressions plus `happy`, `annoyed`, `sleepy`)
- `runtime-core/src/` — parameter mapper, motion player, blink controller, secondary physics solver, character runtime orchestrator (`0.5.0`), `.model3.json` validator, parameter-frame adapter contract, Telegram media helpers, and VTube Studio WebSocket bridge
- `runtime-core/test/` — 56 Node tests for mapping, motion, blink, secondary physics, frame composition, `.model3.json` validation, Telegram Gate E fallbacks, and VTube Studio inspection/injection
- `tools/`, `tests/` — Python preflight, artwork/rig/motion/Cubism-package validators, zero-dependency PSD binary layer inspector + lineart/adaptation profiler, `3000×5000` 92-layer PSD scaffold generator (`build_ai_psd_scaffold.py`), and 35 unit tests
- `docs/` — art, donor PSD inspection (`ALTA_FROST_PSD_INSPECTION.md`), rig, runtime, renderer-boundary, VTube Studio, Telegram, native-host, and release specifications

## Validate
```bash
python3 tools/preflight.py
python3 tools/validate_artwork_manifest.py
python3 tools/validate_rig_spec.py
python3 tools/validate_motion_manifest.py
python3 tools/validate_cubism_package.py
python3 -m unittest discover -s tests -v
npm --prefix runtime-core test
```

The runtime emits parameter frames only. The optional VTube Studio bridge can inject mapped parameters into a running VTS model after the user authorizes the plugin. A Cubism SDK adapter must still be implemented against the selected SDK version. No placeholder binaries are presented as model exports.

## Targets
VTube Studio / Cubism, Windows, Android, and Telegram via rendered media or a separate companion bridge. Telegram messages themselves cannot host an interactive Cubism canvas.
