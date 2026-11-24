# Ai Live2D — handoff for continuing in a new ChatGPT conversation

Last updated: 2026-11-23 (Europe/Prague)

This document is the canonical handoff for continuing work on Ai without asking the user to repeat the project history. Read it before making changes.

## 1. Repository and working rules

- Repository: https://github.com/shironaki/live2d
- Active work branch: `feature/ai-living-character`
- Keep all project changes on this branch. Do not modify `main`.
- User works primarily from an Android phone.
- User prefers substantial, consolidated progress in the repository rather than many tiny chat patches or ZIP archives.
- Do not create ZIP deliverables unless explicitly requested.
- Do not add GitHub Actions or CI workflows; user explicitly does not want GitHub Actions.
- User has authorized repository changes on the feature branch.
- Be concise, report actual commits and tests, and do not claim work is complete unless the corresponding artifact exists and has been verified.

## 2. Project goal

Create a reusable, full-body Live2D model of the character **Аи (Ai)**, with a production-quality editable source and runtime exports. The intended use spans VTube Studio, Windows, Android, and Telegram-compatible rendered media.

### Accepted visual direction

- Long straight black hair with crimson highlights.
- Red eyes; pale neutral skin; delicate face.
- Black choker with a small circular metal accent.
- Burgundy top and black leather jacket with metal details.
- Working full-body extension: dark pleated skirt, dark tights, black platform boots.
- Expressions: neutral, smile, shy, curious, laugh, surprised, sad, angry.
- Motions: idle breathing, blink, head turns, hair/cloth physics, greeting, laugh, farewell.

The supplied portrait is cropped. The lower-body design is a concept extension and still needs visual review. Do not silently change the character identity or outfit.

## 3. Critical distinction: what exists and what does not

### Existing repository assets/specifications

- Renderer-neutral JavaScript runtime core (`0.5.0`) and input/parameter contracts.
- Eleven expression parameter templates (covering all eight canonical Ai expressions: `neutral`, `smile`, `shy`, `curious`, `laugh`, `surprised`, `sad`, `angry`, plus `happy`, `annoyed`, `sleepy`) and six motion templates.
- Parameter mapping, motion player with priority/idle-resume, blink controller, deterministic secondary physics solver, temporary expression hold/return, live gaze/blink/speech coexistence, and adapter contract.
- VTube Studio WebSocket bridge with model/parameter/hotkey inspection, custom parameter registration, and target range validation (not yet verified against a real production Ai model).
- Telegram rendered-media payload helper with Gate E size/dimension checks, static PNG fallback, and 429 rate-limit classification (not a complete bot integration or renderer).
- Zero-dependency PSD/PSB binary layer inspector utility (`tools/inspect_live2d_psd.py`, optional `psd-tools` + built-in binary fallback + `--compare-manifest` Ai adaptation mapper) and Gate C Cubism export validator (`tools/validate_cubism_package.py` + JS `validateModel3Manifest`).
- Canonical Ai artwork references (`artwork/source/ai_reference.jpg`, `ai_character_sheet.png`, `ai_fullbody_concept.png`), reproducible 92-layer PSD generator (`tools/build_ai_fullbody_psd.py`), verified `3000×5000` 12-group / 92-layer PSD (`artwork/source/ai_fullbody.psd`, `49.45 MB`, `92/92` non-empty painted layers), visual verification proofs (`artwork/previews/`), and inspection report (`artwork/inspections/ai_fullbody_psd_report.json`).
- Interactive HTML5 2D Rig & 92-Layer Preview Studio (`preview/server.mjs`, `preview/index.html`, `preview/app.js`, `preview/assets/`) running `@ai-living-character/runtime-core@0.5.0` live at 60 fps.
- Artwork manifest, rig specification, unified preflight validator, and documentation.
- Production planning documents listed below.

### Not yet delivered

- Completed Cubism Editor authoring project (`.cmo3`) built from `artwork/source/ai_fullbody.psd`.
- Compiled model (`.moc3`), `.model3.json`, textures and `.physics3.json` exports.
- Cubism-exported expression and motion files.
- Verified VTube Studio import of the final Ai model.
- Windows native companion app.
- Android native companion app.
- Telegram rendering service/bot integration.

Never present a JSON parameter template as an exported Cubism motion or expression. Never synthesize or invent `.moc3`/`.cmo3` files.

## 4. Key project files

