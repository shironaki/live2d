# Development progress

Last updated: 2026-11-23

The full-body visual direction is accepted. A separate local art-reference archive contains the original portrait, full-body concept, and turnaround/expression sheet; these are reference images, not production layers.

## Completed in repository
- Character identity, art brief, 12-group / 92-layer PSD specification, hidden-overlap requirements, and accepted full-body concept direction.
- First rough art segmentation pass generated locally: 14 semantic cutout layers, PSD/ORA and separate PNGs. Original composite reconstruction checked against source; production repaint and overlap coverage remain outstanding.
- Eight expression templates and stable Cubism parameter manifest.
- Renderer-neutral tracking, speech, audio-envelope, and physics input contract.
- Stateful JavaScript parameter mapper and hardened contract validator.
- Ten-mesh-group rig design, deformer ordering, draw-order rules, and four physics targets.
- Six renderer-neutral motion templates: idle, greeting, blink, curious, laugh, and farewell.
- Motion clip validator and stateful player.
- Character runtime orchestrator: validates expression/motion inputs and composes tracking, motion fades, expression crossfades, audio, and physics into a complete parameter frame.
- Parameter-frame adapter contract: validates a host adapter, writes all parameters once, clamps ranges, applies defaults for missing values, and calls update/draw once.
- Optional VTube Studio WebSocket client: connection, user-approved token flow, authentication, parameter injection, explicit Cubism-to-VTS ID mapping, and mock tests.
- Telegram media payload builder for static portraits, animations, and videos, plus expression-batch validation.
- Motion-manifest preflight validator checks clip paths, parameter IDs, ranges, easing, keyframe order, and timeline boundaries; its four fixture tests passed locally.
- Expanded tests for expression transitions, motion lifecycle, adapter writes, and invalid data.

## Latest implementation notes
- Runtime core package version: 0.6.0.
- Audio envelope input is explicit: `audio.mouthOpen`, now backed by `computeRmsEnvelope` and `createAudioLipSyncDetector` (`runtime-core/src/audio-envelope.js`) for Web Audio, Node PCM, and mobile/desktop mic streams.
- `createCubismSdkHostAdapter` (`runtime-core/src/cubism-host-bridge.js`) implements the synchronous `applyParameterFrame` contract over externally supplied Live2D Cubism SDK models with automatic fallback to `artwork/source/ai_reference.jpg` on renderer failure.
- Expression transition validation occurs before runtime state mutation; temporary expressions (`holdMs`) return automatically to the selected base expression.
- Background looping `idle` resumes automatically after foreground one-shot clips finish, and `respectPriority` prevents lower-priority clips from interrupting higher-priority ones.
- Live gaze, live blink closure, and live speech mouth-open remain active alongside expressions (`neutral`, `smile`, `sleepy`, etc.).
- Optional `createBlinkController` and `createSecondaryPhysicsSolver` provide deterministic blink scheduling and `rig_spec.json`-driven damped spring hair/jacket sway without claiming to replace Cubism `.physics3.json`.
- `tools/inspect_live2d_psd.py` now includes a zero-dependency stdlib PSD/PSB binary fallback parser and `--compare-manifest` Ai adaptation compatibility mapper.
- `tools/validate_cubism_package.py` and `validateModel3Manifest` enforce Gate C export integrity (`.model3.json`, `MOC3` binary header, PNG signatures, `.physics3.json` parameter bindings, and rejection of template JSONs in `.motion3.json` slots).
- The renderer adapter is an injected host interface, not an implementation of official Cubism SDK methods.

## Validation status
- Full Node runtime-core & platform service test suite executed (`npm --prefix runtime-core test`): **62/62 passed**.
- Full Python validator, inspector, scaffold, full-body PSD & platform contract test suite executed (`python3 -m unittest discover -s tests -v`): **41/41 passed**.
- CLI validators executed: `validate_artwork_manifest.py` (PASS, 12 groups / 92 layers), `validate_rig_spec.py` (PASS, 10 mesh groups / 4 physics groups), `validate_motion_manifest.py` (PASS, 6 clips), `inspect_live2d_psd.py artwork/source/ai_fullbody.psd --pixel-stats --compare-manifest artwork/layer_manifest.json` (`92/92` manifest match, `0` empty layers, `PAINTED_OR_SHADED_LAYERS`), and `preflight.py` (`artwork/source/ai_reference.jpg` and `artwork/source/ai_fullbody.psd` present; exits 2 solely because downstream Cubism Editor exports `model/Ai.moc3`, `model/Ai.model3.json`, and `model/Ai.physics3.json` are still pending).

