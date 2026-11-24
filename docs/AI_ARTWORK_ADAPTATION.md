# Ai artwork adaptation specification

## Source and license boundary
Candidate base: Xethael Eotres, BOOTH item 3256975 — https://booth.pm/en/items/3256975
The listing offers a free 1.71 MB PSD and explicitly permits editing, tracing, and use; it says not to claim sole authorship and not to resell. The listing does not establish permission to redistribute the donor PSD or a derivative PSD/model publicly. Therefore:
- Keep the downloaded original outside this public repository.
- Use a separate working copy.
- Do not upload donor PSD, extracted donor layers, or a derivative model to the public repository until the creator's terms or written permission clearly cover that distribution.
- Private adaptation is the current intended route.

## Required input
The actual PSD must be supplied by the user or downloaded by the user and attached to the conversation. Do not infer its layer structure from the product thumbnail or file name.

## Ai target design
- Face: delicate anime face, pale neutral skin, red irises, soft confident smile.
- Hair: long straight black hair, crimson highlights, bangs, independently movable front side locks, rear hair mass, and secondary strands.
- Neck: black choker with a small circular metal accent.
- Upper body: burgundy top; black leather jacket with separated collar, lapels, sleeves, cuffs, seams, folds, and metal details.
- Full-body extension: dark pleated skirt, dark tights, black platform boots. These are design extensions beyond the cropped portrait and must be reviewed against the chosen full-body reference.
- Expression set: neutral, smile, shy, curious, laugh, surprised, sad, angry.
- Motion set: idle breathing, blink, head turn, hair physics, jacket/cloth secondary motion, greeting, laugh, farewell.

## PSD adaptation phases
1. Inventory the untouched PSD: canvas size, color mode, layer/group tree, visibility, bounds, masks, and embedded resources.
2. Map existing layers to the Ai design; mark reusable structural base layers versus full repaint.
3. Repaint a clean Ai master in separated parts. Never use polygon-only cutouts as final deformation art.
4. Create overlap coverage behind moving parts: rear hair behind face/body, face behind bangs, neck behind head, arms/hands behind sleeves, torso behind jacket, legs behind skirt.
5. Separate facial parts: eye whites, irises, pupils, highlights, upper/lower lids, brows, mouth shapes, tongue/teeth if used.
6. Separate hair into rear mass, crown, bangs, side locks, and secondary strands.
7. Separate clothing into torso/top, jacket body, left/right sleeves, lapels/collars, cuffs, seams, fasteners, skirt panels, tights, and boots.
8. Validate naming, alpha edges, layer bounds, hidden overlaps, and PSD re-import compatibility.
9. Import PSD into Cubism Editor; create ArtMeshes, deformers, parameter bindings, draw order, physics, expressions, and motions.
10. Export and test actual runtime package in VTube Studio.

## Acceptance gates
- No missing pixels at neutral pose.
- Head turn does not expose blank gaps at face/hair/neck boundaries.
- Hair movement does not reveal unpainted canvas.
- Jacket and arms deform without tearing or exposing missing overlap.
- Eye tracking and blinking preserve pupil/highlight alignment.
- Mouth forms remain clean across all tested shapes.
- Every expression and motion is tested on the exported model, not only on a still preview.

## Current truthful status
`Vtuber_Base_-_Alta_Frost.psd` (`1,792,011` bytes, `1048 × 2048 px`, `10` groups / `59` leaf layers) has been fully inspected via structural inventory, pixel-fill profiling, and rendered visual layer previews (`docs/ALTA_FROST_PSD_INSPECTION.md`, `artwork/inspections/alta_frost_psd_report.json`). It is an **uncolored contour lineart mannequin kit** (`UNCOLORED_LINEART_TEMPLATE`) with `0%` opaque skin/sclera/iris/hair/body fills, `4` empty `1×1` placeholder mask layers (`FILL THIS IN`), unsegmented limbs, chest-length hair guides, and zero clothing. Accordingly, it is suitable **only** as a non-exported `00_Guides/PoseGuide` proportion underlay on a fresh `3000 × 5000 px` 92-layer scaffold (`tools/build_ai_psd_scaffold.py`), while all visible Ai lineart, opaque base fills, overlaps, hair, face, and outfit layers must be newly painted. Keep `shironaki/live2d` private (or remove `Vtuber_Base_-_Alta_Frost.psd` before ever switching repository visibility to public). No `.cmo3` or `.moc3` is claimed to exist.
