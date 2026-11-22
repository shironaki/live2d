# AI — Living Character

Cross-platform Live2D character project for Ai, preserving the identity of the user-provided portrait.

## Current status
Repository foundation, parameter contract, eight expression templates, renderer-neutral input and motion contracts, stateful JavaScript runtime core, artwork layer specification, rig design, and automated checks are present. **This is not yet a working Live2D model.** There is no production layered PSD, Cubism authoring project, compiled `.moc3`, physics export, or platform application.

## Character identity
- Long straight black hair with subtle crimson rim highlights
- Crimson eyes and soft, playful expression
- Burgundy off-shoulder top, black leather jacket, black choker with ring
- Red butterflies and restrained particles as separate optional effects

The reference portrait defines the upper body. Lower-body concept details remain a proposed extension until approved.

## Repository map
- `docs/` — art brief, rigging, runtime, platform and integration contracts, validation and roadmap
- `model/parameters.json` — stable parameter IDs and ranges
- `model/input_contract.json` — tracking, expression and speech inputs
- `model/rig_spec.json` — ten mesh-group rig design and four physics-group targets
- `model/motions.json`, `model/motions/` — idle and greeting parameter clips
- `model/expressions/` — eight expression parameter templates
- `runtime-core/` — SDK-independent parameter mapper, motion player, validators and Node tests
- `artwork/layer_manifest.json` — production PSD layer specification, not artwork
- `tools/` and `tests/` — preflight, artwork/rig validators and Python tests

## Local validation
```bash
python tools/preflight.py
python tools/validate_artwork_manifest.py
python tools/validate_rig_spec.py
python -m unittest discover -s tests -v
cd runtime-core && npm test
``

Validation covers specifications and runtime logic only. It does not create or certify PSD/Cubism assets. Never fabricate placeholder model binaries.

## Platform targets
- VTube Studio / Live2D Cubism
- Windows desktop companion
- Android companion
- Telegram rendered media and external companion bridge

Telegram messages cannot host an interactive Cubism canvas; live rendering requires a companion app or web view.