### Core specifications
- `docs/CHARACTER_SPEC.md` — character identity and visual specification.
- `docs/ART_PRODUCTION_BRIEF.md` — production art brief.
- `docs/ARTWORK_ACCEPTANCE.md` — art acceptance criteria.
- `docs/AI_ARTWORK_ADAPTATION.md` — adaptation process for an existing base model.
- `docs/AI_CUBISM_PARAMETER_MAP.md` — parameter definitions and calibration.
- `docs/AI_LAYER_NAMING_AND_OVERLAP.md` — PSD layer hierarchy and hidden overlap requirements.
- `docs/AI_EXPRESSION_MOTION_CATALOG.md` — expression and motion intent.
- `docs/AI_RUNTIME_INTEGRATION_MATRIX.md` — platform integration boundaries.
- `docs/AI_QA_RELEASE_GATES.md` — evidence-based release checklist.
- `docs/BASE_MODEL_CANDIDATES.md` — free base-model discovery and license cautions.
- `docs/BASE_MODEL_ADAPTATION.md` — base model intake/adaptation process.
- `docs/PROGRESS.md` — current status and blockers.
- `docs/ROADMAP.md` — project roadmap.
- `docs/ANDROID_WINDOWS_HOST.md` — native host architecture and SDK gate.
- `docs/VTUBE_STUDIO.md` — VTube Studio bridge notes.
- `docs/TELEGRAM_DELIVERY.md` — Telegram rendered media boundary.

### Machine-readable specs and runtime
- `model/parameters.json`
- `model/rig_spec.json`
- `model/expressions.json` and `model/expressions/*.exp3.json`
- `model/motions.json` and `model/motions/*.json`
- `model/input_contract.json`
- `runtime-core/src/`
- `tools/inspect_live2d_psd.py`
- `tools/validate_cubism_package.py`
- `tools/preflight.py`
- `tests/test_inspect_live2d_psd.py`
- `tests/test_cubism_package.py`

Note: files named `.exp3.json` in this repository currently contain parameter templates, not verified Cubism Editor exports.

## 5. Inspected donor PSD (`Vtuber_Base_-_Alta_Frost.psd`) and adaptation decision

`Vtuber_Base_-_Alta_Frost.psd` (`1,792,011` bytes, BOOTH `3256975` by Xethael Eotres) **has been fully inspected** (structural inventory, pixel-fill statistics, and rendered visual layer previews). Full details are in `docs/ALTA_FROST_PSD_INSPECTION.md` and `artwork/inspections/alta_frost_psd_report.json`.

### Key verified findings
- **Canvas:** `1048 × 2048 px`, `8-bit RGB`, `4` channels (`10` groups + `59` leaf layers: `21` visible, `38` hidden variants/templates, `0` masks, duplicate `"eyebrow left short"`, `7` edge-clipped layers including legs touching `y = 2048`).
- **Visual reality (`UNCOLORED_LINEART_TEMPLATE`):** Every non-empty layer is **1–2 px dark-brown/gray contour lineart only** (`0.3%–29.2%` bbox fill, **0% opaque skin, sclera, iris, hair, or body color fill**). Construction contours show straight through overlapping parts, `4` mask layers (`eye skin left/right - FILL THIS IN`, `mouth skin top/bottom - FILL THIS IN...`) are empty `1×1 px` placeholders, hair templates reach mid-chest at most with unsplit bangs, arms/legs are single unsegmented contours, and **zero clothing/accessories exist**.
- **Adaptation decision:** Use Alta Frost **only** as a non-exported `00_Guides/PoseGuide` proportion/landmark underlay on a fresh `3000 × 5000 px` 12-group / 92-layer Ai PSD scaffold generated via `tools/build_ai_psd_scaffold.py`. All visible Ai lineart, opaque base fills, shading, split hair/eye/mouth/limb parts, hidden overlaps, and outfit (`Choker`, `Top_Burgundy`, `Jacket`, `LowerBody`) must be newly painted.
- **Repository hygiene:** `shironaki/live2d` is currently **private** (`visibility: private`). Before ever making the repository public, `Vtuber_Base_-_Alta_Frost.psd` must be removed (`git rm`) and purged from public history because the BOOTH listing does not grant public redistribution of the donor PSD.

## 6. Base-model license cautions

Previously identified candidates are recorded in `docs/BASE_MODEL_CANDIDATES.md`. The key caution is that permission to edit or personally rig a free model does not automatically permit public redistribution of its PSD or derivatives.

