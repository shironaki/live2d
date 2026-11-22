# Ai — layered artwork production brief

## Purpose
Create the canonical source artwork that can be separated and rigged in Live2D Cubism. The generated concept board is a visual direction reference only; it is **not** the source PSD and must not be sliced into fake body parts.

## Character identity lock
Match the user-supplied portrait first:
- long straight black hair, dense bangs, subtle wine-red rim highlights;
- crimson eyes, soft pale complexion, small relaxed smile;
- burgundy off-shoulder top;
- black leather jacket worn loosely off the shoulders;
- black choker with a small round ring;
- restrained red butterflies / particles as optional separate effects.

The expression and silhouette must remain recognizably the same character. Do not replace her face, eye shape, bangs, or palette with a generic alternative.

## Full-body extension — accepted working direction
The source portrait does not show the lower body. The concept board proposes a dark pleated skirt, dark semi-opaque stockings, restrained straps, and black platform boots. This extension is accepted as the working design direction. It is not visible in the original cropped portrait, so preserve the approved full-body concept silhouette and keep lower-body details visually subordinate to the face and hair.

## Canvas and pose
- Portrait canvas, recommended 3000 × 5000 px or larger, transparent background.
- Neutral front-facing relaxed A-pose; elbows slightly away from torso, hands visible and separated from jacket silhouette.
- Full figure including hair tips, hands, and soles; no crop at joints.
- Provide extra hidden paint behind every overlap (hair/face, sleeve/arm, jacket/top, skirt/legs).

## Layer groups
1. `00_Guides` — non-export guides and centerline.
2. `01_BackHair` — rear hair mass and separate left/right tips.
3. `02_Body` — torso, neck, shoulders, arms, forearms, hands, lower body, legs, feet.
4. `03_Face` — face base, ears, nose shading, blush, face shadow.
5. `04_Eyes_L` / `05_Eyes_R` — sclera, iris, pupil, highlights, upper/lower lids, lashes.
6. `06_Brows` — left/right brows.
7. `07_Mouth` — mouth cavity, upper/lower lip, teeth, tongue; independent mouth shapes.
8. `08_FrontHair` — bangs split into center and side clumps; long face-framing locks split by side.
9. `09_Outfit` — burgundy top, jacket back, left/right jacket panels, sleeves, lapels, seams, hardware, choker/ring.
10. `10_LowerBody` — skirt panels, belt, chain, stockings, straps, boots.
11. `11_Effects` — butterflies, particles, glow; never merged into deformable character parts.

## Minimum hidden coverage
- Face base extends under bangs and side locks.
- Eye whites and iris artwork extend under lids.
- Hair strands continue behind the face and shoulder silhouettes.
- Upper arms and torso continue under sleeves and jacket panels.
- Top and torso continue under jacket lapels.
- Legs continue under skirt hem and stockings.
- Hands have clean wrist overlap under sleeves.

## Delivery checks
- PSD remains editable; no flattened-only source.
- All parts have clean alpha, no matte fringe, no holes.
- Left/right naming is consistent from Ai's perspective.
- No rasterized text, frames, poster UI, or decorative background inside the model group.
- Separate clean expression artwork or parameter-ready mouth/eye components.
- Include a flattened transparent preview and a layer manifest.
