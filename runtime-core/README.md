# Runtime core

Renderer-neutral JavaScript utilities for translating normalized tracking and speech inputs into Cubism parameter values. This package deliberately does not import a Cubism SDK and cannot render a model by itself.

## Requirements
- Node.js 18+

## Test
```bash
npm test
```

## Public API
Import from `@ai-living-character/runtime-core`:
- `validateCharacterContract(contract, parameterDefinitions)` — validate the full contract once during startup.
- `createCharacterMapper({ contract, parameterDefinitions })` — create a stateful mapper; call `update(input, deltaMs)` per frame, `reset()` to restore defaults, and `getState()` to inspect the current frame.
- `mapCharacterInputs({ contract, parameterDefinitions, input, previous, deltaMs })` — stateless mapping.
- `createCharacterRuntime({ contract, parameterDefinitions, motions, expressions, autoBlink, physicsGroups })` — full parameter-frame orchestrator with background idle resume, motion priority, temporary expression hold/return, live gaze/blink preservation, optional auto-blink, and optional secondary physics solver.
- `createBlinkController(options)` — randomised/deterministic blink curve that never interrupts deliberate closed-eye poses.
- `validatePhysicsGroups(physicsGroups, parameterDefinitions)` / `createSecondaryPhysicsSolver({ physicsGroups, parameterDefinitions })` — deterministic damped spring-lag solver for hair and jacket secondary sway (preview/fallback; does not replace Cubism `.physics3.json`).
- `validateModel3Manifest(manifest, { parameterDefinitions, requirePhysics })` — Gate C `.model3.json` manifest validator for JS hosts.
- `resolveExpression(contract, eventName)`
- `listPhysicsDrivers(contract)`
- `clamp`, `mapRange`, `smoothValue`
- `applyParameterFrame(adapter, frame, parameterDefinitions)` — push a complete frame to an injected renderer host contract.
- `createVTubeStudioClient(options)` / `createVTubeStudioFrameAdapter({ client, mapping })` / `validateVTubeStudioMapping(...)` — optional VTube Studio WebSocket API bridge, model/parameter/hotkey inspection, custom parameter creation, and range validation.
- `buildTelegramMediaRequest(...)` / `buildTelegramExpressionRequests(...)` / `validateTelegramMediaDescriptor(...)` / `buildTelegramReactionWithFallback(...)` / `classifyTelegramApiError(...)` — Telegram Bot API payloads, Gate E size/dimension checks, static PNG fallback, and rate-limit error classification.

## Host integration
The host application loads `model/input_contract.json` and `model/parameters.json`, validates them once, and passes each returned parameter frame to its Live2D SDK adapter. Missing tracking/speech inputs ease toward declared parameter defaults. Camera axis signs still require device calibration.

**Important:** this is a runtime core only. It does not replace the missing layered PSD, Cubism rig, compiled `.moc3`, physics export, or platform application.


## Cross-platform boundaries
The VTube Studio bridge requires the user to authorize a plugin and explicitly map model parameters to IDs exposed by the imported model. The Telegram helper only prepares Bot API payloads; it does not render or upload media. Windows and Android need native Cubism SDK hosts; see `docs/ANDROID_WINDOWS_HOST.md`.
