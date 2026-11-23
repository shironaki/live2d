# AI — Living Character

Cross-platform Live2D character project for Ai, based on the user-provided portrait.

## Current status
Repository contains canonical Ai reference artwork, a complete `3000×5000` 8-bit RGB 12-group / 92-layer PSD (`artwork/source/ai_fullbody.psd`) with painted hidden overlap coverage, an interactive HTML5 2D rig & layer preview (`preview/`) driven live by `@ai-living-character/runtime-core@0.5.0`, expression/motion templates, and automated validators. **It is not yet a compiled Live2D `.moc3` model:** Cubism Editor authoring (`.cmo3`), compiled `.moc3` / `.model3.json` / `.physics3.json` exports, and native platform apps remain the next steps.

## Character identity
- Long straight black hair with subtle crimson highlights
- Crimson eyes and a soft, playful expression
- Burgundy off-shoulder top, black leather jacket, black choker with ring
- Red butterflies and restrained particles as optional overlays

The full-body design (pleated skirt with silver buckle and heart chain, dark stockings with thigh straps, and platform boots) is built out across all 92 layers of `artwork/source/ai_fullbody.psd`.

## Repository map
- `artwork/source/` — canonical Ai references (`ai_reference.jpg`, `ai_character_sheet.png`, `ai_fullbody_concept.png`) and the `3000×5000` 12-group / 92-layer PSD (`ai_fullbody.psd`)
- `artwork/previews/` — rendered composite proofs (`01_composite_light.png`, `02_composite_dark.png`) and 2×2 facial rig state proof (`03_face_rig_states_2x2.png`: neutral, closed blink, gaze+open speech, bangs-hidden forehead/brows)
- `artwork/layer_manifest.json` — 12-group / 92-layer PSD specification matched `92/92` by `artwork/source/ai_fullbody.psd`
- `artwork/inspections/` — machine-readable PSD inspection reports (`ai_fullbody_psd_report.json` and archived `alta_frost_psd_report.json`)
- `preview/` — interactive browser Rig & 92-Layer Studio (`node preview/server.mjs`) running `@ai-living-character/runtime-core@0.5.0` at 60 fps
- `model/parameters.json` — stable Cubism parameter IDs and ranges
- `model/input_contract.json` — tracking, speech, expression, audio, and physics inputs
- `model/rig_spec.json` — ten mesh-group rig design and physics targets
- `model/motions/` — six renderer-neutral keyframe clips: idle, greeting, blink, curious, laugh, farewell
- `model/expressions/` — eleven expression parameter templates (all eight canonical Ai expressions plus `happy`, `annoyed`, `sleepy`)
- `runtime-core/src/` — parameter mapper, motion player, blink controller, secondary physics solver, character runtime orchestrator (`0.5.0`), `.model3.json` validator, parameter-frame adapter contract, Telegram media helpers, and VTube Studio WebSocket bridge
- `runtime-core/test/` — 56 Node tests for mapping, motion, blink, secondary physics, frame composition, `.model3.json` validation, Telegram Gate E fallbacks, and VTube Studio inspection/injection
- `tools/`, `tests/` — Python preflight, artwork/rig/motion/Cubism-package validators, zero-dependency PSD binary layer inspector + lineart/adaptation profiler, `3000×5000` 92-layer Ai PSD builder (`build_ai_fullbody_psd.py`) & scaffold generator (`build_ai_psd_scaffold.py`), and 38 unit tests
- `docs/` — art, donor PSD inspection (`ALTA_FROST_PSD_INSPECTION.md`), rig, runtime, renderer-boundary, VTube Studio, Telegram, native-host, and release specifications

## Validate & Preview
```bash
python3 tools/preflight.py
python3 tools/validate_artwork_manifest.py
python3 tools/validate_rig_spec.py
python3 tools/validate_motion_manifest.py
python3 tools/validate_cubism_package.py
python3 -m unittest discover -s tests -v
npm --prefix runtime-core test
node preview/server.mjs
```

The runtime emits parameter frames only. The optional VTube Studio bridge can inject mapped parameters into a running VTS model after the user authorizes the plugin. A Cubism SDK adapter must still be implemented against the selected SDK version. No placeholder binaries are presented as model exports.

## Targets
VTube Studio / Cubism, Windows, Android, and Telegram via rendered media or a separate companion bridge. Telegram messages themselves cannot host an interactive Cubism canvas.
