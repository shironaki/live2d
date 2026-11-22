# Test plan

## Static repository checks
- Parse JSON manifests.
- Validate parameter IDs are unique and min <= default <= max.
- Validate expression names and referenced file naming.
- Validate every motion manifest entry, parameter ID, timeline boundary, easing mode, and value range.
- Verify required documentation and expected artwork paths.
- Ensure no secret-like tokens are committed.

## Artwork checks (after PSD arrives)
- Confirm layer manifest and PSD groups match.
- Compare transparent preview dimensions and alpha channel.
- Inspect edges at 100% and 200%.
- Verify hidden overlap coverage around face, hands, sleeves, jacket, skirt, and hair.
- Import into Cubism and inspect mesh deformation at extreme parameter values.

## Model checks (after Cubism export)
- Load model3 package in a supported Cubism runtime.
- Verify every referenced texture, physics, expression, and motion file exists.
- Check neutral state, eye tracking, blink, mouth open/form, head angles, body angles, and breath.
- Test physics settling, no jitter, no clipping, no holes, no sudden snapping.
- Confirm expression reset and motion interruption behavior.

## Platform checks
- VTube Studio: model load, tracking calibration, hotkeys, physics.
- Windows: window transparency, always-on-top, click-through, scaling, idle CPU/GPU.
- Android: lifecycle pause/resume, touch input, thermal and battery behavior, low-memory recovery.
- Telegram: static and short-video media delivery, size limits, graceful fallback to external companion for live rendering.

## Release gate
A release is not complete until the actual model package loads in a target runtime and the relevant platform acceptance tests pass.
