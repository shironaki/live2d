# VTube Studio bridge

This is an optional output adapter for VTube Studio's public WebSocket API. It does not load a Cubism model or replace the Cubism SDK. Ai's Cubism model must first be imported into VTube Studio and expose compatible parameter IDs.

## Requirements
- VTube Studio running with its public API enabled.
- A local WebSocket endpoint (default `ws://localhost:8001`).
- User-approved VTube Studio plugin authentication.
- Node 18+ host or another host that supplies a WebSocket-compatible `socketFactory`.

## Authentication and inspection flow
1. Create the client and call `connect()` (optionally call `getApiState()`).
2. Call `requestAuthenticationToken()`; VTube Studio displays its plugin permission prompt.
3. After the user approves, store the returned token in the host's secure credential store (never commit it).
4. Call `authenticate(token)` on subsequent sessions.
5. Call `getCurrentModel()`, `getInputParameterList()`, `getHotkeys()`, or `createCustomParameter(...)` to inspect/register target parameters and validate ranges with `validateVTubeStudioMapping({ mapping, parameterDefinitions, availableParameters })`.
6. Call `injectParameters(values)` (or `vts.pushFrame(frame)`) and `triggerHotkey(hotkeyID)` as needed.
7. Call `disconnect()` when the host exits.

## Example
```js
import { createVTubeStudioClient, createVTubeStudioFrameAdapter } from "@ai-living-character/runtime-core";

const client = createVTubeStudioClient({
  socketFactory: (url) => new WebSocket(url),
  pluginName: "Ai Living Character",
  pluginDeveloper: "Your display name"
});
await client.connect();
const token = await client.requestAuthenticationToken(); // user approves in VTS
await client.authenticate(token);

const vts = createVTubeStudioFrameAdapter({
  client,
  mapping: {
    ParamAngleX: "FaceAngleX",
    ParamAngleY: "FaceAngleY",
    ParamAngleZ: "FaceAngleZ",
    ParamEyeBallX: "EyeLeftX",
    ParamEyeBallY: "EyeLeftY",
    ParamMouthOpenY: "MouthOpen"
  }
});
await vts.pushFrame(runtimeFrame);
```

The example mapping is illustrative, not guaranteed to match every VTS model. Check the imported model's parameter IDs and ranges in VTube Studio and explicitly map each source parameter to a real target. For left/right eye gaze, map both outputs separately if the target model requires it.

## Security and limitations
- The client does not persist or log authentication tokens.
- Do not expose the VTS WebSocket to the public internet.
- Browser pages served over HTTPS cannot normally connect to an insecure local `ws://` endpoint; use a local desktop bridge or a secure host.
- API connectivity tests with a mock WebSocket do not certify a real VTS session.
- VTS support is one integration target; Android, Windows-native, and Telegram delivery still require their own host adapters and real model exports.
