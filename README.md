# AI — Living Character

Cross-platform Live2D character project for Ai, preserving the identity of the user-provided portrait.

## Current status

Repository groundwork, parameter contract, eight expression templates, renderer-neutral input contract, a small JavaScript runtime-core package, production documentation, and automated checks are present. **This is not yet a working Live2D model.** There is no production layered PSD, Cubism authoring project, compiled `.moc3`, physics export, or platform application.

## Character identity

- Long straight black hair with subtle crimson rim highlights
- Crimson eyes and soft, playful expression
- Burgundy off-shoulder top, black leather jacket, black choker with ring
- Red butterflies and restrained particles as separate optional effects

The reference is an upper-body portrait. Any lower-body outfit details are a proposed extension and require approval before becoming canonical.

## Repository map

- `docs/` — art brief, acceptance gates, rigging, runtime architecture, platform and integration contracts, tests, roadmap
- `model/parameters.json` — stable parameter IDs and ranges
- `model/expressions.json` and `model/expressions/*.exp3.json` — eight expression templates
- `model/input_contract.json` — renderer-neutral tracking, expression, and audio input mapping
- `runtime-core/` — SDK-independent JavaScript parameter mapping and unit tests
- `artwork/` — source artwork and layer manifest
- `tools/preflight.py` — validates manifests and reports missing production inputs
- `tests/` — Python tests for manifests, ranges, and production contracts

## Local validation

```bash
python tools/preflight.py
python -m unittest discover -s tests -v
cd runtime-core && npm test
```

Preflight currently reports missing PSD and Cubism exports by design. It must not fabricate placeholder model binaries. Expression templates must be visually tuned after the PSD is rigged.

## Platform targets

- VTube Studio / Live2D Cubism
- Windows desktop companion
- Android companion
- Telegram rendered media and external companion bridge

Telegram chat messages cannot host an interactive Cubism canvas; live rendering requires a separate companion app or web view.
