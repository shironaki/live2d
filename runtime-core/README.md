# Runtime core

Renderer-neutral JavaScript utilities for translating normalized tracking and speech inputs into Cubism parameter values. This package deliberately does not import a Cubism SDK and cannot render a model by itself.

## Requirements
- Node.js 18+

## Test
```bash
npm test
```

## API
- `validateCharacterContract(contract, parameterDefinitions)` — validates the complete runtime contract against the model manifest.
- `mapCharacterInputs({ contract, parameterDefinitions, input, previous, deltaMs })`
- `resolveExpression(contract, eventName)`
- `listPhysicsDrivers(contract)`
- `clamp(value, min, max)`, `mapRange(value, inputRange, outputRange)`, `smoothValue(previous, target, deltaMs, timeConstantMs)`

The host application loads `model/input_contract.json` and `model/parameters.json`, validates them, then passes the resulting parameter frame to its Live2D SDK adapter after a real model has been exported. Missing tracking/speech inputs ease toward parameter defaults. Camera axis signs still require device calibration.
