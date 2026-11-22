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
- `resolveExpression(contract, eventName)`
- `listPhysicsDrivers(contract)`
- `clamp`, `mapRange`, `smoothValue`

## Host integration
The host application loads `model/input_contract.json` and `model/parameters.json`, validates them once, and passes each returned parameter frame to its Live2D SDK adapter. Missing tracking/speech inputs ease toward declared parameter defaults. Camera axis signs still require device calibration.

**Important:** this is a runtime core only. It does not replace the missing layered PSD, Cubism rig, compiled `.moc3`, physics export, or platform application.
