# Ai artwork stage: rough extraction and repaint plan

## Current working reference

The accepted full-body concept is the visual target. The first rough cutout pass was generated from the flattened full-body concept reference at its original 606 × 1525 RGBA resolution. It is an aid for organizing repaint work, not a finished Live2D source.

The local delivery package contains a PSD, an OpenRaster document, individual transparent PNG cutouts, a separate original composite, and a JSON layer manifest. These binary files have not been committed to this repository; the downloadable archive is delivered separately.

## Rough semantic groups

1. Face and neck
2. Front hair left
3. Front hair right
4. Jacket left
5. Jacket right
6. Top and torso
7. Belt and skirt
8. Left hand
9. Right hand
10. Left leg
11. Right leg
12. Left boot
13. Right boot
14. Rear hair and unassigned visible pixels

These groups are polygon-based partitions of visible pixels. Their boundaries are approximate, and some groups contain mixed visual details. They must not be used as final deformation meshes.

## Repaint requirements before Cubism

### Face and neck
- Repaint a clean face base underneath bangs and side locks.
- Separate left/right sclera, iris, pupil, highlights, upper/lower lids, and lashes.
- Build mouth cavity, upper/lower lip, teeth, and tongue on separate layers.
- Paint neck and jaw overlap beneath the front hair and choker.

### Hair
- Split rear hair into left/right masses and a central rear mass.
- Split front fringe into several independently deformable clumps.
- Separate long side locks into upper, middle, and tip segments where the motion design requires it.
- Paint full hidden hair coverage behind the face, shoulders, jacket, and torso.
- Keep red rim highlights attached to their corresponding hair clumps.

### Clothing and body
- Repaint the neck, shoulders, chest, waist, and arms as continuous bases underneath clothing.
- Split top front, side folds, and straps only where independent motion is needed.
- Split jacket collars, lapels, left/right sleeves, cuffs, and hanging panels; paint sleeve interiors and shoulder coverage behind the visible jacket edges.
- Split belt, buckle, skirt waistband, skirt panels, chains, and heart charm into separate logical parts.
- Paint pelvis and upper-leg overlap behind skirt and garter straps.
- Split hands/fingers only after clean wrist and sleeve overlap is established.
- Keep left/right legs, stockings, garter straps, and boots independently editable.

## Acceptance gates
- A clean master PSD at production resolution (minimum 3000 px tall) with named groups.
- All moving parts have painted hidden overlap coverage; no transparent holes appear when parts are shifted.
- No flattened composite is required to hide gaps in the layer stack.
- Each eye and mouth component is independently editable.
- Hair clumps, jacket panels, hands, skirt panels, legs, and boots are independently selectable.
- Neutral composite matches the approved concept at 100% and thumbnail scale.
- Layer toggles and small test transforms show no seams before Cubism import.

## Status

Rough cutout PSD/ORA exists as a local downloadable work product. Production repaint, hidden overlaps, detailed facial separation, Cubism ArtMeshes, deformers, physics, and compiled model exports remain outstanding.