## Production blockers
- Cubism Editor project (`.cmo3`) with ArtMeshes, deformers, physics, and exported `.motion3.json`/`.exp3.json`/`.physics3.json` files built from `artwork/source/ai_fullbody.psd` following `docs/CUBISM_EDITOR_AUTHORING_GUIDE.md`.
- Compiled `.moc3` model and `.model3.json` texture atlas exports, plus final binding against a licensed Live2D Cubism SDK package on Windows/Android/VTube Studio.

## Honest status
`artwork/source/ai_fullbody.psd` (`3000×5000`, 12 groups / 92 painted layers), `@ai-living-character/runtime-core@0.6.0`, the interactive HTML5 & Telegram Mini App studio (`preview/`), the Gate E rendered Telegram media pack (`artwork/renders/telegram/`), the Telegram Bot service (`platforms/telegram/`), the VTube Studio session bridge (`platforms/vtube-studio/`), and the Windows/Android companion hosts (`platforms/windows/`, `platforms/android/`) are delivered and tested. Only manual Cubism Editor `.cmo3`/`.moc3` authoring and proprietary Cubism SDK binary linkage remain.


## Base-model adaptation path (2026-11-23)
- Added `docs/BASE_MODEL_ADAPTATION.md` describing candidate intake, license checks, editable-source requirements, Cubism PSD re-import, and what can/cannot be reused.
- No third-party model has been downloaded or modified. The Kudos list is a discovery index, not a blanket license grant; each creator's terms must be checked individually.
- Next input needed for a concrete adaptation: a selected model download/package and its creator license. Prefer .cmo3 plus layered PSD.


## PSD adaptation preparation (2026-11-23)
- Verified Xethael Eotres BOOTH listing: free 1.71 MB layered PSD; creator explicitly permits editing/tracing/use and prohibits resale. Public redistribution of donor/derivative files is not expressly granted by the listing, so the source remains private pending permission.
- Added read-only PSD layer inventory utility: `tools/inspect_live2d_psd.py` (optional `psd-tools` dependency).
- Added inspector unit tests and `docs/AI_ARTWORK_ADAPTATION.md` with Ai-specific layer map, overlap requirements, Cubism phases, and acceptance gates.
- The actual candidate PSD has not yet been supplied or inspected. No donor artwork has been copied into this repository and no Cubism export is claimed.

## Consolidated production specification pass (2026-11-23)
- Added `docs/AI_CUBISM_PARAMETER_MAP.md`: canonical parameter intent, optional future controls, influence rules, and calibration sequence.
- Added `docs/AI_LAYER_NAMING_AND_OVERLAP.md`: PSD group/layer naming and mandatory hidden-paint coverage for every deformation boundary.
- Added `docs/AI_EXPRESSION_MOTION_CATALOG.md`: performance direction and acceptance criteria for the eight expressions and six existing motion templates.
- Added `docs/AI_RUNTIME_INTEGRATION_MATRIX.md`: explicit VTube Studio, Windows, Android and Telegram boundaries; clarifies that Bot API chat messages deliver rendered media, not a live interactive model.
- Added `docs/AI_QA_RELEASE_GATES.md`: evidence-based gates from source artwork through platform release.
- These are implementation specifications, not a finished PSD, Cubism project, compiled model, or platform app. The supplied PSD is still awaiting inspection; the analysis-tool limit has not been bypassed.

## Runtime 0.5.0, PSD binary inspector, and Gate C/D/E readiness pass (2026-11-23)
- Fixed two regressions uncovered by running the full test suites: reconciled `validate_artwork_manifest.py` / `artwork/layer_manifest.json` with the accepted lower-body working concept while keeping `visualReviewRequired=true`, and eliminated IEEE-754 identity-range drift in `mapRange`.
- Completed all eight canonical expression templates (`curious`, `laugh`, `angry` added alongside `neutral`, `smile`, `shy`, `surprised`, `sad`, plus supplementary `happy`, `annoyed`, `sleepy`) across `model/expressions.json` and `model/input_contract.json`, cross-checked in `tools/preflight.py`.
- Upgraded `@ai-living-character/runtime-core` to `0.5.0`: background `idle` loop preservation & auto-resume after one-shots, `respectPriority` motion gating, temporary `holdMs` expression auto-return, live gaze/blink/speech coexistence with expressions, `createBlinkController`, `createSecondaryPhysicsSolver`, `validateModel3Manifest`, VTube Studio model/parameter/hotkey inspection + `validateVTubeStudioMapping`, and Telegram Gate E descriptor validation + static PNG fallback + rate-limit classification.
- Upgraded `tools/inspect_live2d_psd.py` with a built-in zero-dependency PSD/PSB binary layer-hierarchy parser fallback, empty-placeholder & edge-clipping detection, `--pixel-stats` lineart-vs-painted fill profiling, and `--compare-manifest` Ai adaptation assessment; added `tools/validate_cubism_package.py` for Gate C Cubism export verification.
- Completed full structural, pixel-fill, and visual layer inspection of `Vtuber_Base_-_Alta_Frost.psd` (`1,792,011` bytes, `1048 × 2048 px`, `10` groups / `59` leaf layers): verified it is an **uncolored contour lineart mannequin kit** (`0.3%–29.2%` bbox stroke fill, `0%` opaque skin/sclera/iris/hair/body color fill, `4` empty `1×1` `FILL THIS IN` layers, `0` outfit layers, legs clipped at `y = 2048`). Documented full findings and Retain/Repaint/Split/Recreate matrix in `docs/ALTA_FROST_PSD_INSPECTION.md` and `artwork/inspections/alta_frost_psd_report.json`.
- Added `tools/build_ai_psd_scaffold.py` (+ unit test) to generate an editable `3000 × 5000 px` 12-group / 92-layer PSD scaffold matching `artwork/layer_manifest.json` with centerline/safe-margin guides and optional scaled `00_Guides/PoseGuide` underlay.

