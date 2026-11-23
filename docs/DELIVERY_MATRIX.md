# Release deliverables and platform matrix

| Deliverable | Required files | Status |
|---|---|---|
| Source artwork | layered PSD, transparent preview, layer manifest, turnaround reference | Concept references available; editable production PSD missing |
| Cubism authoring project | `.cmo3`, textures, ArtMeshes, deformers | Not started |
| Runtime model | `.moc3`, `.model3.json`, `.physics3.json`, expressions, textures | Not started |
| VTube Studio | validated model import, hotkeys, tracking setup | Not started |
| Windows companion | packaged desktop runtime and model loader | Not started |
| Android companion | Android build, touch controls, lifecycle handling | Not started |
| Telegram bridge | rendered expression media and bot integration | Not started |
| Release archive | versioned model + documentation + license notes | Not started |

## Important platform boundary
A Live2D model cannot run interactively inside a normal Telegram message. Telegram can carry rendered clips, stickers, and expression images; a live interactive character requires a separately hosted companion interface or native app.

## Release gate
Do not mark the project complete until a real Cubism export loads successfully in a supported runtime and all required platform builds have been tested. Documentation and concept art alone do not satisfy this gate.
