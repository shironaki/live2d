# Cross-platform integration plan

## Core asset

The canonical deliverable is a Live2D Cubism model package with model3, moc3, physics3, expression files, and texture atlas. Each host integration must consume this canonical asset rather than maintaining a separate hand-drawn character.

## VTube Studio

- Import and validate the Cubism model.
- Map face tracking to head, eye, and mouth parameters.
- Configure hotkeys for expressions.
- Verify physics and tracking limits.

## Windows desktop companion

- Use a Live2D-compatible runtime and a transparent, borderless always-on-top window.
- Provide click-through mode, position persistence, idle animation, and optional microphone-driven lip sync.
- Keep runtime and model licensing compatible with the chosen distribution.

## Android companion

- Use a supported Live2D runtime / Cubism SDK integration.
- Provide touch interaction, idle state, expression controls, and battery-aware rendering.
- Test on physical devices; desktop compatibility does not imply Android compatibility.

## Telegram

Telegram does not render an interactive Cubism model directly inside ordinary chat messages. Use one of these approaches:
- Send rendered short video / animation assets for reactions.
- Send static expression portraits or stickers where appropriate.
- Host an external companion UI for live interaction and link to it from the bot.
- Keep bot commands and character dialogue independent of the rendering runtime.

## Voice and dialogue

Voice synthesis, speech recognition, and dialogue are separate services. Lip-sync input should be normalized to the model's mouth-open parameter. Do not couple the model asset to a single voice provider.
