# Development progress

Last updated: 2026-11-23

## Completed in repository
- Character identity, art brief, 12-group / 92-layer PSD specification, hidden-overlap requirements, and lower-body approval gate.
- Eight expression templates and stable Cubism parameter manifest.
- Renderer-neutral tracking, speech, audio-envelope, and physics input contract.
- Stateful JavaScript parameter mapper and hardened contract validator.
- Ten-mesh-group rig design, deformer ordering, draw-order rules, and four physics targets.
- Idle breathing/hair sway loop and greeting head-tilt/blink one-shot clips.
- Motion clip validator and stateful player.
- Character runtime orchestrator: validates expression/motion inputs and composes tracking, motion fades, expression crossfades, audio, and physics into a complete parameter frame.
- Parameter-frame adapter contract: validates a host adapter, writes all parameters once, clamps ranges, applies defaults for missing values, and calls update/draw once.
- Expanded tests for expression transitions, motion lifecycle, adapter writes, and invalid data.

## Latest implementation notes
- Runtime core package version: 0.3.0.
- Audio envelope input is explicit: `audio.mouthOpen`.
- Expression transition validation occurs before runtime state mutation.
- The renderer adapter is an injected host interface, not an implementation of official Cubism SDK methods.

## Validation status
- Test files are committed for the runtime orchestrator and frame adapter.
- The current environment did not execute the Node test suite; do not interpret committed tests as passing.
- Earlier rig-spec checks passed 4/4 and motion-player tests passed 6/6 before the latest runtime additions.
- All current tests validate code/specification behavior only, not a real PSD or Cubism model.

## Production blockers
- Actual editable full-body PSD with painted hidden overlap coverage.
- Cubism Editor project with ArtMeshes, deformers, physics, and exported motion/physics files.
- Compiled .moc3 model and textures.
- VTube Studio, Windows, Android, and Telegram companion adapters.
- Lower-body concept extension still requires approval before becoming canonical.

## Honest status
No production PSD, .cmo3, .moc3, or finished app is claimed complete. The current runtime is renderer-neutral and awaits actual artwork and Cubism exports.
