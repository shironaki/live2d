# Ai — Windows Desktop Companion (`platforms/windows/`)

Native `.NET 8` WPF + `WebView2` borderless transparent desktop host implementing `docs/ANDROID_WINDOWS_HOST.md`:

- **Transparent, borderless, always-on-top** window (`AllowsTransparency="True"`, `DefaultBackgroundColor="Transparent"`).
- **Safe click-through toggle** (`WS_EX_TRANSPARENT`) bound to global Win32 hotkey `Ctrl+Alt+T` so input can never be trapped.
- **Persistent window geometry & DPI scaling** stored in `%APPDATA%\AiLivingCharacter\window-state.json` (zero tokens, camera frames, or audio buffers logged or persisted).
- **Sleep/resume & minimize handling**: reloads clean render state on `PowerModes.Resume` and throttles frame execution while minimized.
- **Static portrait fallback**: automatically displays `artwork/source/ai_reference.jpg` if the renderer or model fails to load.
- **Cubism SDK slot**: once `model/Ai.moc3` and `model/Ai.model3.json` are exported in Live2D Cubism Editor, connect your licensed Cubism SDK for Web / Native renderer via `createCubismSdkHostAdapter` (`runtime-core/src/cubism-host-bridge.js`). Do not bundle proprietary Live2D Core binaries into git.

## Build & Run (Windows 10/11 with .NET 8 SDK)
```powershell
node preview/server.mjs
dotnet run --project platforms/windows/AiDesktopCompanion.csproj
```
