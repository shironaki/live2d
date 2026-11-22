# Roadmap

## Phase 0 — Repository foundation
- [x] Initialize repository and project documentation
- [x] Define character identity and model parameter contract
- [x] Define expression and platform plans
- [x] Add eight expression parameter templates
- [x] Define renderer-neutral tracking / speech / expression input contract
- [x] Add hardened manifest preflight and Python unit tests
- [x] Add SDK-independent JavaScript parameter mapper and Node tests
- [x] Add stateful mapper lifecycle, package entrypoint, and contract validator against real manifests

## Phase 1 — Character artwork
- [ ] Approve full-body design extension beyond the supplied portrait
- [ ] Create clean layered PSD with hidden overlap coverage
- [ ] Review face, hair, outfit, and silhouette against reference
- [ ] Pass artwork acceptance checklist

## Phase 2 — Live2D rig
- [ ] Import PSD into Cubism Editor
- [ ] Create ArtMeshes and deformers
- [ ] Implement head/body/eye/mouth parameters
- [ ] Add hair and clothing physics
- [ ] Apply and tune expression templates against actual artwork
- [ ] Create idle motions and phoneme/viseme-aware lip-sync mapping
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
The repository now contains a stateful renderer-neutral mapping core and a validator for its real JSON contracts. The project is **not** a working Live2D model yet: production layered PSD, Cubism authoring project, compiled model, motion files, and platform apps are still missing.
