# Roadmap

## Phase 0 — Repository foundation
- [x] Initialize repository and project documentation
- [x] Define character identity and model parameter contract
- [x] Define expression and platform plans
- [x] Add eight expression parameter templates
- [x] Define renderer-neutral tracking / speech / expression input contract
- [x] Add hardened manifest preflight and Python unit tests
- [x] Add SDK-independent JavaScript parameter mapper and Node tests
- [x] Add stateful mapper lifecycle and runtime contract validator
- [x] Define machine-readable PSD layer plan and validator
- [x] Define ten-group rig graph, deformer order, and physics targets
- [x] Add idle/greeting keyframe clips and renderer-neutral motion player
- [x] Add rig/motion validators and automated tests

## Phase 1 — Character artwork
- [ ] Approve full-body design extension beyond supplied portrait
- [ ] Create clean layered PSD with hidden overlap coverage
- [ ] Review face, hair, outfit, and silhouette against reference
- [ ] Pass artwork acceptance checklist

## Phase 2 — Live2D rig
- [ ] Import PSD into Cubism Editor
- [ ] Create ArtMeshes and deformers from model/rig_spec.json
- [ ] Implement head/body/eye/mouth parameters
- [ ] Add hair and clothing physics
- [ ] Apply and tune expression templates against actual artwork
- [ ] Retune idle/greeting clips against actual geometry and export motion3
- [ ] Export and validate model package

## Phase 3 — Runtime integrations
- [ ] VTube Studio validation
- [ ] Windows desktop companion
- [ ] Android companion
- [ ] Telegram rendered reactions / external companion bridge

## Phase 4 — Release
- [ ] License and redistribution review
- [ ] Performance and compatibility testing
- [ ] Release archive with model, runtimes, and documentation

## Current honest status
The repository contains a validated renderer-neutral rig design and motion player. It is **not** a working Live2D model: actual layered PSD, Cubism authoring project, compiled model, and platform apps are still missing.
