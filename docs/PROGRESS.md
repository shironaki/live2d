# Development progress

Last updated: 2026-11-23

## Completed in repository
- Character identity, artwork brief, 12-group / 92-layer PSD specification, hidden-overlap requirements, and lower-body approval gate.
- Eight expression templates and stable Cubism parameter manifest.
- Renderer-neutral tracking, speech, and physics input contract.
- Stateful JavaScript parameter mapper and contract validator.
- Ten-mesh-group rig design, deformer ordering, draw-order rules, and four physics targets.
- Idle breathing/hair sway loop and greeting head-tilt/blink one-shot clips.
- Motion clip validator and stateful player.
- **Character runtime orchestrator:** validates all supplied expressions/motions; combines tracking, motion fade, expression crossfade, audio envelope, and physics into a complete clamped parameter frame.
- Runtime integration contract and eight orchestration tests.

## Latest validation
- The runtime orchestrator tests are committed; execution is pending in an available Node 18+ environment.
- Earlier rig-spec checks passed 4/4 and motion-player tests passed 6/6 before this block.
- These are software/specification checks only, not tests on a real Cubism model.

## Production blockers
- Actual editable full-body PSD with painted hidden overlap coverage.
- Cubism Editor project with ArtMeshes, deformers, physics, and exported motion/physics files.
- Compiled .moc3 model and textures.
- VTube Studio, Windows, Android, and Telegram companion adapters.
- Lower-body concept extension still requires approval before it becomes canonical.

## Honest status
No production PSD, .cmo3, .moc3, or finished app is claimed complete. The current runtime is renderer-neutral and awaits actual art and Cubism exports.
