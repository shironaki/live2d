# Live2D Cubism Editor — Authoring & Export Guide for `ai_fullbody.psd`

This blueprint maps `artwork/source/ai_fullbody.psd` (`3000 × 5000 px`, 12 groups / 92 layers) directly onto `model/rig_spec.json`, `model/parameters.json`, and Gate C (`tools/validate_cubism_package.py`).

---

## 1. Import & Canvas Setup in Cubism Editor

1. Open **Live2D Cubism Editor 5.x** -> `File -> Open` -> select `artwork/source/ai_fullbody.psd`.
2. Hide or delete the `00_Guides` folder (`Centerline`, `PoseGuide`, `OverlapAnnotations`) inside the Part palette so guide lines are excluded from texture atlases.
3. Verify `drawOrder` matches `model/rig_spec.json`:
   - `01_BackHair`: `200`
   - `10_LowerBody`: `250`
   - `02_Body`: `300` (keep `Body_Hand_L` / `Body_Hand_R` at `450` above `Jacket_Sleeve_*`)
   - `09_Outfit`: `400`
   - `03_Face`: `500`
   - `04_Eyes_L`: `610`
   - `05_Eyes_R`: `611`
   - `06_Brows`: `620`
   - `07_Mouth`: `630`
   - `08_FrontHair`: `700`
   - `11_Effects`: `750`

---

## 2. ArtMesh Generation & Clipping Masks

1. **Auto-Mesh Presets**:
   - **Standard (`Deformation: Little`)**: `Choker_Ring`, `Jacket_Hardware`, `Lower_Belt`, `Effect_Particles`.
   - **Standard (`Deformation: Normal`)**: `Face_Base`, `Body_*`, `Top_Burgundy`, `Lower_Stocking_*`, `Lower_Boot_*`.
   - **Heavy (`Deformation: Large` + manual center spine)**: `Eye*_Lid_Upper`, `Eye*_Lashes_Upper`, `Mouth_UpperLip`, `Mouth_LowerLip`, `Bangs_*`, `FaceLock_*`, `BackHair_*`, `Jacket_Panel_*`, `Lower_Skirt_*`.
2. **Clipping IDs (Critical for Gaze & Speech)**:
   - Clip `EyeL_Iris` and `EyeL_Pupil` to `EyeL_Sclera` (`Clipping ID: EyeL_Sclera`). Keep `EyeL_Highlight_Main` and `EyeL_Highlight_Secondary` **unclipped** or softly clipped above `EyeL_Pupil` so blink does not squash highlights.
   - Clip `EyeR_Iris` and `EyeR_Pupil` to `EyeR_Sclera` (`Clipping ID: EyeR_Sclera`).
   - Clip `Mouth_Teeth` and `Mouth_Tongue` to `Mouth_Cavity` (`Clipping ID: Mouth_Cavity`), while `Mouth_UpperLip` and `Mouth_LowerLip` sit above `Mouth_Cavity` as skin+lip masks.

---

## 3. Deformer Hierarchy (`model/rig_spec.json`)

Create Warp (`[W]`) and Rotation (`[R]`) deformers in this exact parent-to-child tree:

```text
Character_Root [W]
 └─ Body_Root [R] (Pivot: x=1500, y=1850)
     ├─ BackHair_Root [W]
     │   ├─ BackHair_L_Tips [W]
     │   └─ BackHair_R_Tips [W]
     ├─ LowerBody_Root [W]
     │   ├─ Skirt_Fan [W]
     │   ├─ Leg_L [R]
     │   └─ Leg_R [R]
     ├─ Body_Breath [W]
     │   └─ Body_Rotate [W]
     ├─ Jacket_Root [W]
     │   ├─ Jacket_L_Panel [W]
     │   ├─ Jacket_R_Panel [W]
     │   ├─ Sleeve_L [R]
     │   └─ Sleeve_R [R]
     └─ Head_Root [W] (Pivot: x=1500, y=848)
         ├─ Face_Warp [W]
         │   └─ Face_Rotate [R]
         │       ├─ EyeL_Root [W] -> EyeL_Blink [W], EyeL_Gaze [W]
         │       ├─ EyeR_Root [W] -> EyeR_Blink [W], EyeR_Gaze [W]
         │       ├─ BrowL_Root [W], BrowR_Root [W]
         │       ├─ Mouth_Root [W] -> Mouth_Open [W], Mouth_Form [W]
         │       └─ FrontHair_Root [W] -> Bang_Clumps [W], FaceLocks_L [W], FaceLocks_R [W]
```

---

## 4. Canonical Parameter Keyforms (`model/parameters.json`)

Rename/create parameters so IDs match **character-for-character**:

| Parameter ID | Min / Default / Max | Target Deformers / ArtMeshes | Keyform Calibration |
|---|---|---|---|
| `ParamAngleX` | `-30 / 0 / 30` | `Face_Warp`, `FrontHair_Root`, `BackHair_Root` | ±38 px horizontal perspective warp |
| `ParamAngleY` | `-30 / 0 / 30` | `Face_Warp`, `FrontHair_Root`, `BackHair_Root` | ±30 px vertical tilt + chin/forehead foreshortening |
| `ParamAngleZ` | `-30 / 0 / 30` | `Face_Rotate`, `BackHair_Root` | ±14° roll around neck pivot `(1500, 848)` |
| `ParamBodyAngleX` | `-10 / 0 / 10` | `Body_Rotate`, `Jacket_Root`, `LowerBody_Root` | ±22 px upper torso parallax |
| `ParamBodyAngleY` | `-10 / 0 / 10` | `Body_Rotate`, `Jacket_Root` | ±14 px chest/shoulder pitch |
| `ParamBodyAngleZ` | `-10 / 0 / 10` | `Body_Root` | ±5° hip/waist roll |
| `ParamEyeLOpen` | `0 / 1 / 1` | `EyeL_Lid_Upper/Lower`, `EyeL_Lashes_*` | At `0.0`: lower `Lid_Upper` +36 px to meet `Lid_Lower` cleanly |
| `ParamEyeROpen` | `0 / 1 / 1` | `EyeR_Lid_Upper/Lower`, `EyeR_Lashes_*` | Symmetric mirror of `ParamEyeLOpen` |
| `ParamEyeBallX` | `-1 / 0 / 1` | `EyeL_Gaze`, `EyeR_Gaze` | ±11 px horizontal shift inside sclera |
| `ParamEyeBallY` | `-1 / 0 / 1` | `EyeL_Gaze`, `EyeR_Gaze` | ±6.5 px vertical shift inside sclera |
| `ParamBrowLY` | `-1 / 0 / 1` | `BrowL_Root` | ±14 px vertical arch + slight inner tilt |
| `ParamBrowRY` | `-1 / 0 / 1` | `BrowR_Root` | ±14 px vertical arch + slight inner tilt |
| `ParamMouthForm` | `-1 / 0 / 1` | `Mouth_Form`, `Mouth_Corner_*` | `-1`: downturn frown; `+1`: wide happy curve |
| `ParamMouthOpenY` | `0 / 0 / 1` | `Mouth_Open`, `Mouth_UpperLip/LowerLip` | `0`: closed seal; `1`: part lips 32 px to reveal teeth/tongue |
| `ParamBreath` | `0 / 0 / 1` | `Body_Breath` | Subtle +6 px chest/shoulder inhale lift |
| `ParamHairFront` | `-1 / 0 / 1` | `Bang_Clumps` | ±10 px tip shear |
| `ParamHairSideL` | `-1 / 0 / 1` | `FaceLocks_L`, `BackHair_L_Tips` | ±18 px pendulum sway |
| `ParamHairSideR` | `-1 / 0 / 1` | `FaceLocks_R`, `BackHair_R_Tips` | ±18 px pendulum sway |
| `ParamJacket` | `-1 / 0 / 1` | `Jacket_L_Panel`, `Jacket_R_Panel`, `Skirt_Fan` | ±12 px hem & chain follow-through |
| `ParamEyeLSmile` | `0 / 0 / 1` | `EyeL_Blink` | Happy crescent eye arch |
| `ParamEyeRSmile` | `0 / 0 / 1` | `EyeR_Blink` | Happy crescent eye arch |
| `ParamCheek` | `0 / 0 / 1` | `Face_Blush_L`, `Face_Blush_R` | Blush opacity intensity |
| `ParamArmLAngle` | `-45 / 0 / 45` | `Body_UpperArm_L` | Left shoulder rotation (°) |
| `ParamArmRAngle` | `-45 / 0 / 45` | `Body_UpperArm_R` | Right shoulder rotation (°) |
| `ParamForearmLAngle` | `-65 / 0 / 65` | `Body_Forearm_L` | Left elbow flexion (°) |
| `ParamForearmRAngle` | `-65 / 0 / 65` | `Body_Forearm_R` | Right elbow flexion (°) |
| `ParamHipSway` | `-15 / 0 / 15` | `LowerBody_Root` | Contrapposto hip sway |
| `ParamLegShift` | `-15 / 0 / 15` | `Leg_L`, `Leg_R` | Stance weight transfer |
| `ParamBustX` | `-1 / 0 / 1` | `Torso` | Soft-body lateral bust sway |
| `ParamBustY` | `-1 / 0 / 1` | `Torso` | Soft-body vertical bust bounce |
| `ParamSkirtSway` | `-1 / 0 / 1` | `Skirt_Fan` | Skirt & bottom garment sway |

---

## 5. Physics Setup (`Ai.physics3.json`)

In `Modeling -> Open Physics / Scene Blending Settings`, configure the four groups from `model/rig_spec.json`:
1. **`HairFront_Physics`**: Input `ParamAngleX` (100%) -> 2-pendulum chain (`delay=0.18`, `mobility=0.78`) -> Output `ParamHairFront`.
2. **`HairLeft_Physics`**: Input `ParamAngleZ` + `ParamAngleX` -> 3-pendulum chain (`delay=0.22`, `mobility=0.82`) -> Output `ParamHairSideL`.
3. **`HairRight_Physics`**: Input `ParamAngleZ` + `ParamAngleX` -> 3-pendulum chain (`delay=0.22`, `mobility=0.82`) -> Output `ParamHairSideR`.
4. **`Jacket_Physics`**: Input `ParamBodyAngleX` + `ParamBodyAngleZ` -> 2-pendulum chain (`delay=0.12`, `mobility=0.86`) -> Output `ParamJacket`.

---

## 6. Export & Automated Gate C Validation

1. Save editable source as `artwork/source/Ai.cmo3`.
2. Build Texture Atlas (`2048×2048` or `4096×4096` PNG, 8 px padding, zero overlapping islands).
3. `File -> Export For Runtime -> Export as moc3 file`:
   - Target version: match your chosen Cubism SDK 5.x host.
   - Check `Export Physics Settings (physics3.json)` and `Export Model Settings (model3.json)`.
   - Save to `model/Ai.moc3`, `model/Ai.model3.json`, `model/Ai.physics3.json`, and `model/textures/`.
4. Run the repository's Gate C validators:
```bash
python3 tools/preflight.py
python3 tools/validate_cubism_package.py model/Ai.model3.json
```
Both commands will exit `0` once the compiled Cubism package is in place.
