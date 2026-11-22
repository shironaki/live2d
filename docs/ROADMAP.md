# Roadmap

## Phase 0 — Runtime and production design
- [x] Character identity and model parameter contract
- [x] Eight expression templates
- [x] Tracking, speech, and physics input contract
- [x] Stateful parameter mapper and contract validator
- [x] PSD layer specification and validator
- [x] Rig graph, deformer order, and physics design
- [x] Idle/greeting keyframe clips and motion player
- [x] Character runtime orchestrator with fades and frame composition
- [x] Runtime integration contract and tests

## Phase 1 — Character artwork
- [ ] Approve proposed lower-body extension beyond portrait reference
- [ ] Create editable full-body PSD with 92 specified layers
- [ ] Paint hidden overlap areas for face, hair, neck, torso, sleeves, hands, and lower body
- [ ] Validate PSD structure and review rendered layer composites

## Phase 2 — Cubism authoring
- [ ] Import PSD into Cubism Editor
- [ ] Create ArtMeshes and deformers from rig specification
- [ ] Tune head/body/eye/mouth parameters on actual geometry
- [ ] Add hair and clothing physics
- [ ] Tune expressions and motions on the real model
- [ ] Export .moc3, textures, physics, expressions, and motion3 assets

## Phase 3 — Platform adapters
- [ ] Cubism SDK adapter and VTube Studio validation
- [ ] Windows desktop companion
- [ ] Android companion
- [ ] Telegram rendered media / external companion bridge

## Phase 4 — Release
- [ ] Compatibility, performance, and licensing checks
- [ ] Final release archive and installation guides

## Current honest status
The renderer-neutral runtime orchestration layer is implemented in source. The project is still not a working Live2D model because production PSD, Cubism authoring, compiled exports, and platform adapters are not present.
