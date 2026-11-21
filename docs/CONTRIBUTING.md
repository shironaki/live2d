# Contributing

## Branch policy
- Work on feature branches; do not push unfinished work directly to main.
- Keep commits small and describe the change.
- Do not commit API keys, bot tokens, personal data, or unlicensed third-party assets.

## Asset policy
- Keep source PSD and original reference assets separate from generated previews.
- Never claim a flattened concept sheet is a riggable model.
- Preserve the character identity lock in CHARACTER_SPEC.md.
- Update the layer manifest when layer names change.

## Validation
Run:
```bash
python tools/preflight.py
python -m unittest discover -s tests -v
```

A non-zero preflight result can be expected until the source PSD and Cubism exports have been created. It must clearly identify missing deliverables rather than generating fake placeholder binaries.