A previously researched candidate:
- Xethael Eotres BOOTH layered PSD: https://booth.pm/en/items/3256975
- Listing was described as free and editable, with resale prohibited; public redistribution permission was not clear.
- Treat this as private adaptation only until the current creator terms are verified or explicit permission is obtained.

Other candidate links and their limitations are documented in the candidate file. Re-check current creator terms at the point of use. Do not treat “free download” as an unrestricted license.

## 7. Current runtime and testing notes

The runtime-core package version is **0.6.0**.

Verified test results executed on 2026-11-23:
- `npm --prefix runtime-core test`: **62/62 passed** (PCM voice-envelope lip-sync detector, Cubism SDK host bridge with static portrait fallback, blink controller, secondary physics solver, character runtime with 11 expressions / 6 motions / idle auto-resume / priority / temporary expression hold / live gaze+blink coexistence, `.model3.json` validator, parameter mapper, motion player, frame adapter, Gate E rendered Telegram pack + Bot service, and VTube Studio 16-parameter session runner).
- `python3 -m unittest discover -s tests -v`: **43/43 passed** (artwork manifest, Gate C Cubism package validator, zero-dependency PSD binary parser + lineart/adaptation assessment, `3000×5000` 92-layer PSD scaffold generator, verified `artwork/source/ai_fullbody.psd` 92-layer binary/pixel/preview checks, Telegram PNG/GIF pack & Windows/Android/Cubism-guide contract checks, offline Android bundler & post-Cubism VTS release finalizer, model/expression/input manifests, motion manifest, rig spec).
- `python3 tools/validate_artwork_manifest.py`, `validate_rig_spec.py`, `validate_motion_manifest.py`: **PASS**.
- `python3 tools/preflight.py`: **0 manifest/schema errors**, `artwork/source/ai_reference.jpg` and `artwork/source/ai_fullbody.psd` verified present; exits `2` (`NOT EXPORT-READY`) solely because downstream Cubism Editor exports (`model/Ai.moc3`, `model/Ai.model3.json`, `model/Ai.physics3.json`) are pending.

## 8. Platform reality

- **VTube Studio:** can load a properly exported Cubism model package. The bridge exists, but final model compatibility is unverified.
- **Windows:** requires a native host and compatible official Cubism SDK integration; not implemented.
- **Android:** requires a native host (planned Kotlin/OpenGL ES) and compatible official Cubism SDK integration; not implemented.
- **Telegram Bot API:** chat messages can carry rendered PNG/GIF/video media. It does not host an always-running interactive native Live2D model inside an ordinary chat. An interactive embedded surface would require a separate Mini App/web runtime, which is not in the current baseline.
- Do not bundle proprietary Cubism Core/SDK binaries or redistribute them without checking Live2D's current license and terms.

## 9. Recommended next work sequence

1. ~~**PSD inspection**~~ — **Completed** (`docs/ALTA_FROST_PSD_INSPECTION.md`, `artwork/inspections/alta_frost_psd_report.json`).
2. ~~**Adaptation decision**~~ — **Completed**: removed third-party BOOTH donor PSD (`Vtuber_Base_-_Alta_Frost.psd`) from the branch and moved to an original Ai artwork pipeline.
3. ~~**Ai art production**~~ — **Completed**: built `artwork/source/ai_fullbody.psd` (`3000×5000`, 12 groups / 92 painted layers, `49.45 MB`) via `tools/build_ai_fullbody_psd.py` with visual proof renders (`artwork/previews/`) and interactive HTML5 2D rig preview (`preview/`).
4. **Cubism authoring** — import `artwork/source/ai_fullbody.psd` into Live2D Cubism Editor, build ArtMeshes/deformers/physics per `model/rig_spec.json`, and save editable `.cmo3`.
5. **Model export and QA** — export real runtime assets, validate parameter IDs and test deformation extremes.
6. **VTube Studio verification** — import the production model and test expressions, motion, tracking and physics.
7. **Host implementations** — Windows and Android companion apps.
8. **Telegram pipeline** — render PNG first, then GIF/video; integrate with bot after renderer is proven.

## 10. How the next assistant should begin

Start by reading this handoff and `docs/PROGRESS.md`. Then inspect the current branch tree and relevant files before editing. If the PSD is still unavailable or the analysis tool remains restricted, state that plainly and proceed with independent implementation work; do not ask the user to repeat project requirements already documented here.

The user asked to continue the work in a new chat. Keep this handoff as the single entry point and update it whenever the actual project state materially changes.
