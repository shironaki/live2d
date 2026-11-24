# Free Live2D base model candidates — research notes

Research date: 2026-11-23

## Candidate A — Xethael Eotres: Vtuber Live2D Base Model
Source: https://booth.pm/en/items/3256975
Free download: Vtuber_Base_-_Alta_Frost.psd (1.71 MB).
Creator terms: free to use and edit; alternate parts and hair templates included; credit not required, but do not claim sole authorship and do not resell.
Assessment: strongest first candidate for private Ai art adaptation because the source is editable PSD and editing is explicitly permitted. It is not advertised as a completed rigged model or .cmo3, so plan to redraw Ai's design and rig it. Public redistribution of source/derivative project is not explicitly granted; keep the donor PSD private and ask the creator before distributing derivative files.

## Candidate B — Ruth's Attic: FF-01 separated model PSD
Source: https://booth.pm/en/items/3487616
Free download: FF01-FINAL.psd (28.4 MB), ready to rig.
Creator terms: streaming/video use, private rigging use, and alterations for personal use allowed; resale, public download access, and commercial redistribution without permission prohibited.
Assessment: useful as a ready-to-rig illustration, but not suitable for public GitHub assets without explicit permission.

## Candidate C — Ruth's Attic: FF-01 rigged model
Source: https://booth.pm/en/items/3489618
Free download: FF01.rar (12.2 MB), ready to use.
Creator terms: personal alterations allowed; credit to rigger required/appreciated; resale and public download access prohibited.
Assessment: useful for studying a working rig, not recommended as the foundation for a distributed Ai derivative.

## Candidate D — furpaw3d full-body free Live2D model
Source: https://booth.pm/en/items/9024303
Listing describes a full-body Live2D pack including runtime model, textures, physics, expressions, PSDs, setup guide, and license; personal and monetized streaming are stated as allowed.
Assessment: potentially useful, but exact editing and derivative redistribution permissions must be checked in the included license. PSD inclusion alone does not grant redesign/publication rights.

## Recommendation & verified inspection result
Candidate A (`Vtuber_Base_-_Alta_Frost.psd`, `1048 × 2048 px`, `10` groups / `59` leaf layers) has now been visually and technically inspected (`docs/ALTA_FROST_PSD_INSPECTION.md`). It is an **uncolored wireframe/contour lineart mannequin kit** (`0.3%–29.2%` stroke fill, zero opaque color fills, four empty `1×1` `FILL THIS IN` mask layers, unsegmented arms/legs, chest-length hair templates, zero clothing). Use Candidate A strictly as a non-exported `00_Guides/PoseGuide` proportion underlay inside a fresh `3000 × 5000 px` 92-layer Ai PSD scaffold (`tools/build_ai_psd_scaffold.py`), painting 100% original Ai linework, fills, overlaps, hair, and outfit. While `Vtuber_Base_-_Alta_Frost.psd` is present on a branch of private repository `shironaki/live2d`, keep repository visibility private and remove the donor PSD before any public release.
