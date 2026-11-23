# Roadmap

## Phase 0 — Runtime and production design
- [x] Character identity and model parameter contract
- [x] Eleven expression templates (all eight canonical Ai expressions + three supplementary presets)
- [x] Tracking, speech, audio, and physics input contract
- [x] Stateful parameter mapper and contract validator
- [x] PSD layer specification, zero-dependency PSD binary inspector, and Ai adaptation mapper
- [x] Rig graph, deformer order, and physics design
- [x] Six keyframe clips (idle, greeting, blink, curious, laugh, farewell) and motion player
- [x] Character runtime 0.5.0 orchestrator with idle auto-resume, priority, temporary expression hold, blink controller, and secondary physics solver
- [x] Renderer-neutral parameter-frame adapter contract and Gate C Cubism export validator
- [x] Optional VTube Studio WebSocket inspection/authentication/injection bridge and Telegram Gate E fallback helpers

## Phase 1 — Character artwork
- [x] Accept proposed lower-body extension as the working full-body design direction
- [ ] Create editable full-body PSD with 92 specified layers
- [ ] Paint hidden overlap areas for face, hair, neck, torso, sleeves, hands, and lower body
- [ ] Validate PSD structure and review rendered layer composites

## Phase 2 — Cubism authoring
- [ ] Import PSD into Cubism Editor
- [ ] Create ArtMeshes and deformers from rig specification
- [ ] Tune head/body/eye/mouth parameters on actual geometry
- [ ] Add hair and clothing physics
- [ ] Tune expressions and motions on the real model
- [ ] Implement the host adapter against a real Cubism SDK/runtime
- [ ] Export .moc3, textures, physics, expressions, and motion3 assets

## Phase 3 — Platform adapters
- [ ] Validate the VTube Studio bridge against an actual imported Cubism model
- [ ] Windows desktop companion
- [ ] Android companion
- [ ] Telegram rendered media / external companion bridge

## Phase 4 — Release
- [ ] Compatibility, performance, and licensing checks
- [ ] Final release archive and installation guides

## Current honest status
Renderer-neutral runtime orchestration and the parameter-frame adapter contract are implemented. The project is still not a working Live2D model because production PSD, Cubism authoring, compiled exports, and platform adapters are not present.
