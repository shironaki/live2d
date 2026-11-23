# Layer extraction delivery note

The first artwork segmentation pass has been generated from the accepted full-body concept. It is supplied as a separate archive rather than committed as a binary to this branch.

- PSD: 14 semantic cutout layers plus the original reference composite layer.
- ORA: editable layer-stack companion.
- PNG: individual transparent cutouts.
- Source composite: preserved separately in the delivery archive.
- Original source resolution: 606 × 1525 pixels.

The PSD composite was reopened and compared against the supplied original; the reconstructed preview matched the source exactly. This confirms pixel preservation, not riggability.

## Critical limitation

The source image was flattened. The cutout masks partition existing visible pixels but do not reconstruct hidden anatomy or clothing. Several boundaries are approximate and some layers mix visual components. Do not deform these cutouts independently or treat them as the final Cubism PSD.

The detailed repaint and overlap plan is in ARTWORK_REPAINT_PLAN.md.
