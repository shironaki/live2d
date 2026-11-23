# Ai — runtime integration matrix

Status: platform boundary and delivery plan. Actual platform applications and compiled model assets remain separate deliverables.

| Target | Model format / renderer | Input | Output | Current state |
|---|---|---|---|---|
| VTube Studio (desktop) | Cubism runtime model package imported by VTS | VTS tracking; optional bridge injection | Live avatar | WebSocket bridge exists; production model import not verified |
| Windows companion | Official Cubism SDK for chosen Windows toolchain | Webcam, mic, hotkeys, mouse | Transparent desktop avatar | Architecture documented; app not implemented |
| Android companion | Official Cubism SDK Android + OpenGL ES | Camera, mic, touch | On-screen live avatar | Architecture documented; app not implemented |
| Telegram bot | Server-side render from licensed model/runtime | Bot commands / selected expression | PNG, GIF or video message | Media payload helper exists; renderer and bot integration not implemented |
| Telegram Mini App | Optional web runtime only if explicitly chosen | Touch / browser input | Embedded interactive preview | Not in current no-webview baseline |

## Important Telegram boundary

A Telegram Bot API chat message cannot host an always-running native Live2D model. The bot can send rendered PNG/GIF/video media. An interactive avatar requires a separate supported surface such as a Mini App or an external companion app. Do not describe a sent GIF as a live interactive model.

## Shared package contract

A release model package must include the Cubism-exported `.model3.json`, `.moc3`, all referenced textures, physics settings, and the exported expression/motion assets actually used by the model. Keep the editable `.cmo3` authoring project and layered PSD in the private production source archive. Never fabricate these files from the renderer-neutral JSON templates.

## Platform sequencing

1. Complete and approve the layered PSD and license review.
2. Rig and export the model in Cubism Editor; verify package loading in VTube Studio.
3. Stabilise the shared parameter/runtime contract against the real model.
4. Implement Windows and Android native hosts using the same approved package.
5. Add Telegram rendering as a separate output pipeline; begin with static PNG, then short GIF/video.
6. Consider interactive Telegram embedding only if the user explicitly changes the no-webview requirement.

## Device acceptance

- Windows: DPI changes, sleep/resume, transparent edges, input toggles, camera/mic permission handling.
- Android: physical-device thermal/battery test, lifecycle pause/resume, rotation, memory recovery, offline rendering after model install.
- Telegram: verify dimensions, animation duration, file size, transparency/fallback behaviour and correct expression mapping on real clients.
