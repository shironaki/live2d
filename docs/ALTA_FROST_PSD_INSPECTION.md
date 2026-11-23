# Inspection & Adaptation Assessment: `Vtuber_Base_-_Alta_Frost.psd`

Date inspected: 2026-11-23  
Machine-readable report: `artwork/inspections/alta_frost_psd_report.json`  
Donor source: Xethael Eotres — *Vtuber Live2D Base Model* (BOOTH item `3256975`)

## 1. Executive verdict

**Adaptation decision: `PROPORTION_GUIDE_ONLY_UNCOLORED_LINEART_KIT` — build a fresh `3000 × 5000 px` 92-layer Ai PSD using Alta Frost strictly as a non-exported `00_Guides/PoseGuide` proportion reference.**

Visual rendering and pixel-fill analysis prove that `Vtuber_Base_-_Alta_Frost.psd` is **not** a painted or shaded character model: every non-empty layer contains **uncolored 1–2 px dark contour strokes only** (`0.3%–29.2%` bounding-box fill, `0%` opaque skin/sclera/iris/hair/body color fill), four critical mask layers (`FILL THIS IN`) are empty `1×1 px` placeholders, and **zero clothing or accessories exist**. Importing or lightly recoloring this `1048 × 2048 px` file cannot produce a rig-ready Live2D model of Ai.

Using it solely as a non-exported proportion/landmark underlay inside `00_Guides/PoseGuide` on a clean `3000 × 5000 px` scaffold (`tools/build_ai_psd_scaffold.py`) preserves full-body symmetry while giving Ai crisp high-resolution linework, proper hidden overlap paint, and clean IP separation.

---

## 2. Verified technical inventory

| Property | Measured value in `Vtuber_Base_-_Alta_Frost.psd` | Ai target (`artwork/layer_manifest.json`) |
|---|---|---|
| File size | `1,792,011` bytes (~1.71 MB) | N/A |
| Canvas dimensions | `1048 × 2048 px` | `3000 × 5000 px` |
| Color mode / depth | `RGB`, `8-bit`, `4` channels | `RGB`, `8-bit`, transparent background |
| Total records | `69` (`10` groups + `59` leaf layers) | `104` (`12` groups + `92` leaf layers) |
| Default visibility | `21` visible leaf layers, `38` hidden variants/templates | Grouped export hierarchy (`00_Guides` hidden) |
| Clipping / layer masks | `0` clipping masks, `0` layer masks | Clean per-part alpha + eyelid/mouth masks |
| Coordinate convention | Character perspective (`left` at `x > 524`, `right` at `x < 524`) | Character perspective (matches) |
| Duplicate layer names | `["eyebrow left short"]` (two layers share the left name at `x=536..582` and `x=462..508`) | `0` duplicates allowed |
| Empty `1×1` placeholders | `4` layers (`eye skin left/right - FILL THIS IN`, `mouth skin top/bottom - FILL THIS IN TO COVER INSIDE MOUTH`) | `0` empty required layers in production art |
| Edge-clipped layers | `7` layers (`leg left/right`, `leg left/right feminine`, `leg thicc left/right` touch `y=2048`; `ahoge` touches `y=0`) | Safe margin required on all sides |

---

## 3. Visual & pixel inspection findings

Both `psd-tools` full-canvas compositing and per-layer `topil()` rendering were inspected visually:

1. **Uncolored wireframe construction (`UNCOLORED_LINEART_TEMPLATE`):**
   - `Heads/head` (`296 × 1728` bbox): `0.3%` fill (`rgb(23, 2, 0)` outline only; transparent interior).
   - `Bodies/body` (`1.9%` fill) and `Bodies/body - feminine` (`1.5%` fill): bare torso outline only.
   - `Arms/arm left/right` (`2.7%` fill, relaxed A-pose) and `Arms/arm left/right 2` (`5.0%` fill, raised pose in gray `rgb(92, 77, 76)`): single unsegmented contour from shoulder to fingers.
   - `Legs/leg left/right feminine` (`2.1%–2.8%` fill): single unsegmented contour from hip to toes, touching the bottom canvas edge (`y = 2048`) with zero clearance for footwear.
2. **See-through overlap lines:**
   - Because interiors are transparent rather than filled with opaque skin/hair/cloth paint, the rounded top of `neck` (`y = 294..400`) is visible inside the mouth/chin area, inner `ear` lines cross the head/eye contours, `Heads/hair line -NOT NEEDED-` crosses the forehead, and chest contours show through hair templates.
3. **Eyes and mouth are incomplete rigging templates:**
   - `iris left` / `iris right` (`38 × 48 px` bbox, `12.6%` fill) are hollow oval outlines without sclera (`Eye*_Sclera`), pupil (`Eye*_Pupil`), or highlights (`Eye*_Highlight_*`).
   - `eye skin left/right - FILL THIS IN` and `mouth skin top/bottom - FILL THIS IN TO COVER INSIDE MOUTH` contain `0` opaque pixels — the template expects the artist to paint skin-colored cover masks and an inner oral cavity from scratch.
4. **Hair templates do not match Ai's silhouette or rig granularity:**
   - `Hair templates` contains 12 hidden wireframe guides (`Bangs 1`, `Bangs 2`, `bangs 3`, `side hair left/right 1..3`, `back hair 1..2`, `ahoge`).
   - Even the longest template (`back hair 1`, `y = 48..673`) ends at mid-chest, whereas Ai has very long straight black hair with crimson highlights. Each bang template is a single merged layer rather than separated `Bangs_Center/Left/Right` clumps.
