# Adapting a legally usable base Live2D model into Ai

## Decision
A free model can be a technical starting point only when its creator's license explicitly permits modification and the intended use (personal, streaming, commercial, redistribution) is covered. "Free download" does not mean "free to modify", "free for commercial use", or "free to redistribute".

## Preferred source package
Ask for / verify, in descending preference:
1. Editable Cubism Editor project (.cmo3) and the original layered PSD/CLIP source.
2. Layered PSD plus a compatible exported model, with creator permission to re-rig and replace artwork.
3. Exported runtime package only (.model3.json, .moc3, textures, physics, motions): useful for running and inspecting the model, but not a safe full-repaint source.

Do not reverse-engineer, rip, or bypass protections on compiled model data. If editable sources are unavailable, build Ai's art as a new PSD and rig it using a permitted template or start a new Cubism project. Do not assume a compiled model can be cleanly re-skinned.

## What can be reused
If the creator permits derivatives and the editable project is supplied, preserve useful technical structure where compatible: parameter IDs, deformers, physics groups, draw order, meshes, and motion timing. Replace artwork through Cubism PSD re-import and manually repair meshes/deformers after major silhouette changes. Existing rigs are not guaranteed to fit a different head shape, hair mass, body proportions, or outfit.

If only a runtime texture atlas is available, texture replacement is suitable only for small, geometrically compatible edits. A complete character identity change usually requires new separated source art and re-rigging.

## Ai art target
- Long straight black hair with crimson highlights and separate front/back hair clumps.
- Red eyes, pale neutral skin, delicate face, black choker.
- Burgundy top and black leather jacket with metal details.
- Working full-body extension: dark pleated skirt, dark tights, black platform boots.
- Expressions: neutral, smile, shy, curious, laugh, surprised, sad, angry.
- Motion: idle breathing, blink, head turns, hair/cloth physics, greeting, laugh, farewell.

## License intake checklist
Record the exact creator, source URL, license text/version, attribution format, commercial-use permission, derivative/modification permission, redistribution permission, and any prohibited use. Save a copy of the license page/README alongside the source package. If any point is unclear, ask the creator before editing or publishing.

## Intake checklist for a candidate
- [ ] Direct download page and creator identified.
- [ ] 2D Live2D model confirmed (not a VRoid/3D model).
- [ ] License permits modification and intended use.
- [ ] Editable .cmo3 and layered PSD availability checked.
- [ ] Parameter list and motion/expression list inspected.
- [ ] Texture size, canvas proportions, and model orientation recorded.
- [ ] Backup of untouched source archived outside the public repository if license requires.
- [ ] Adaptation plan and attribution recorded before changes.

## Official Cubism workflow
Cubism Editor supports importing PSDs as ArtMeshes and re-importing PSDs to add or replace source images. Follow the official manual and preserve source-layer naming to improve matching:
- PSD import: https://docs.live2d.com/en/cubism-editor-manual/psd-import/
- PSD re-import: https://docs.live2d.com/en/cubism-editor-manual/psd-re-import/
- PSD preparation requirements: https://docs.live2d.com/en/cubism-editor-manual/precautions-for-psd-data/
- Texture atlas editing: https://docs.live2d.com/en/cubism-editor-manual/texture-atlas-edit/

## Current project status
This repository has not yet received a third-party base model or its license. No model has been altered. The current Ai art references and renderer-neutral runtime remain separate from any future donor model. The next concrete input is a candidate package (or its exact download page plus license and file list); only then can compatibility and the permitted reuse scope be assessed.