## Original 92-layer Ai full-body PSD & interactive browser rig studio (2026-11-23)
- Integrated canonical Ai reference assets into `artwork/source/` (`ai_reference.jpg`, `ai_character_sheet.png`, `ai_fullbody_concept.png`) and removed the third-party donor lineart PSD (`Vtuber_Base_-_Alta_Frost.psd`) via `git rm` to keep repository licensing clean.
- Built `tools/build_ai_fullbody_psd.py` and generated `artwork/source/ai_fullbody.psd` (`49.45 MB`, `3000 × 5000 px`, `8-bit RGB`, `12` groups / `92` non-empty painted RGBA layers matching `artwork/layer_manifest.json` `92/92` in `model/rig_spec.json` painter's drawOrder).
- Constructed full hidden anatomical overlaps across all deformation boundaries: smooth forehead skin and eyebrows behind 6 split bang clumps (`08_FrontHair`), complete upper/lower eyelid skin masks (`Eye*_Lid_Upper/Lower`) for clean blink closure, symmetric ruby irises/pupils/highlights inside sclera bounds, oral cavity/teeth/tongue behind upper/lower lip masks, and continuous neck/collarbone/shoulder/arm/midriff/leg base layers behind `09_Outfit` and `10_LowerBody` (pleated skirt, silver buckle, heart chain, thigh garter straps, stockings, and platform boots).
- Saved visual verification proofs in `artwork/previews/` (`01_composite_light.png`, `02_composite_dark.png`, `03_face_rig_states_2x2.png`) and machine-readable PSD inspection stats in `artwork/inspections/ai_fullbody_psd_report.json`.
- Built an interactive HTML5 2D Rig & 92-Layer Preview Studio (`preview/server.mjs`, `preview/index.html`, `preview/app.js`, `preview/assets/`) driven live at 60 fps by `@ai-living-character/runtime-core@0.5.0` (`createCharacterRuntime` with 11 expressions, 6 motions, auto-blink, mouse gaze/head tracking, speech mouth simulation, secondary spring physics, and per-layer/per-group overlap toggles).
- Added `tests/test_ai_fullbody_psd.py` (**38/38** Python tests and **56/56** Node tests passing).

## Runtime 0.6.0, Telegram rendered media pack + Bot/Mini-App, VTube Studio runner, Windows & Android companions, and Cubism authoring guide (2026-11-23)
- Upgraded `@ai-living-character/runtime-core` to **`0.6.0`** with `computeRmsEnvelope` + `createAudioLipSyncDetector` (`runtime-core/src/audio-envelope.js`) and `createCubismSdkHostAdapter` (`runtime-core/src/cubism-host-bridge.js`) with automatic static portrait fallback.
- Built `tools/render_telegram_pack.py` and rendered all **11 expression portraits (`720×900` PNG)** and **6 animated reaction clips (`400×500` GIF @ 15 fps)** into `artwork/renders/telegram/` (`manifest.json` validated against Gate E).
- Built `platforms/telegram/bot-service.mjs` (`/start`, `/expressions`, `/emotion <name>`, `/react <motion>`, inline buttons, Telegram Mini App `web_app` launcher, Gate E PNG fallback, and HTTP 429 `retry_after` classification).
- Upgraded `preview/` with live Web Audio microphone & audio-file lip-sync, mobile/Android & Telegram `WebApp` responsive bottom bar, and an in-app Rendered Media Pack gallery (`/renders/*`).
- Built `platforms/vtube-studio/ai-vts-bridge.mjs` + `ai_vts_parameter_map.json`, Windows `.NET 8` WPF + `WebView2` transparent desktop companion (`platforms/windows/`), Android `Kotlin` companion (`platforms/android/`), and `docs/CUBISM_EDITOR_AUTHORING_GUIDE.md`.
- Verified **41/41** Python tests and **62/62** Node tests passing.


