# AI — Living Character

Cross-platform Live2D character project for Ai, preserving the identity of the user-provided portrait.

## Current status

Repository groundwork, model parameter contract, eight expression parameter templates, production documentation, and automated manifest checks are present. **This is not yet a working Live2D model.** There is no layered PSD, Cubism authoring project, compiled `.moc3`, physics export, or platform application yet.

## Character identity

- Long straight black hair with subtle crimson rim highlights
- Crimson eyes and soft, playful expression
- Burgundy off-shoulder top, black leather jacket, black choker with ring
- Red butterflies and restrained particles as separate optional effects

The reference is an upper-body portrait. Any lower-body outfit details are a proposed extension and require approval before becoming canonical.

## Repository map

- `docs/` — art brief, acceptance gates, rigging, runtime architecture, platform plan, tests, roadmap
- `model/parameters.json` — stable parameter IDs and ranges
- `model/expressions.json` — expression manifest
- `model/expressions/*.exp3.json` — parameter templates to tune after artwork/rigging
- `artwork/` — source artwork and layer manifest
- `tools/preflight.py` — validates manifests and reports missing production inputs
- `tests/` — unit tests for manifests and project contracts

## Local validation

```bash
python tools/preflight.py
python -m unittest discover -s tests -v
```

Preflight currently reports missing PSD and Cubism exports by design. It must not fabricate placeholder model binaries.

## Platform targets

- VTube Studio / Live2D Cubism
- Windows desktop companion
- Android companion
- Telegram rendered media and external companion bridge

Telegram chat messages cannot host an interactive Cubism canvas; live rendering requires a separate companion app or web view.