5. **Merged PSD preview backdrop:**
   - The saved PSD composite channel has a black background, making raw composite viewers appear dark brown-on-black until layers are rendered over a light neutral backdrop.

---

## 4. Retain / Repaint / Split / Recreate matrix for Ai

| Target group (`artwork/layer_manifest.json`) | Donor counterpart in `Alta_Frost.psd` | Decision | Concrete production action |
|---|---|---|---|
| `00_Guides` (`Centerline`, `PoseGuide`, `OverlapAnnotations`) | Feminine A-pose + facial landmarks | **Retain as guide only (`export: false`)** | Rasterize scaled (`~2.28×`) feminine A-pose into `00_Guides/PoseGuide` via `tools/build_ai_psd_scaffold.py`; never export `00_Guides` |
| `01_BackHair` (4 layers) | `Hair templates/back hair 1..2` (chest-length outline) | **Recreate** | Draw waist/hip-length straight black rear hair mass, left/right tips, and shadow with full overlap behind head, neck, and shoulders |
| `02_Body` (15 layers) | `neck`, `Bodies/body - feminine`, `Breasts/medium`, unsplit `Arms`, unsplit `Legs` | **Redraw + Split + Fill** | Redraw clean `3000 × 5000` anatomy with opaque pale neutral skin fill; split arms into `Shoulder`, `UpperArm`, `Forearm`, `Hand` and legs into `LowerBody`, `Leg`, `Foot` with rounded joint overlaps and boot clearance |
| `03_Face` (7 layers) | `Heads/head`, `Ears/ear left/right`, `nose` | **Redraw + Fill** | Paint opaque `Face_Base` extending under bangs/jaw, opaque `Face_Ear_L/R`, subtle `Face_NoseShade`, `Face_Blush_L/R`, and `Face_Shadow`; omit `hair line -NOT NEEDED-` |
| `04_Eyes_L` & `05_Eyes_R` (9 layers each) | `iris`, `eyeline`, `eyeline bottom`, empty `eye skin` | **Recreate + Split** | Paint opaque `Sclera`, crimson-gradient `Iris`, dark `Pupil`, `Highlight_Main`, `Highlight_Secondary`, skin-filled `Lid_Upper` & `Lid_Lower` masks, and split `Lashes_Upper` / `Lashes_Lower` |
| `06_Brows` (2 layers) | `Eyebrows/eyebrow left/right` | **Redraw** | Draw clean dark `Brow_L` and `Brow_R` at `3000 × 5000` resolution |
| `07_Mouth` (7 layers) | `mouth top/bottom lip`, empty `mouth skin top/bottom` | **Recreate + Split** | Paint `Mouth_Cavity`, `Mouth_Teeth`, `Mouth_Tongue`, skin-masked `Mouth_UpperLip` & `Mouth_LowerLip`, and `Mouth_Corner_L/R` |
| `08_FrontHair` (12 layers) | Merged `Bangs 1..3`, short `side hair 1..3` | **Recreate + Split** | Illustrate 6 independent `Bangs_*` clumps, 4 long crimson-highlighted `FaceLock_*` layers, and `HairStray_Left/Right` |
| `09_Outfit` (12 layers) | *None* | **Create from scratch** | Illustrate `Top_Burgundy`, `Jacket_Back`, `Jacket_Panel_L/R`, `Jacket_Sleeve_L/R`, `Jacket_Lapel_L/R`, `Jacket_Seams`, `Jacket_Hardware`, `Choker_Band`, `Choker_Ring` with torso/arm hidden overlap |
| `10_LowerBody` (9 layers) | *None* | **Create from scratch** | Illustrate accepted working concept: `Lower_Skirt_Front/Back`, `Lower_Belt`, `Lower_Chain`, `Lower_Stocking_L/R`, `Lower_Straps`, `Lower_Boot_L/R` |
| `11_Effects` (3 optional layers) | *None* (`Wings/Tails` unused) | **Create optional / Omit donor wings** | Discard `Wings/Tails`; keep optional crimson butterflies, particles, and red glow separate from deformable meshes |

---

## 5. License & repository hygiene check

- **Creator terms (BOOTH `3256975`, Xethael Eotres):** Free to use, edit, and trace; credit not required; do not claim the donor base itself as sole original work and do not resell it. Public redistribution of the donor PSD is not granted.
- **Repository visibility:** `shironaki/live2d` is currently **private** (`visibility: private`), so the uploaded `Vtuber_Base_-_Alta_Frost.psd` is not publicly exposed.
- **Mandatory safeguard before any public release:**
  1. Remove `Vtuber_Base_-_Alta_Frost.psd` from tracked files/history before ever changing repository visibility to public.
  2. Keep `00_Guides` (`export: false`) excluded from exported Cubism texture atlases and runtime packages, and draw 100% original lineart/coloring for Ai's visible layers.

---

## 6. Ready command to generate the `3000 × 5000` 92-layer Ai PSD scaffold

```bash
# Pure stdlib scaffold (centerline + safe margins + all 12 groups / 92 named layers):
python3 tools/build_ai_psd_scaffold.py --output artwork/working/ai_fullbody_scaffold.psd

# Optional: include scaled Alta Frost feminine A-pose inside non-exporting 00_Guides/PoseGuide
# (requires optional psd-tools + Pillow in local Python environment):
python3 tools/build_ai_psd_scaffold.py \
  --donor-guide Vtuber_Base_-_Alta_Frost.psd \
  --output artwork/working/ai_fullbody_scaffold.psd
```
