# Parameter frame adapter contract

This module is the seam between the renderer-neutral runtime and a real renderer. It does **not** import, emulate, or claim to implement Live2D Cubism SDK.

## Host contract
The host supplies an object with two synchronous methods:
- `setParameterValueById(id, value)` — write one model parameter.
- `updateAndDraw()` — run the renderer's model update and draw for this frame.

Call `applyParameterFrame(adapter, frame, parameterDefinitions)` after each runtime update. The helper writes every declared parameter exactly once, clamps values to declared ranges, substitutes defaults for missing/non-finite values, then calls update/draw once.

## Example
```js
const frame = runtime.update(trackingSample, deltaMs);
applyParameterFrame(cubismHostAdapter, frame, parameterDefinitions);
```

`cubismHostAdapter` must be implemented against the actual Cubism SDK version and target runtime. Its methods above are this project's host contract, not official SDK method names. The integration must also handle model loading, texture binding, viewport, lifecycle, and error reporting.

## Tests
A mock adapter verifies complete parameter writes, range clamping, default fallback, one draw call, and malformed input rejection. Mock tests do not certify a Cubism SDK integration.
