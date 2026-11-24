# Roadmap

## Phase 0 — Runtime and production design
- [x] Character identity and model parameter contract
- [x] Eleven expression templates (all eight canonical Ai expressions + three supplementary presets)
- [x] Tracking, speech, audio, and physics input contract
- [x] Stateful parameter mapper and contract validator
- [x] PSD layer specification, zero-dependency PSD binary inspector, and Ai adaptation mapper
- [x] Rig graph, deformer order, and physics design
- [x] Six keyframe clips (idle, greeting, blink, curious, laugh, farewell) and motion player
- [x] Character runtime 0.6.0 orchestrator with idle auto-resume, priority, temporary expression hold, blink controller, secondary physics solver, real-time PCM voice-envelope lip-sync detector, and Cubism SDK host bridge with static portrait fallback
- [x] Renderer-neutral parameter-frame adapter contract and Gate C Cubism export validator
- [x] Optional VTube Studio WebSocket inspection/authentication/injection bridge and Telegram Gate E fallback helpers

## Phase 1 — Character artwork
- [x] Accept proposed lower-body extension as the working full-body design direction
- [x] Create editable full-body PSD with 92 specified layers (`artwork/source/ai_fullbody.psd`, `3000×5000` 8-bit RGB)
- [x] Paint hidden overlap areas for face, hair, neck, torso, sleeves, hands, and lower body (`tools/build_ai_fullbody_psd.py`)
- [x] Validate PSD structure and review rendered layer composites (`artwork/inspections/ai_fullbody_psd_report.json`, `artwork/previews/`, `preview/`)

## Phase 2 — Cubism authoring (requires official Live2D Cubism Editor on desktop)
- [x] Author step-by-step Cubism Editor import, ArtMesh, deformer, keyform, and physics blueprint (`docs/CUBISM_EDITOR_AUTHORING_GUIDE.md`)
- [ ] Import `artwork/source/ai_fullbody.psd` into Live2D Cubism Editor and save `Ai.cmo3`
- [ ] Create ArtMeshes and deformers from `model/rig_spec.json`
- [ ] Tune head/body/eye/mouth parameters on actual Cubism geometry
- [ ] Add hair and clothing physics and export `model/Ai.physics3.json`
- [ ] Export `model/Ai.moc3`, `model/Ai.model3.json`, textures, and Cubism `.motion3.json` assets

## Phase 3 — Platform adapters & media delivery
- [x] Interactive browser & Telegram Mini App studio (`preview/`) with 60 fps 92-layer rig, live mic/audio-file lip-sync, and mobile navigation
- [x] Batch rendered Telegram Gate E media pack (`tools/render_telegram_pack.py` -> 11 PNG portraits + 6 animated GIFs in `artwork/renders/telegram/`) and Bot API service (`platforms/telegram/bot-service.mjs`)
- [x] VTube Studio session & 16-parameter streaming bridge (`platforms/vtube-studio/ai-vts-bridge.mjs` + `ai_vts_parameter_map.json`)
- [x] Windows `.NET 8` WPF + `WebView2` transparent borderless desktop companion (`platforms/windows/`) with `Ctrl+Alt+T` click-through toggle and static portrait fallback
- [x] Android Kotlin companion (`platforms/android/`) with lifecycle-safe mic lip-sync, cutout/rotation-safe viewport, app-private asset storage, and static portrait fallback
- [ ] Verify VTube Studio, Windows, and Android hosts against the final Cubism Editor `.moc3` export + official licensed Cubism SDK

## Phase 4 — Release
- [ ] Final Cubism SDK version/license verification for binary distribution
- [ ] Physical-device Windows DPI / Android thermal QA against exported `.moc3`

## Current honest status
Original `3000×5000` 92-layer PSD artwork (`artwork/source/ai_fullbody.psd`), `@ai-living-character/runtime-core@0.6.0`, rendered Telegram PNG/GIF media pack, Telegram Bot/Mini-App studio, VTube Studio streaming runner, and Windows/Android companion host applications are implemented and tested. Only the manual Live2D Cubism Editor authoring/export step (`Ai.cmo3` -> `Ai.moc3` / `Ai.model3.json` / `Ai.physics3.json`) and final SDK binary binding remain.
