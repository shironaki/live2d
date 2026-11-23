# Ai — QA and release gates

No gate may be marked passed based only on a written specification. Attach test evidence (screenshots, recordings, logs with secrets removed, or reproducible test output) to the release record.

## Gate A — source artwork

- [ ] Editable layered PSD opens in the agreed editor and preserves layer names/groups.
- [ ] Neutral flattened composite matches approved Ai design.
- [ ] Hidden overlap is painted for head, eyes, hair, jacket, hands and lower body.
- [ ] No donor/source license restriction is violated by adaptation, publication or redistribution.
- [ ] Full-body silhouette and lower-body extension visually approved.

## Gate B — Cubism authoring

- [ ] ArtMeshes cover every required deformable part; no accidental merged features.
- [ ] Deformer hierarchy and draw order match `model/rig_spec.json`.
- [ ] Every canonical parameter exists with exact ID and intended range.
- [ ] Min/default/max and combined extremes show no holes, clipping or intersections.
- [ ] Blink, gaze, mouth, expressions and physics reviewed at full and thumbnail scale.
- [ ] Physics settles without runaway oscillation or garment/hair intersections.

## Gate C — export integrity

- [ ] Editable `.cmo3` saved.
- [ ] Runtime `.moc3`, `.model3.json`, textures and physics export together.
- [ ] Every referenced path resolves; no missing texture or motion.
- [ ] Exported expressions and motions are from Cubism Editor and load in target runtime.
- [ ] Package version and SDK compatibility are recorded.
- [ ] SDK/Core redistribution and licensing conditions are satisfied.

## Gate D — runtime and host

- [ ] Runtime input validation rejects unknown IDs and out-of-range values safely.
- [ ] Parameter composition order is deterministic: base pose, motion, expression, tracking/audio, physics, clamp.
- [ ] VTube Studio import and bridge tested against the production model.
- [ ] Windows and Android lifecycle/performance tests pass on actual devices.
- [ ] Camera/microphone permissions are opt-in; no raw media or tokens in logs.

## Gate E — Telegram delivery

- [ ] PNG fallback is available for every required expression.
- [ ] GIF/video dimensions, duration, size and client playback are verified.
- [ ] Bot integration handles upload failures and rate limits.
- [ ] No claim of interactive chat rendering unless a separate interactive surface exists.

## Release labels

- **Prototype**: runtime templates and rough art only.
- **Rig-ready**: approved layered PSD with overlap and license clearance.
- **Rigged**: editable Cubism project with tested meshes/deformers/physics.
- **Runtime-ready**: exported model package loads in target renderer.
- **Release**: target platform acceptance gates passed with evidence.

Current repository status is below Release. See `docs/PROGRESS.md`.
