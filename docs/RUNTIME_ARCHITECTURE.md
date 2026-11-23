# Runtime architecture

## Principle
Keep character rendering separate from dialogue, voice, and platform transport. One canonical Cubism model should feed compatible renderers; platform-specific shells should not fork the artwork.

## Logical components
- **Model package:** Cubism export, textures, physics, expressions, motions, metadata.
- **Renderer adapter:** loads the model through an officially supported runtime.
- **Tracking adapter:** maps camera tracking or pointer/touch input to model parameters.
- **Dialogue service:** conversation state and responses; independent of rendering.
- **Voice adapter:** optional TTS/STT; sends normalized mouth-open values to renderer.
- **Platform shell:** window, mobile view, or Telegram media bridge.
- **Asset cache:** model and generated reaction media with version identifiers.

## Data flow
1. User input enters the platform shell.
2. Dialogue service returns text and optional emotion intent.
3. Emotion mapper selects a named expression or parameter preset.
4. Voice adapter optionally generates speech and lip-sync envelope.
5. Renderer applies expression, tracking, and physics.
6. Platform shell presents live rendering or exports a short clip/sticker.
7. Telegram bridge sends media; interactive rendering remains in a separate companion UI.

## Safety and reliability
- Never put API keys or bot tokens in the model repository.
- Store secrets in platform-native secure storage or environment variables.
- Treat downloaded model packages as versioned assets and validate manifests before loading.
- Provide a neutral fallback if tracking, microphone, network, or voice services are unavailable.
- Respect runtime SDK licensing and distribution terms.
