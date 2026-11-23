# Ai — Android Companion (`platforms/android/`)

Native Kotlin Android companion module implementing `docs/ANDROID_WINDOWS_HOST.md`:

- **Lifecycle-safe rendering & resource release**: `onPause()` immediately stops and releases `AudioRecord` (`AiAudioEnvelopeCapture`), pauses timers, and throttles `GLSurfaceView` / `WebView` rendering so background transitions never leak surfaces or drain battery.
- **On-demand permissions**: `RECORD_AUDIO` and `CAMERA` are optional hardware features (`android:required="false"`) and are requested strictly when the user taps `Mic`.
- **Rotation & display-cutout safe**: `WindowCompat.setDecorFitsSystemWindows(window, false)` with responsive `configChanges` handling preserves the character viewport across orientation changes.
- **Low-memory state recovery**: `AiHostStateStore` + `onSaveInstanceState` restores the active expression, idle state, and scale after process recreation without storing tokens or audio.
- **Offline app-private asset bundle**: reads versioned assets from `context.filesDir/model/` independently of APK updates, and falls back cleanly to `ai_reference.jpg` if rendering fails.
- **Cubism SDK for Android slot**: attach your licensed Live2D Cubism SDK for Android OpenGL ES renderer to `glCubismSurface` after exporting `model/Ai.moc3` + `model/Ai.model3.json` in Cubism Editor. Never commit proprietary `libLive2DCubismCore.so` binaries to git.
