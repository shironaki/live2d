# Windows and Android host integration

This document defines the implementation boundary for the two native companion targets. It is not a claim that either app has been built.

## Shared runtime contract
The host must:
1. Load the canonical Cubism model package and verify all referenced textures/physics/motions.
2. Create the renderer using a compatible Live2D Cubism SDK version and its matching license.
3. Feed normalized tracking, speech-envelope, and physics samples into `createCharacterRuntime`.
4. Pass the resulting full parameter frame into a host adapter that writes Cubism parameters and updates/draws the model.
5. Keep model loading, rendering, input capture, audio capture, and character dialogue as separate services.
6. Fall back to the approved static portrait if model load or rendering fails.

The JavaScript runtime in this repository is renderer-neutral. A native host may port the frame composition logic or embed a supported JavaScript runtime, but must not assume the Node package itself is a mobile/desktop renderer.

## Windows target

### Recommended structure
- Native shell: .NET / WinUI or a supported desktop framework.
- Rendering: official Cubism SDK for the selected Windows toolchain.
- Window: transparent, borderless, always-on-top; click-through as an optional user setting.
- Input: webcam tracking and microphone envelope behind explicit permissions.
- Controls: idle toggle, expression hotkeys, motion selection, reset, model reload.
- Performance: cap frame rate when occluded/minimized; pause audio and tracking when disabled.

### Acceptance
- Transparent edges have no halo on light/dark desktops.
- Window position and scale persist.
- Click-through can be toggled without trapping input.
- Model survives sleep/resume and display DPI changes.
- No token, camera frame, or microphone audio is written to logs.

## Android target

### Recommended structure
- Native Kotlin application with the official Cubism SDK for the selected Android toolchain.
- OpenGL ES rendering surface with lifecycle-aware pause/resume.
- Camera and microphone permissions requested only when the feature is enabled.
- Touch controls for expressions, idle, and model repositioning.
- Rendering throttled while backgrounded; release camera/audio resources on pause.
- Model assets stored in app-private storage and versioned independently of app code.

### Acceptance
- Repeated background/foreground transitions do not leak surfaces or camera sessions.
- Rotation, cutouts, and different aspect ratios preserve the model viewport.
- Low-memory recovery restores the last selected expression and idle state.
- Thermal/battery tests are performed on physical devices.
- Offline model rendering works after the first asset install.

## SDK and licensing gate
Select and record the exact Cubism SDK version, license type, redistribution terms, and platform support before implementation. Do not bundle SDK binaries or claim compatibility until the license and runtime are verified.

## Current state
The parameter runtime, renderer adapter contract, VTube Studio output bridge, and Telegram media payload helper exist. The Windows and Android native applications, SDK bindings, and production model exports remain unimplemented.
