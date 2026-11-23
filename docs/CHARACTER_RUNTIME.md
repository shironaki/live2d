# Character runtime integration

Status: SDK-independent runtime orchestration. It returns parameter values; it does not render a model or call Cubism SDK APIs.

## Public entry point
`createCharacterRuntime({ contract, parameterDefinitions, motions, expressions })`

- `update(input, deltaMs)` returns a complete parameter frame for every declared model parameter.
- `playMotion(name, { restart })`, `stopMotion()`
- `setExpression(name, { fadeMs })`
- `getState()`, `getStatus()`, `reset()`

## Frame composition order
1. Start with all model parameter defaults.
2. Apply smoothed tracking/body/gaze/blink/speech/expression-form channels from the input contract.
3. Blend the active motion clip over tracking, with its fade-in/fade-out weight.
4. Blend the selected expression over the motion frame.
5. Apply optional audio envelope to the configured mouth parameter.
6. Apply supplied physics-driver values, clamped to the declared parameter ranges.

This order makes explicit tracking values the baseline while allowing motions and expressions to animate selected facial/body values. Audio and physics are last-stage overrides for their designated parameters. A production adapter may choose a different order only after visual acceptance tests.

## Host input shape
Use dotted contract names for tracking and audio, and physics-driver source names for physics:
```js
const frame = runtime.update({
  "head.yawDegrees": 8,
  "head.pitchDegrees": -3,
  "gaze.x": 0.2,
  "blink.leftOpen": 1,
  "speech.mouthOpen": 0.35,
  "audio.mouthOpen": 0.4,
  frontHairPhysics: -0.18,
  leftHairPhysics: 0.12,
  rightHairPhysics: -0.08,
  jacketPhysics: 0.04
}, deltaMs);
```

## Example setup
```js
import { createCharacterRuntime } from "@ai-living-character/runtime-core";
import contract from "../model/input_contract.json" with { type: "json" };
import parameters from "../model/parameters.json" with { type: "json" };
import idle from "../model/motions/idle.json" with { type: "json" };
import greeting from "../model/motions/greeting.json" with { type: "json" };
import smile from "../model/expressions/smile.exp3.json" with { type: "json" };

const runtime = createCharacterRuntime({
  contract,
  parameterDefinitions: parameters.parameters,
  motions: { idle, greeting },
  expressions: { smile }
});
runtime.playMotion("idle");
runtime.setExpression("smile");
const parameterFrame = runtime.update(trackingSample, 16.67);
// Pass parameterFrame to the Cubism SDK adapter.
```

## Validation
```bash
cd runtime-core && npm test
```
Tests cover all eight real expression files, both motion clips, complete frame output, expression fades, motion lifecycle, audio/physics precedence, reset, and invalid expression references.

## Important limitations
- No Cubism SDK or rendering dependency is included.
- Tracking samples and physics values must come from a platform adapter.
- Mouth amplitude is not phoneme/viseme lip sync.
- Fade blending is parameter-space blending, not Cubism motion/expression playback.
- This runtime cannot replace the missing editable PSD, Cubism project, or compiled model.
