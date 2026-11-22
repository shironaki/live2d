# Artwork acceptance checklist

Use this checklist before importing the source PSD into Live2D Cubism.

## Identity match
- [ ] Face silhouette, eye shape, iris color, bangs, hair length, choker, and outfit match the user's supplied portrait.
- [ ] Full-body additions follow the accepted full-body concept direction; the lower-body design is an extension, not a feature visible in the cropped portrait.
- [ ] No poster typography, borders, UI cards, or decorative background are merged into the character artwork.

## Technical PSD checks
- [ ] PSD is RGB, 8-bit, transparent background, and at least 3000 px tall.
- [ ] Every independently moving element has a separate layer or logically grouped layers.
- [ ] No flattened-only source; all paint remains editable.
- [ ] Layers are named consistently and grouped according to ART_PRODUCTION_BRIEF.md.
- [ ] Hidden overlap coverage exists behind every moving part.
- [ ] Eyes include independent sclera, iris, pupil, highlights, upper/lower lids, and lashes.
- [ ] Mouth includes cavity, upper/lower lip, teeth, and tongue as required for planned mouth shapes.
- [ ] Hair is separated into rear mass, side locks, and multiple front fringe clumps.
- [ ] Jacket panels, sleeves, top, choker, and ring are independently movable.
- [ ] Hands and wrists have sufficient overlap under sleeves.
- [ ] No stray pixels, white matte, accidental holes, or clipped hair/feet.

## Visual checks
- [ ] Neutral front pose is balanced and symmetrical enough for the base mesh.
- [ ] Hair tips, fingers, shoes, and skirt hem are fully inside the canvas.
- [ ] The silhouette reads clearly at 25% scale.
- [ ] Face remains recognizable at thumbnail size.
- [ ] Exported transparent PNG preview matches the PSD composite.

## Import gate
Do not begin rigging if any critical checkbox above fails. Fix the PSD first.
