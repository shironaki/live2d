# Ai — Character specification

## Source of truth

The user-provided reference image is the visual authority for Ai's face, hairstyle, palette, clothing, and mood. Do not redesign her into a different character.

## Silhouette and appearance

- Anime-style young woman, framed as a full-body character.
- Very long, straight black hair with soft layered strands and subtle crimson rim-light.
- Red / crimson eyes; dark lashes and delicate facial features.
- Burgundy off-shoulder top.
- Black leather jacket worn loosely over the shoulders and arms.
- Black choker with a small circular metal ring.
- Calm, warm, slightly playful smile.
- Optional crimson butterflies and small particles are presentation effects, not body parts.

## Full-body extension

The supplied reference is a horizontal upper-body portrait. The lower body, legs, shoes, rear hair, hidden arm areas, and unseen clothing construction are not specified by the reference. These areas follow the accepted working full-body concept direction and must be painted as conservative extensions consistent with the existing outfit. The final PSD still requires visual review before Cubism import.

Recommended default extension: fitted dark skirt or shorts with opaque dark tights and simple dark boots; keep the silhouette understated so the face and hair remain the focus. This is a proposal, not established reference detail.

## Layering requirements

Prepare editable layered artwork with clean overlaps and hidden coverage behind moving parts. Keep each independently deformable part on its own layer or logically grouped layers.

Required groups:
- Body: torso, neck, shoulders, upper arms, forearms, hands, lower body, legs, footwear.
- Face: base, ears, nose shading, blush, mouth interior, upper/lower mouth shapes.
- Eyes: left/right whites, irises, pupils, highlights, upper lids, lower lids, lashes, brows.
- Hair: back hair, side locks, front fringe split into multiple strands, side hair tips.
- Clothing: top, jacket back, jacket left/right panels, sleeves, lapels, seams, buttons/snaps, choker and ring.
- Effects: optional butterflies, glow, particles; keep separate from the deformable character.

## Quality gates

1. No merged eye, mouth, or hair parts where independent movement is required.
2. Clean alpha edges and no white matte.
3. Hidden artwork extends behind overlaps to prevent gaps during turns.
4. Left/right parts are named consistently from the character's perspective.
5. PSD opens in the intended Live2D Cubism workflow and all required layers are preserved.
