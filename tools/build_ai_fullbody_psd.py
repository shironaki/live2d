#!/usr/bin/env python3
"""Build Ai's 3000x5000 8-bit RGB 12-group / 92-layer Live2D PSD (v3.1 Studio Master).

v3.1 Studio Precision Refinements:
- 100% seamless silhouette-warped `02_Body` from `body_base.png` + 4K bare neck,
  collarbones, and shoulders from `face_bald_blank.png` (zero rectangular patches
  in "Body Base Only", zero leg bleed beside stockings, zero shoulder boxes).
- Hair strand luminance-keyed alpha decontamination eliminates all trapped white
  pocket speckles between thin dark/crimson hair wisps on dark studio backgrounds.
- Outer blunt hair wings excluded from `hair_front_isolated.png` so `08_FrontHair`
  contains only crisp bangs and long tapered face-framing locks.
- Sultry hooded gothic anime eye geometry matching `head_closeup.png` (relaxed
  winged upper lash resting across the upper iris dome rather than wide-eyed).
"""
from __future__ import annotations

import argparse
import json
import math
import struct
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageOps
from scipy import ndimage

from build_ai_psd_scaffold import (
    _encode_channel_rle,
    _lsct_block,
    _luni_block,
    _make_centerline_layer_planes,
    _packbits_encode_row,
    _pascal_padded,
)

CANVAS_W = 3000
CANVAS_H = 5000
SAFE_MARGIN = 20

FB_SCALE = 4.24
FB_CX = 496.0
FB_TOP_SRC_Y = 13.0
DST_CX = 1500
DST_CROWN_Y = 240

HC_SCALE = 0.888
HC_CX = 423.5
HC_TOP_SRC_Y = 56.0

GROUP_DRAW_ORDER = [
    "00_Guides",
    "01_BackHair",
    "02_Body",
    "10_LowerBody",
    "09_Outfit",
    "03_Face",
    "04_Eyes_L",
    "05_Eyes_R",
    "06_Brows",
    "07_Mouth",
    "08_FrontHair",
    "11_Effects",
]

LAYER_DRAW_ORDER_OVERRIDES: dict[str, list[str]] = {
    "01_BackHair": [
        "BackHair_LeftTips",
        "BackHair_RightTips",
        "BackHair_Main",
        "BackHair_Shadow",
    ],
    "02_Body": [
        "Body_LowerBody",
        "Body_Foot_L",
        "Body_Foot_R",
        "Body_Leg_L",
        "Body_Leg_R",
        "Body_Neck",
        "Body_UpperArm_L",
        "Body_UpperArm_R",
        "Body_Forearm_L",
        "Body_Forearm_R",
        "Body_Torso",
        "Body_Shoulder_L",
        "Body_Shoulder_R",
        "Body_Hand_L",
        "Body_Hand_R",
    ],
    "10_LowerBody": [
        "Lower_Skirt_Back",
        "Lower_Stocking_L",
        "Lower_Stocking_R",
        "Lower_Straps",
        "Lower_Boot_L",
        "Lower_Boot_R",
        "Lower_Skirt_Front",
        "Lower_Belt",
        "Lower_Chain",
    ],
    "09_Outfit": [
        "Jacket_Back",
        "Top_Burgundy",
        "Choker_Band",
        "Choker_Ring",
        "Jacket_Sleeve_L",
        "Jacket_Sleeve_R",
        "Jacket_Panel_L",
        "Jacket_Panel_R",
        "Jacket_Lapel_L",
        "Jacket_Lapel_R",
        "Jacket_Seams",
        "Jacket_Hardware",
    ],
    "03_Face": [
        "Face_Ear_L",
        "Face_Ear_R",
        "Face_Base",
        "Face_Blush_L",
        "Face_Blush_R",
        "Face_NoseShade",
        "Face_Shadow",
    ],
    "04_Eyes_L": [
        "EyeL_Sclera",
        "EyeL_Iris",
        "EyeL_Pupil",
        "EyeL_Highlight_Secondary",
        "EyeL_Highlight_Main",
        "EyeL_Lid_Lower",
        "EyeL_Lid_Upper",
        "EyeL_Lashes_Lower",
        "EyeL_Lashes_Upper",
    ],
    "05_Eyes_R": [
        "EyeR_Sclera",
        "EyeR_Iris",
        "EyeR_Pupil",
        "EyeR_Highlight_Secondary",
        "EyeR_Highlight_Main",
        "EyeR_Lid_Lower",
        "EyeR_Lid_Upper",
        "EyeR_Lashes_Lower",
        "EyeR_Lashes_Upper",
    ],
    "07_Mouth": [
        "Mouth_Cavity",
        "Mouth_Tongue",
        "Mouth_Teeth",
        "Mouth_LowerLip",
        "Mouth_UpperLip",
        "Mouth_Corner_L",
        "Mouth_Corner_R",
    ],
    "08_FrontHair": [
        "HairStray_Left",
        "HairStray_Right",
        "FaceLock_Left_Lower",
        "FaceLock_Right_Lower",
        "FaceLock_Left_Upper",
        "FaceLock_Right_Upper",
        "Bangs_Left_02",
        "Bangs_Right_02",
        "Bangs_Left_01",
        "Bangs_Right_01",
        "Bangs_Center_02",
        "Bangs_Center_01",
    ],
    "11_Effects": [
        "Effect_RedGlow",
        "Effect_Particles",
        "Effect_Butterflies",
    ],
}

HIDPI_HEAD_GROUPS = {
    "03_Face",
    "04_Eyes_L",
    "05_Eyes_R",
    "06_Brows",
    "07_Mouth",
    "08_FrontHair",
}
HIDPI_EXTRA_LAYERS = {
    "Choker_Band",
    "Choker_Ring",
    "Body_Neck",
    "Body_Shoulder_L",
    "Body_Shoulder_R",
    "Body_Torso",
    "Top_Burgundy",
    "Jacket_Lapel_L",
    "Jacket_Lapel_R",
}


@dataclass
class CroppedLayer:
    left: int
    top: int
    image: Image.Image

    @property
    def right(self) -> int:
        return self.left + self.image.width

    @property
    def bottom(self) -> int:
        return self.top + self.image.height

    @property
    def bbox(self) -> tuple[int, int, int, int]:
        return (self.left, self.top, self.right, self.bottom)


def fbx(x: float) -> int:
    return int(round(DST_CX + (x - FB_CX) * FB_SCALE))


def fby(y: float) -> int:
    return int(round(DST_CROWN_Y + (y - FB_TOP_SRC_Y) * FB_SCALE))


def hcx(x: float) -> int:
    return int(round(DST_CX + (x - HC_CX) * HC_SCALE))


def hcy(y: float) -> int:
    return int(round(DST_CROWN_Y + (y - HC_TOP_SRC_Y) * HC_SCALE))


def _resize_rgba_premultiplied(im: Image.Image, tw: int, th: int) -> Image.Image:
    """Resize RGBA in premultiplied float space so zero black/white edge fringe ever occurs on light or dark backgrounds."""
    if tw == im.width and th == im.height:
        return im
    arr = np.asarray(im, dtype=np.float32)
    a = arr[:, :, 3:4] / 255.0
    prem = np.concatenate([arr[:, :, :3] * a, arr[:, :, 3:4]], axis=2)
    chans = [
        np.asarray(Image.fromarray(prem[:, :, c], mode="F").resize((tw, th), Image.Resampling.LANCZOS), dtype=np.float32)
        for c in range(4)
    ]
    st = np.stack(chans, axis=2)
    a_out = np.clip(st[:, :, 3:4], 0.0, 255.0)
    denom = np.maximum(a_out / 255.0, 1e-4)
    rgb = np.where(a_out > 0.35, st[:, :, :3] / denom, 0.0)
    return Image.fromarray(np.round(np.concatenate([np.clip(rgb, 0.0, 255.0), a_out], axis=2)).astype(np.uint8), "RGBA")
def _blur_rgba_premultiplied(im: Image.Image, radius: float) -> Image.Image:
    if radius <= 0.05:
        return im
    arr = np.asarray(im, dtype=np.float32)
    alpha = arr[:, :, 3:4] / 255.0
    prem = np.concatenate([arr[:, :, :3] * alpha, arr[:, :, 3:4]], axis=2)
    blurred = np.stack(
        [ndimage.gaussian_filter(prem[:, :, c], sigma=radius) for c in range(4)],
        axis=2,
    )
    a_out = np.clip(blurred[:, :, 3:4], 0.0, 255.0)
    denom = np.maximum(a_out / 255.0, 1e-4)
    rgb_out = np.where(a_out > 0.5, blurred[:, :, :3] / denom, 0.0)
    out = np.concatenate([np.clip(rgb_out, 0.0, 255.0), a_out], axis=2)
    return Image.fromarray(np.round(out).astype(np.uint8), "RGBA")


def _tighten(im: Image.Image, left: int, top: int, min_alpha: int = 2) -> CroppedLayer:
    arr = np.asarray(im)
    ys, xs = np.where(arr[:, :, 3] >= min_alpha)
    if len(xs) == 0:
        fallback = Image.new("RGBA", (4, 4), (128, 64, 80, 3))
        cx = min(max(SAFE_MARGIN, left), CANVAS_W - SAFE_MARGIN - 4)
        cy = min(max(SAFE_MARGIN, top), CANVAS_H - SAFE_MARGIN - 4)
        return CroppedLayer(cx, cy, fallback)

    gx0 = left + int(xs.min())
    gy0 = top + int(ys.min())
    gx1 = left + int(xs.max()) + 1
    gy1 = top + int(ys.max()) + 1

    cx0 = max(SAFE_MARGIN, gx0)
    cy0 = max(SAFE_MARGIN, gy0)
    cx1 = min(CANVAS_W - SAFE_MARGIN, gx1)
    cy1 = min(CANVAS_H - SAFE_MARGIN, gy1)
    if cx1 <= cx0 or cy1 <= cy0:
        fallback = Image.new("RGBA", (4, 4), (128, 64, 80, 3))
        return CroppedLayer(DST_CX, DST_CROWN_Y + 200, fallback)

    sub = arr[(cy0 - top) : (cy1 - top), (cx0 - left) : (cx1 - left)].copy()
    return CroppedLayer(cx0, cy0, Image.fromarray(sub, "RGBA"))


def _merge_cropped(base: CroppedLayer, over: CroppedLayer) -> CroppedLayer:
    x0 = min(base.left, over.left)
    y0 = min(base.top, over.top)
    x1 = max(base.right, over.right)
    y1 = max(base.bottom, over.bottom)
    canvas = Image.new("RGBA", (x1 - x0, y1 - y0), (0, 0, 0, 0))
    canvas.alpha_composite(base.image, (base.left - x0, base.top - y0))
    canvas.alpha_composite(over.image, (over.left - x0, over.top - y0))
    return _tighten(canvas, x0, y0)


def _inpaint_rgba_mask(arr: np.ndarray, mask: np.ndarray, sigma: float = 9.0) -> np.ndarray:
    out = arr.copy()
    valid = (~mask) & (arr[:, :, 3] > 20)
    if not np.any(mask) or not np.any(valid):
        return out
    w = valid.astype(np.float32)
    w_blur = ndimage.gaussian_filter(w, sigma=sigma) + 1e-5
    for c in range(3):
        chan = arr[:, :, c].astype(np.float32) * w
        filled = ndimage.gaussian_filter(chan, sigma=sigma) / w_blur
        out[:, :, c] = np.where(mask, np.round(np.clip(filled, 0, 255)), arr[:, :, c]).astype(np.uint8)
    return out


def extract_white_plate_rgba(
    path: Path,
    *,
    white_min: int = 247,
    chroma_max: int = 6,
    min_bg_area: int = 12,
    min_fg_area: int = 35,
    protect_boxes_src: list[tuple[int, int, int, int]] | None = None,
) -> np.ndarray:
    """Extract clean RGBA from a #FFFFFF studio plate, removing even tiny trapped hair-loop white pockets."""
    rgb = np.asarray(Image.open(path).convert("RGB")).copy()
    rgb[:3, :] = 255
    rgb[-3:, :] = 255
    rgb[:, :3] = 255
    rgb[:, -3:] = 255

    rf = rgb.astype(np.float32)
    cmin = rf.min(axis=2)
    cmax = rf.max(axis=2)
    is_white = (cmin >= white_min) & ((cmax - cmin) <= chroma_max)
    if protect_boxes_src:
        for x0, y0, x1, y1 in protect_boxes_src:
            is_white[y0:y1, x0:x1] = False

    lbl, _ = ndimage.label(is_white)
    sizes = np.bincount(lbl.ravel())
    sizes[0] = 0
    bg = sizes[lbl] >= min_bg_area

    dist_to_bg = ndimage.distance_transform_edt(~bg)
    max_ink = (255.0 - rf).max(axis=2) / 255.0
    alpha = np.where(bg, 0.0, 1.0).astype(np.float32)
    # Only unmix the immediate 1.5-px anti-aliased border (never carve into interior light porcelain skin!)
    edge = (~bg) & (dist_to_bg <= 1.6) & (cmin > 175)
    alpha[edge] = np.clip((max_ink[edge] - 0.025) * 1.18, 0.0, 1.0)

    a_safe = np.maximum(alpha, 0.08)[:, :, None]
    fg_rgb = np.where(
        edge[:, :, None],
        (rf - (1.0 - alpha[:, :, None]) * 255.0) / a_safe,
        rf,
    )

    out = np.zeros((*rgb.shape[:2], 4), dtype=np.uint8)
    out[:, :, :3] = np.round(np.clip(fg_rgb, 0.0, 255.0)).astype(np.uint8)
    out[:, :, 3] = np.round(alpha * 255.0).astype(np.uint8)

    lbl_fg, _ = ndimage.label(out[:, :, 3] > 8)
    sz_fg = np.bincount(lbl_fg.ravel())
    sz_fg[0] = 0
    out[sz_fg[lbl_fg] < min_fg_area, 3] = 0
    return out


def decontaminate_dark_hair_layer(cl: CroppedLayer) -> CroppedLayer:
    """Eliminate any residual white/gray halo or trapped bright pixels on dark/crimson hair strands."""
    arr = np.asarray(cl.image).copy()
    rf = arr[:, :, :3].astype(np.float32)
    cmin = rf.min(axis=2)
    cmax = rf.max(axis=2)
    chroma = cmax - cmin
    # Any low-saturation bright pixel (cmin > 155 and chroma < 32) on a black/crimson hair layer is white-background bleed!
    whiteness = np.clip((cmin - 145.0) / 75.0, 0.0, 1.0) * np.clip((36.0 - chroma) / 26.0, 0.0, 1.0)
    keep_a = 1.0 - whiteness
    # Also pull bled gray/pink edge RGB back toward dark plum-black hair tone
    arr[:, :, 0] = np.round(rf[:, :, 0] * (1.0 - 0.72 * whiteness) + 34.0 * (0.72 * whiteness)).astype(np.uint8)
    arr[:, :, 1] = np.round(rf[:, :, 1] * (1.0 - 0.85 * whiteness) + 10.0 * (0.85 * whiteness)).astype(np.uint8)
    arr[:, :, 2] = np.round(rf[:, :, 2] * (1.0 - 0.80 * whiteness) + 20.0 * (0.80 * whiteness)).astype(np.uint8)
    arr[:, :, 3] = np.round(arr[:, :, 3].astype(np.float32) * keep_a).astype(np.uint8)
    return _tighten(Image.fromarray(arr, "RGBA"), cl.left, cl.top)


def place_plate_on_master(
    rgba: np.ndarray,
    *,
    src_cx: float,
    src_top_y: float,
    scale: float,
    dst_cx: int = DST_CX,
    dst_top_y: int = DST_CROWN_Y,
) -> tuple[np.ndarray, int, int]:
    sh, sw = rgba.shape[:2]
    nw = max(1, int(round(sw * scale)))
    nh = max(1, int(round(sh * scale)))
    pil = _resize_rgba_premultiplied(Image.fromarray(rgba, "RGBA"), nw, nh)
    ox = int(round(dst_cx - src_cx * scale))
    oy = int(round(dst_top_y - src_top_y * scale))
    return np.asarray(pil).copy(), ox, oy


def cut_poly_from_placed(
    placed_arr: np.ndarray,
    ox: int,
    oy: int,
    poly_master: list[tuple[float, float]],
    *,
    feather: float = 2.2,
    exclude_polys_master: list[list[tuple[float, float]]] | None = None,
) -> CroppedLayer:
    ph, pw = placed_arr.shape[:2]
    xs = [p[0] for p in poly_master]
    ys = [p[1] for p in poly_master]
    pad = int(math.ceil(feather * 3 + 8))
    mx0 = max(SAFE_MARGIN, int(math.floor(min(xs))) - pad)
    my0 = max(SAFE_MARGIN, int(math.floor(min(ys))) - pad)
    mx1 = min(CANVAS_W - SAFE_MARGIN, int(math.ceil(max(xs))) + pad)
    my1 = min(CANVAS_H - SAFE_MARGIN, int(math.ceil(max(ys))) + pad)

    ix0 = max(mx0, ox)
    iy0 = max(my0, oy)
    ix1 = min(mx1, ox + pw)
    iy1 = min(my1, oy + ph)
    if ix1 <= ix0 or iy1 <= iy0:
        return _tighten(Image.new("RGBA", (4, 4), (0, 0, 0, 0)), DST_CX, DST_CROWN_Y + 200)

    lw, lh = ix1 - ix0, iy1 - iy0
    mask = Image.new("L", (lw, lh), 0)
    mdraw = ImageDraw.Draw(mask)
    mdraw.polygon([(px - ix0, py - iy0) for px, py in poly_master], fill=255)
    if exclude_polys_master:
        for ex in exclude_polys_master:
            mdraw.polygon([(px - ix0, py - iy0) for px, py in ex], fill=0)
    if feather > 0.1:
        mask = mask.filter(ImageFilter.GaussianBlur(radius=feather))

    sub = placed_arr[(iy0 - oy) : (iy1 - oy), (ix0 - ox) : (ix1 - ox)].copy()
    m_arr = np.asarray(mask, dtype=np.float32) / 255.0
    sub[:, :, 3] = np.round(sub[:, :, 3].astype(np.float32) * m_arr).astype(np.uint8)
    return _tighten(Image.fromarray(sub, "RGBA"), ix0, iy0)


def _warp_body_base_to_master(bb_rgba: np.ndarray, target_skin_rgb: np.ndarray) -> tuple[np.ndarray, int, int]:
    """Smoothly align body_base.png's vertical & horizontal profile to fullbody_front's exact proportions."""
    # Trim head above neck (y < 150) and white platform block below toes (y > 1205) on body_base
    bb = bb_rgba.copy()
    bb[:145, :, 3] = 0
    bb[1208:, :, 3] = 0
    # Also remove white platform outline around feet (y=1145..1208 where cmin > 235)
    foot_zone = bb[1135:1210, :, :]
    f_white = (foot_zone[:, :, :3].min(axis=2) > 232) & ((foot_zone[:, :, :3].max(axis=2) - foot_zone[:, :, :3].min(axis=2)) < 14)
    foot_zone[f_white, 3] = 0

    # Harmonize skin warmth slightly toward face_bald_blank / fullbody_front porcelain-rose tone
    rf = bb[:, :, :3].astype(np.float32)
    is_skin = (rf[:, :, 0] > 205) & (rf[:, :, 1] > 165) & ((rf[:, :, 0] - rf[:, :, 2]) < 38) & (bb[:, :, 3] > 40)
    if np.any(is_skin):
        cur_mean = rf[is_skin].mean(axis=0)
        shift = np.clip(target_skin_rgb - cur_mean, -12.0, 12.0) * 0.55
        rf = np.clip(rf + shift[None, None, :], 0.0, 255.0)
        bb[:, :, :3] = np.round(rf).astype(np.uint8)

    # First vertical + base scale: align body_base shoulders/neck/hips/ankles seamlessly to 4K bust & stockings
    sh, sw = bb.shape[:2]
    nw = int(round(sw * 3.18))
    nh = int(round(sh * 3.34))
    scaled = np.asarray(Image.fromarray(bb, "RGBA").resize((nw, nh), Image.Resampling.LANCZOS))
    ox = int(round(DST_CX - 424.0 * 3.18))
    oy = int(round(905 - 160.0 * 3.34))

    # Row-wise leg centerline alignment so Body_Leg_L/R sit 100% centered inside Lower_Stocking_L/R!
    warped = np.zeros_like(scaled)
    cx_local = float(DST_CX - ox)
    xs_out = np.arange(nw, dtype=np.float32)
    for row in range(nh):
        ym = oy + row
        if ym < 960:
            warped[row] = scaled[row]
            continue
        if ym < 2260:
            # Smoothly flare shoulder & upper-arm silhouette outward (+56px at ym=1115, tapering back by ym=1850)
            # so Body_Shoulder_L/R & Body_UpperArm_L/R flow 100% continuously with zero step!
            if ym < 1120:
                u = (ym - 960.0) / 160.0
                arm_flare = 56.0 * (u * u * (3.0 - 2.0 * u))
            elif ym < 1880:
                u = (1880.0 - ym) / 760.0
                arm_flare = 56.0 * (u * u * (3.0 - 2.0 * u))
            else:
                arm_flare = 0.0
            if arm_flare <= 0.2:
                warped[row] = scaled[row]
                continue
            # Stretch outer deltoid/arm zone (|x - cx| > 165) smoothly outward while keeping torso waist untouched!
            dx = xs_out - cx_local
            adx = np.abs(dx)
            w_arm = np.clip((adx - 155.0) / 140.0, 0.0, 1.0)
            src_x = xs_out - np.sign(dx) * arm_flare * w_arm
            x0 = np.clip(np.floor(src_x).astype(np.int32), 0, nw - 1)
            x1 = np.clip(x0 + 1, 0, nw - 1)
            f = (src_x - x0)[:, None]
            valid = (src_x >= 0) & (src_x < nw - 1)
            interp = scaled[row, x0].astype(np.float32) * (1.0 - f) + scaled[row, x1].astype(np.float32) * f
            interp[~valid, 3] = 0
            warped[row] = np.round(interp).astype(np.uint8)
            continue

        # Smoothly shift each leg's centerline outward by +26px (from +-92 in body_base to +-118 in fullbody_front)
        # while narrowing leg width to 0.78 so zero pixels ever peek into the inner gap or outer stocking edge!
        t = min(1.0, max(0.0, (ym - 2260.0) / 520.0))
        s_ease = t * t * (3.0 - 2.0 * t)
        outward_shift = 28.0 * s_ease
        leg_width_scale = 1.0 - 0.22 * s_ease

        right_side = xs_out < cx_local
        target_leg_c = np.where(right_side, cx_local - (96.0 + outward_shift), cx_local + (96.0 + outward_shift))
        bb_leg_c = np.where(right_side, cx_local - 96.0, cx_local + 96.0)
        src_x = bb_leg_c + (xs_out - target_leg_c) / leg_width_scale

        # Prevent cross-sampling across the midline!
        cross = (right_side & (src_x >= cx_local - 4.0)) | ((~right_side) & (src_x <= cx_local + 4.0))
        x0 = np.clip(np.floor(src_x).astype(np.int32), 0, nw - 1)
        x1 = np.clip(x0 + 1, 0, nw - 1)
        f = (src_x - x0)[:, None]
        valid = (src_x >= 0) & (src_x < nw - 1) & (~cross)
        interp = scaled[row, x0].astype(np.float32) * (1.0 - f) + scaled[row, x1].astype(np.float32) * f
        interp[~valid, 3] = 0
        if ym > 2460:
            interp[np.abs(xs_out - cx_local) < 48.0, 3] = 0
        warped[row] = np.round(interp).astype(np.uint8)

    return warped, ox, oy


def _extract_head_hairline_and_bust(
    hh_path: Path,
    fbl_path: Path,
) -> tuple[np.ndarray, np.ndarray, int, int, CroppedLayer, CroppedLayer]:
    """Extract (1) pure porcelain 4K head+ears (NO dark swim-cap on Face_Base!) + separate
    glossy plum-black hairline scalp cap split into L/R hair layers, and (2) clavicle shading."""
    hh_rgba = extract_white_plate_rgba(hh_path, min_bg_area=30)
    hh_rgba[777:, :, 3] = 0

    hrf = hh_rgba[:, :, :3].astype(np.float32)
    yy_h, xx_h = np.mgrid[0 : hh_rgba.shape[0], 0 : hh_rgba.shape[1]]
    scalp_cap = (hh_rgba[:, :, 3] > 40) & (yy_h < 575) & (hrf[:, :, 0] < 155) & ((hrf[:, :, 0] - hrf[:, :, 1]) < 36)
    # Exclude eyebrows & eyes (x=238..610, y>=442) from scalp_cap!
    in_face_features = (yy_h >= 442) & (xx_h >= 238) & (xx_h <= 610)
    scalp_cap = scalp_cap & (~in_face_features)

    # 1. Build separate glossy plum-black scalp cap + baby-hair wisps for 08_FrontHair (hidden in Body-Only mode!)
    cap_rgba = np.zeros_like(hh_rgba)
    if np.any(scalp_cap):
        crown_shine = np.exp(-(((yy_h - 128.0) / 26.0) ** 2)) * np.exp(-(((xx_h - 424.0) / 165.0) ** 2))
        gloss_rgb = (
            np.array([26.0, 13.0, 20.0])[None, None, :]
            + np.array([46.0, 22.0, 34.0])[None, None, :] * crown_shine[:, :, None]
        )
        cap_a = ndimage.gaussian_filter(ndimage.binary_dilation(scalp_cap, iterations=1).astype(np.float32), sigma=1.2)
        cap_rgba[:, :, :3] = np.round(gloss_rgb).astype(np.uint8)
        cap_rgba[:, :, 3] = np.round(np.clip(cap_a, 0.0, 1.0) * (hh_rgba[:, :, 3].astype(np.float32) / 255.0) * 255.0).astype(np.uint8)

        # Replace dark scalp cap + hairline border on Face_Base with 100% seamless forehead-matched porcelain cranium!
        porcelain_fill = np.array([251.0, 230.0, 225.0])[None, None, :]
        in_head = hh_rgba[:, :, 3] > 110
        inner_head = ndimage.binary_erosion(in_head, iterations=3)
        smooth_forehead_zone = (ndimage.binary_dilation(scalp_cap, iterations=12) | (yy_h < 355)) & (~in_face_features)
        cranium_rim = ndimage.binary_dilation(scalp_cap, iterations=4) & in_head & (~inner_head)
        cranium_interior = smooth_forehead_zone & inner_head
        soft_int = ndimage.gaussian_filter(cranium_interior.astype(np.float32), sigma=7.5)[:, :, None]
        soft_int = np.where(inner_head[:, :, None], np.clip(soft_int * 1.18, 0.0, 1.0), 0.0)
        hh_rgba[:, :, :3] = np.round(hrf * (1.0 - soft_int) + porcelain_fill * soft_int).astype(np.uint8)
        hh_rgba[cranium_rim, 0] = 88
        hh_rgba[cranium_rim, 1] = 28
        hh_rgba[cranium_rim, 2] = 38

    placed_head, h_ox, h_oy = place_plate_on_master(
        hh_rgba,
        src_cx=424.0,
        src_top_y=59.0,
        scale=HC_SCALE,
    )
    placed_cap, c_ox, c_oy = place_plate_on_master(
        cap_rgba,
        src_cx=424.0,
        src_top_y=59.0,
        scale=HC_SCALE,
    )
    # Add soft baby-hair wisps onto placed_cap
    cap_im = Image.fromarray(placed_cap, "RGBA")
    wisp_layer = Image.new("RGBA", cap_im.size, (26, 13, 20, 0))
    dw = ImageDraw.Draw(wisp_layer)
    for x_hc, y_root, dx_tip, dy_tip in [
        (268, 222, -12, 68),
        (288, 206, -8, 48),
        (315, 194, -5, 32),
        (352, 184, -3, 24),
        (424, 178, 2, 22),
        (495, 184, 3, 24),
        (532, 194, 5, 32),
        (559, 206, 8, 48),
        (579, 222, 12, 68),
    ]:
        rx = hcx(x_hc) - c_ox
        ry = hcy(y_root) - c_oy
        dw.polygon([(rx - 9, ry - 6), (rx + 9, ry - 6), (rx + dx_tip, ry + dy_tip)], fill=(28, 14, 22, 225))
    cap_im.alpha_composite(_blur_rgba_premultiplied(wisp_layer, 1.4))
    cap_arr = np.asarray(cap_im)
    scalp_r = cut_poly_from_placed(cap_arr, c_ox, c_oy, [(1050, 220), (1502, 220), (1502, 720), (1050, 720)], feather=1.5)
    scalp_l = cut_poly_from_placed(cap_arr, c_ox, c_oy, [(1498, 220), (1950, 220), (1950, 720), (1498, 720)], feather=1.5)

    rgb = np.asarray(Image.open(fbl_path).convert("RGB")).astype(np.float32)
    sh, sw = rgb.shape[:2]
    yy, xx = np.mgrid[0:sh, 0:sw]
    is_skin = (
        (rgb[:, :, 0] > 186)
        & (rgb[:, :, 1] > 122)
        & ((rgb[:, :, 0] - rgb[:, :, 1]) > 13.5)
        & ((rgb[:, :, 0] - rgb[:, :, 2]) > 5.0)
        & (rgb.min(axis=2) < 239)
    )
    neck_poly = Image.new("L", (sw, sh), 0)
    ImageDraw.Draw(neck_poly).polygon(
        [
            (356, 710),
            (491, 710),
            (496, 860),
            (595, 925),
            (595, 1110),
            (252, 1110),
            (252, 925),
            (351, 860),
        ],
        fill=255,
    )
    in_nb = np.asarray(neck_poly) > 127
    lbl_b, _ = ndimage.label(is_skin & in_nb)
    bust_core = lbl_b == lbl_b[920, 423]
    bottom_fade = np.clip((1105.0 - yy) / 95.0, 0.0, 1.0)
    side_fade = np.clip((175.0 - np.abs(xx - 423.5)) / 65.0, 0.0, 1.0)
    bust_alpha = ndimage.gaussian_filter(bust_core.astype(np.float32), sigma=2.0) * bottom_fade * side_fade
    bust_rgba = np.zeros((sh, sw, 4), dtype=np.uint8)
    bust_rgba[:, :, :3] = np.round(rgb).astype(np.uint8)
    bust_rgba[:, :, 3] = np.round(np.clip(bust_alpha, 0.0, 1.0) * 255.0).astype(np.uint8)
    placed_bust, _, _ = place_plate_on_master(bust_rgba, src_cx=HC_CX, src_top_y=HC_TOP_SRC_Y, scale=HC_SCALE)
    return placed_head, placed_bust, h_ox, h_oy, scalp_l, scalp_r


def _place_pose_matched_body(
    bpm_path: Path,
    target_skin_rgb: np.ndarray,
) -> tuple[np.ndarray, int, int]:
    """Place 1:1 pose-matched mannequin body (`body_pose_matched.png`) onto master canvas
    with continuous unbroken wrists/hands, clean bandeau+boyshorts, and skin tone matched to Face_Base."""
    bpm_rgba = extract_white_plate_rgba(bpm_path, min_bg_area=4)
    # Remove head above chin (y_src < 161); extend clean neck column up to y_src=136 (y_master=761) behind Face_Base!
    neck_top_rgb = bpm_rgba[164:170, 480:515, :3].astype(np.float32).mean(axis=(0, 1))
    bpm_rgba[:162, :, 3] = 0
    for y_ext in range(136, 164):
        t_sh = np.clip((164.0 - y_ext) / 28.0, 0.0, 1.0)
        col = np.clip(neck_top_rgb * (1.0 - 0.10 * t_sh), 0.0, 255.0)
        bpm_rgba[y_ext, 480:515, :3] = np.round(col).astype(np.uint8)
        bpm_rgba[y_ext, 480:515, 3] = 255

    # Harmonize skin pixels (excluding charcoal bandeau/boyshorts & dark lineart) to Face_Base porcelain-rose skin
    rf = bpm_rgba[:, :, :3].astype(np.float32)
    skin_mask = (
        (bpm_rgba[:, :, 3] > 180)
        & (rf[:, :, 0] > 175)
        & (rf[:, :, 1] > 120)
        & ((rf[:, :, 0] - rf[:, :, 1]) > 10)
    )
    if np.any(skin_mask):
        cur_mean = rf[skin_mask].mean(axis=0)
        gain = np.clip(target_skin_rgb / np.maximum(cur_mean, 1.0), 0.90, 1.12)
        soft_w = ndimage.gaussian_filter(skin_mask.astype(np.float32), sigma=1.6)[:, :, None]
        harmonized = np.clip(rf * gain[None, None, :], 0.0, 255.0)
        bpm_rgba[:, :, :3] = np.round(rf * (1.0 - soft_w) + harmonized * soft_w).astype(np.uint8)

    # Raise boyshorts bottom hem from y_src=518 up to y_src=486 strictly on thighs (x=395..598, never touching wrists!)
    thigh_sample = bpm_rgba[528:535, :, :3].mean(axis=0)
    for r_rel in range(486, 526):
        cols = np.where(bpm_rgba[r_rel, :, 3] > 120)[0]
        cols = cols[(cols >= 395) & (cols <= 598)]
        for side_cols in [cols[cols < 492], cols[cols > 502]]:
            if side_cols.size > 6:
                inner_cols = side_cols[3:-3]
                bpm_rgba[r_rel, inner_cols, :3] = np.round(thigh_sample[inner_cols]).astype(np.uint8)
    # Clear any stray crotch-gap white pixels between x=493..501 below y=486
    bpm_rgba[486:535, 493:501, 3] = 0
    hem_line_cols = np.where((bpm_rgba[485, :, 3] > 180) & (bpm_rgba[485, :, 0] < 130))[0]
    if hem_line_cols.size:
        bpm_rgba[485, hem_line_cols, :3] = (24, 18, 22)

    placed_bpm, b_ox, b_oy = place_plate_on_master(bpm_rgba, src_cx=497.0, src_top_y=FB_TOP_SRC_Y, scale=FB_SCALE)
    # Erode 2px of 4.24x upscaled outer border & feather (sigma=1.8) + darken 3px silhouette rim to anime lineart so zero white staircase shows!
    core_mask = ndimage.binary_erosion(placed_bpm[:, :, 3] > 155, iterations=2)
    rim_mask = ndimage.binary_dilation(core_mask, iterations=2) & (~ndimage.binary_erosion(core_mask, iterations=1))
    smooth_a = ndimage.gaussian_filter(core_mask.astype(np.float32), sigma=1.7)
    placed_bpm = placed_bpm.copy()
    # Gently tint outer 2px silhouette edge toward warm anime skin-lineart brown so zero bright white staircase ever appears on dark backgrounds!
    placed_bpm[rim_mask, :3] = np.round(placed_bpm[rim_mask, :3].astype(np.float32) * 0.58 + np.array([42.0, 22.0, 28.0]) * 0.42).astype(np.uint8)
    placed_bpm[:, :, 3] = np.round(np.clip(smooth_a, 0.0, 1.0) * 255.0).astype(np.uint8)
    return placed_bpm, b_ox, b_oy


def _build_body_group(
    bpm_placed: np.ndarray,
    bpm_ox: int,
    bpm_oy: int,
    placed_bust_4k: np.ndarray,
    h_ox: int,
    h_oy: int,
) -> dict[str, CroppedLayer]:
    """Slice all 15 `02_Body` layers from ONE continuous pose-matched body plate (`body_pose_matched.png`).
    Eliminates floating hands, shoulder/chest/midriff splice boxes, and skin-tone mismatches."""
    def bmx(x_src: float) -> int:
        return int(round(DST_CX + (x_src - 497.0) * FB_SCALE))

    def bmy(y_src: float) -> int:
        return int(round(DST_CROWN_Y + (y_src - FB_TOP_SRC_Y) * FB_SCALE))

    # Subtle 4K neck/collarbone definition harmonized to bpm skin so zero rectangular edge is ever visible
    neck_base = cut_poly_from_placed(
        bpm_placed,
        bpm_ox,
        bpm_oy,
        [(bmx(472), bmy(135)), (bmx(522), bmy(135)), (bmx(568), bmy(210)), (bmx(426), bmy(210))],
        feather=3.0,
    )
    clav_4k = cut_poly_from_placed(
        placed_bust_4k,
        h_ox,
        h_oy,
        [(1380, 775), (1620, 775), (1635, 1085), (1365, 1085)],
        feather=14.0,
    )
    ca = np.asarray(clav_4k.image).copy()
    ca[:, :, 3] = np.round(ca[:, :, 3].astype(np.float32) * 0.55).astype(np.uint8)
    neck = _merge_cropped(neck_base, _tighten(Image.fromarray(ca, "RGBA"), clav_4k.left, clav_4k.top))

    torso = cut_poly_from_placed(
        bpm_placed,
        bpm_ox,
        bpm_oy,
        [
            (bmx(428), bmy(172)),
            (bmx(566), bmy(172)),
            (bmx(564), bmy(315)),
            (bmx(572), bmy(422)),
            (bmx(422), bmy(422)),
            (bmx(430), bmy(315)),
        ],
        feather=2.5,
    )

    shoulder_l = cut_poly_from_placed(
        bpm_placed,
        bpm_ox,
        bpm_oy,
        [(bmx(538), bmy(172)), (bmx(608), bmy(172)), (bmx(608), bmy(262)), (bmx(538), bmy(262))],
        feather=2.5,
    )
    shoulder_r = cut_poly_from_placed(
        bpm_placed,
        bpm_ox,
        bpm_oy,
        [(bmx(386), bmy(172)), (bmx(456), bmy(172)), (bmx(456), bmy(262)), (bmx(386), bmy(262))],
        feather=2.5,
    )

    upper_arm_l = cut_poly_from_placed(
        bpm_placed,
        bpm_ox,
        bpm_oy,
        [(bmx(560), bmy(252)), (bmx(624), bmy(252)), (bmx(642), bmy(378)), (bmx(572), bmy(378))],
        feather=2.5,
    )
    upper_arm_r = cut_poly_from_placed(
        bpm_placed,
        bpm_ox,
        bpm_oy,
        [(bmx(370), bmy(252)), (bmx(434), bmy(252)), (bmx(422), bmy(378)), (bmx(352), bmy(378))],
        feather=2.5,
    )

    # Continuous forearms overlapping wrists (y_src=368..504) directly into hands (y_src=492..565) — zero wrist gap!
    forearm_l = cut_poly_from_placed(
        bpm_placed,
        bpm_ox,
        bpm_oy,
        [(bmx(578), bmy(368)), (bmx(646), bmy(368)), (bmx(682), bmy(504)), (bmx(612), bmy(504))],
        feather=2.2,
    )
    forearm_r = cut_poly_from_placed(
        bpm_placed,
        bpm_ox,
        bpm_oy,
        [(bmx(348), bmy(368)), (bmx(416), bmy(368)), (bmx(382), bmy(504)), (bmx(312), bmy(504))],
        feather=2.2,
    )

    hand_l = cut_poly_from_placed(
        bpm_placed,
        bpm_ox,
        bpm_oy,
        [(bmx(612), bmy(492)), (bmx(688), bmy(492)), (bmx(690), bmy(568)), (bmx(612), bmy(568))],
        feather=1.8,
    )
    hand_r = cut_poly_from_placed(
        bpm_placed,
        bpm_ox,
        bpm_oy,
        [(bmx(306), bmy(492)), (bmx(382), bmy(492)), (bmx(382), bmy(568)), (bmx(304), bmy(568))],
        feather=1.8,
    )

    lower_body = cut_poly_from_placed(
        bpm_placed,
        bpm_ox,
        bpm_oy,
        [(bmx(416), bmy(412)), (bmx(578), bmy(412)), (bmx(586), bmy(512)), (bmx(497), bmy(522)), (bmx(408), bmy(512))],
        feather=2.5,
    )

    leg_l = cut_poly_from_placed(
        bpm_placed,
        bpm_ox,
        bpm_oy,
        [(bmx(497), bmy(502)), (bmx(586), bmy(502)), (bmx(572), bmy(945)), (bmx(497), bmy(945))],
        feather=2.2,
    )
    leg_r = cut_poly_from_placed(
        bpm_placed,
        bpm_ox,
        bpm_oy,
        [(bmx(408), bmy(502)), (bmx(497), bmy(502)), (bmx(497), bmy(945)), (bmx(422), bmy(945))],
        feather=2.2,
    )

    foot_l = cut_poly_from_placed(
        bpm_placed,
        bpm_ox,
        bpm_oy,
        [(bmx(497), bmy(932)), (bmx(572), bmy(932)), (bmx(572), bmy(1062)), (bmx(497), bmy(1062))],
        feather=2.0,
    )
    foot_r = cut_poly_from_placed(
        bpm_placed,
        bpm_ox,
        bpm_oy,
        [(bmx(422), bmy(932)), (bmx(497), bmy(932)), (bmx(497), bmy(1062)), (bmx(422), bmy(1062))],
        feather=2.0,
    )

    return {
        "Body_Neck": neck,
        "Body_Torso": torso,
        "Body_Shoulder_L": shoulder_l,
        "Body_Shoulder_R": shoulder_r,
        "Body_UpperArm_L": upper_arm_l,
        "Body_UpperArm_R": upper_arm_r,
        "Body_Forearm_L": forearm_l,
        "Body_Forearm_R": forearm_r,
        "Body_Hand_L": hand_l,
        "Body_Hand_R": hand_r,
        "Body_LowerBody": lower_body,
        "Body_Leg_L": leg_l,
        "Body_Leg_R": leg_r,
        "Body_Foot_L": foot_l,
        "Body_Foot_R": foot_r,
    }


def _build_face_group(
    placed_head: np.ndarray,
    h_ox: int,
    h_oy: int,
) -> dict[str, CroppedLayer]:
    """Build 03_Face from `head_hairline_no_bangs.png` with natural rounded dark hairline cap & smooth forehead."""
    ear_l = cut_poly_from_placed(
        placed_head,
        h_ox,
        h_oy,
        [(hcx(628), hcy(455)), (hcx(704), hcy(455)), (hcx(704), hcy(640)), (hcx(628), hcy(640))],
        feather=1.5,
    )
    ear_r = cut_poly_from_placed(
        placed_head,
        h_ox,
        h_oy,
        [(hcx(142), hcy(455)), (hcx(219), hcy(455)), (hcx(219), hcy(640)), (hcx(142), hcy(640))],
        feather=1.5,
    )
    face_base_raw = cut_poly_from_placed(
        placed_head,
        h_ox,
        h_oy,
        [
            (hcx(182), hcy(48)),
            (hcx(665), hcy(48)),
            (hcx(650), hcy(645)),
            (hcx(555), hcy(760)),
            (hcx(423.5), hcy(782)),
            (hcx(292), hcy(760)),
            (hcx(197), hcy(645)),
        ],
        feather=1.4,
    )
    # Paint delicate anime double-eyelid crease lines on pure porcelain Face_Base (no dark swim-cap!)
    fb_im = face_base_raw.image.copy()
    dfb = ImageDraw.Draw(fb_im)
    for eye_cx, sgn in [(hcx(538), 1), (hcx(309), -1)]:
        lx = eye_cx - face_base_raw.left
        ly = hcy(514) - face_base_raw.top
        dfb.line(
            [
                (lx - sgn * 38, ly - 34),
                (lx - sgn * 8, ly - 40),
                (lx + sgn * 28, ly - 38),
                (lx + sgn * 56, ly - 29),
            ],
            fill=(128, 68, 84, 145),
            width=2,
        )
    face_base = _tighten(fb_im, face_base_raw.left, face_base_raw.top)

    nose_im = Image.new("RGBA", (44, 68), (0, 0, 0, 0))
    dn = ImageDraw.Draw(nose_im)
    dn.ellipse((16, 12, 27, 29), fill=(255, 252, 252, 165))
    dn.line([(21, 33), (21, 43)], fill=(138, 76, 90, 175), width=2)
    nose_c = _tighten(_blur_rgba_premultiplied(nose_im, 0.8), DST_CX - 22, hcy(578) - 24)

    blushes: dict[str, CroppedLayer] = {}
    for lid, bcx in [("Face_Blush_L", hcx(548)), ("Face_Blush_R", hcx(299))]:
        bl = Image.new("RGBA", (200, 120), (248, 118, 142, 0))
        ImageDraw.Draw(bl).ellipse((32, 30, 168, 90), fill=(248, 118, 142, 46))
        blushes[lid] = _tighten(_blur_rgba_premultiplied(bl, 18.0), bcx - 100, hcy(568) - 48)

    # Ultra-soft bangs cast glow near upper forehead (no sharp polygon line when bangs are hidden!)
    fb_w, fb_h = face_base.image.size
    fshad = Image.new("RGBA", (fb_w, fb_h), (156, 92, 112, 0))
    ImageDraw.Draw(fshad).ellipse(
        (int(fb_w * 0.16), int(fb_h * 0.14), int(fb_w * 0.84), int(fb_h * 0.36)),
        fill=(156, 92, 112, 24),
    )
    fshad = _blur_rgba_premultiplied(fshad, 26.0)
    fs_arr = np.asarray(fshad).copy()
    fb_alpha = np.asarray(face_base.image)[:, :, 3].astype(np.float32) / 255.0
    fs_arr[:, :, 3] = np.round(fs_arr[:, :, 3].astype(np.float32) * fb_alpha).astype(np.uint8)
    fshad_c = _tighten(Image.fromarray(fs_arr, "RGBA"), face_base.left, face_base.top)

    return {
        "Face_Base": face_base,
        "Face_Ear_L": ear_l,
        "Face_Ear_R": ear_r,
        "Face_NoseShade": nose_c,
        "Face_Blush_L": blushes["Face_Blush_L"],
        "Face_Blush_R": blushes["Face_Blush_R"],
        "Face_Shadow": fshad_c,
    }


def _sample_skin_patch(
    placed_head: np.ndarray,
    h_ox: int,
    h_oy: int,
    ox: int,
    oy: int,
    alpha_mask: Image.Image,
    extra_rgba: Image.Image | None = None,
) -> CroppedLayer:
    bw, bh = alpha_mask.size
    a_arr = np.asarray(alpha_mask, dtype=np.float32) / 255.0
    ph, pw = placed_head.shape[:2]
    ys = np.clip(np.arange(oy - h_oy, oy - h_oy + bh), 0, ph - 1)
    xs = np.clip(np.arange(ox - h_ox, ox - h_ox + bw), 0, pw - 1)
    patch = placed_head[np.ix_(ys, xs)].copy()
    head_a = patch[:, :, 3].astype(np.float32) / 255.0
    fallback_mask = patch[:, :, 3] <= 180
    patch[fallback_mask, :3] = (252, 226, 226)
    patch[:, :, 3] = np.round(np.clip(a_arr * head_a, 0.0, 1.0) * 255.0).astype(np.uint8)
    im = Image.fromarray(patch, "RGBA")
    if extra_rgba is not None:
        im.alpha_composite(extra_rgba)
    return _tighten(im, ox, oy)


def _build_4k_eye_rig(
    prefix: str,
    *,
    cx: int,
    cy: int,
    is_left: bool,
    placed_head: np.ndarray,
    h_ox: int,
    h_oy: int,
) -> dict[str, CroppedLayer]:
    """Build sultry hooded gothic anime eyes matching head_closeup.png's calm, captivating gaze."""
    ss = 3
    bw, bh = 236, 142
    sw, sh = bw * ss, bh * ss
    scx, scy = sw // 2, sh // 2
    ox, oy = cx - bw // 2, cy - bh // 2

    def fin(im_ss: Image.Image, mirror_for_right: bool = True) -> CroppedLayer:
        down = im_ss.resize((bw, bh), Image.Resampling.LANCZOS)
        if not is_left and mirror_for_right:
            down = ImageOps.mirror(down)
        return _tighten(down, ox, oy)

    # Sultry horizontal almond sclera (hooded top arch at scy - 68 so upper iris is gracefully veiled by lashes!)
    scl_mask = Image.new("L", (sw, sh), 0)
    ImageDraw.Draw(scl_mask).polygon(
        [
            (scx - 196, scy + 22),
            (scx - 152, scy - 36),
            (scx - 68, scy - 68),
            (scx + 34, scy - 72),
            (scx + 134, scy - 52),
            (scx + 202, scy - 8),
            (scx + 158, scy + 54),
            (scx + 68, scy + 78),
            (scx - 44, scy + 78),
            (scx - 140, scy + 56),
        ],
        fill=255,
    )
    scl_mask = scl_mask.filter(ImageFilter.GaussianBlur(radius=2.2))
    sm = np.asarray(scl_mask, dtype=np.float32) / 255.0
    yy, xx = np.mgrid[0:sh, 0:sw]
    top_t = np.clip((scy + 4 - yy) / 76.0, 0.0, 1.0)
    sc_arr = np.zeros((sh, sw, 4), dtype=np.uint8)
    sc_rgb = (
        np.array([253.0, 248.0, 250.0])[None, None, :] * (1.0 - 0.58 * top_t[:, :, None])
        + np.array([196.0, 168.0, 188.0])[None, None, :] * (0.58 * top_t[:, :, None])
    )
    sc_arr[:, :, :3] = np.round(sc_rgb).astype(np.uint8)
    sc_arr[:, :, 3] = np.round(sm * 255.0).astype(np.uint8)

    # Rich ruby-crimson iris positioned slightly higher so top 26% tucks seductively under the upper lash!
    irx, iry = 114.0, 114.0
    icx, icy = scx - 4, scy - 8
    dx = (xx - icx) / irx
    dy = (yy - icy) / iry
    r = np.sqrt(dx * dx + dy * dy)
    ang = np.arctan2(dy, dx)

    ir_alpha = np.clip((1.0 - r) * 36.0, 0.0, 1.0)
    limbal = np.clip((r - 0.75) / 0.23, 0.0, 1.0) ** 1.35
    upper_dome = np.clip((-dy + 0.22) * 1.25, 0.0, 1.0)
    lower_glow = np.clip((dy - 0.02) * 1.55, 0.0, 1.0) * np.exp(-((r - 0.54) / 0.28) ** 2)
    fibers = 0.5 + 0.5 * np.sin(ang * 28.0 + np.sin(ang * 7.0) * 1.3)
    fiber_ring = fibers * np.exp(-((r - 0.56) / 0.22) ** 2) * 0.30

    base_crimson = (
        np.array([192.0, 16.0, 58.0])[None, None, :] * (1.0 - upper_dome[:, :, None] * 0.78)
        + np.array([34.0, 3.0, 14.0])[None, None, :] * (upper_dome[:, :, None] * 0.78)
    )
    glow_ruby = base_crimson + np.array([68.0, 52.0, 68.0])[None, None, :] * lower_glow[:, :, None]
    glow_ruby += np.array([58.0, 22.0, 38.0])[None, None, :] * fiber_ring[:, :, None]
    collar = np.exp(-((r - 0.32) / 0.07) ** 2) * np.clip(dy + 0.35, 0.0, 1.0) * 0.58
    glow_ruby += np.array([78.0, 38.0, 54.0])[None, None, :] * collar[:, :, None]
    ir_rgb = glow_ruby * (1.0 - limbal[:, :, None] * 0.84) + np.array([26.0, 4.0, 12.0])[None, None, :] * (limbal[:, :, None] * 0.84)

    ir_arr = np.zeros((sh, sw, 4), dtype=np.uint8)
    ir_arr[:, :, :3] = np.round(np.clip(ir_rgb, 0.0, 255.0)).astype(np.uint8)
    ir_arr[:, :, 3] = np.round(ir_alpha * sm * 255.0).astype(np.uint8)

    # Velvet dark-burgundy vertical pupil
    pr = np.sqrt(((xx - icx) / 34.0) ** 2 + ((yy - (icy + 6)) / 46.0) ** 2)
    pu_alpha = np.clip((1.0 - pr) * 20.0, 0.0, 1.0) * sm
    pu_core = np.clip(1.0 - pr, 0.0, 1.0)
    pu_rgb = (
        np.array([20.0, 2.0, 10.0])[None, None, :] * pu_core[:, :, None]
        + np.array([92.0, 10.0, 32.0])[None, None, :] * (1.0 - pu_core[:, :, None])
    )
    pu_arr = np.zeros((sh, sw, 4), dtype=np.uint8)
    pu_arr[:, :, :3] = np.round(np.clip(pu_rgb, 0.0, 255.0)).astype(np.uint8)
    pu_arr[:, :, 3] = np.round(pu_alpha * 255.0).astype(np.uint8)

    # Crisp anime catchlights tucked naturally along upper-left iris edge
    hl_cx = (sw - icx) if not is_left else icx
    hl1 = Image.new("RGBA", (sw, sh), (255, 255, 255, 0))
    d1 = ImageDraw.Draw(hl1)
    d1.ellipse((hl_cx - 74, scy - 52, hl_cx - 22, scy - 10), fill=(255, 255, 255, 248))
    d1.ellipse((hl_cx - 16, scy - 56, hl_cx + 4, scy - 36), fill=(255, 245, 250, 220))
    hl1 = _blur_rgba_premultiplied(hl1, 1.3)

    hl2 = Image.new("RGBA", (sw, sh), (255, 230, 242, 0))
    d2 = ImageDraw.Draw(hl2)
    d2.ellipse((hl_cx + 32, scy + 28, hl_cx + 62, scy + 54), fill=(255, 242, 248, 215))
    d2.ellipse((hl_cx - 26, scy + 48, hl_cx + 12, scy + 68), fill=(255, 168, 202, 175))
    hl2 = _blur_rgba_premultiplied(hl2, 1.4)

    # Lush winged gothic plum-black upper lash band hugging the exact upper sclera contour (no floating crease inside lash_up!)
    lash_up = Image.new("RGBA", (sw, sh), (22, 5, 12, 0))
    dlu = ImageDraw.Draw(lash_up)
    dlu.polygon(
        [
            (scx - 202, scy + 20),
            (scx - 156, scy - 44),
            (scx - 74, scy - 88),
            (scx + 34, scy - 92),
            (scx + 142, scy - 70),
            (scx + 236, scy - 34),
            (scx + 272, scy - 48),
            (scx + 216, scy - 4),
            (scx + 188, scy - 4),
            (scx + 132, scy - 50),
            (scx + 34, scy - 70),
            (scx - 68, scy - 66),
            (scx - 150, scy - 32),
        ],
        fill=(24, 5, 13, 255),
    )
    for sx0, sy0, tx0, ty0 in [
        (106, -78, 142, -102),
        (156, -64, 202, -86),
        (194, -44, 248, -64),
    ]:
        dlu.polygon(
            [(scx + sx0, scy + sy0), (scx + tx0, scy + ty0), (scx + sx0 + 22, scy + sy0 + 10)],
            fill=(30, 6, 15, 248),
        )
    dlu.line(
        [(scx - 72, scy - 74), (scx + 32, scy - 78), (scx + 132, scy - 58)],
        fill=(94, 18, 40, 175),
        width=5,
    )
    lash_up = _blur_rgba_premultiplied(lash_up, 1.0)

    lash_lo = Image.new("RGBA", (sw, sh), (58, 16, 28, 0))
    dll = ImageDraw.Draw(lash_lo)
    dll.line(
        [(scx - 128, scy + 56), (scx - 40, scy + 78), (scx + 68, scy + 78), (scx + 156, scy + 52)],
        fill=(78, 26, 40, 200),
        width=5,
    )
    for sx0, sy0, dx0, dy0 in [(34, 78, 10, 16), (82, 75, 14, 16), (124, 64, 16, 14)]:
        dll.polygon(
            [(scx + sx0, scy + sy0), (scx + sx0 + dx0, scy + sy0 + dy0), (scx + sx0 + 10, scy + sy0 - 2)],
            fill=(56, 14, 26, 205),
        )
    lash_lo = _blur_rgba_premultiplied(lash_lo, 1.0)

    lid_up_a = Image.new("L", (sw, sh), 0)
    ImageDraw.Draw(lid_up_a).polygon(
        [
            (24, 12),
            (sw - 24, 12),
            (sw - 24, scy - 12),
            (scx + 202, scy - 8),
            (scx + 134, scy - 52),
            (scx + 34, scy - 72),
            (scx - 68, scy - 68),
            (scx - 152, scy - 36),
            (scx - 196, scy + 20),
            (24, scy + 18),
        ],
        fill=255,
    )
    lid_up_down = lid_up_a.filter(ImageFilter.GaussianBlur(radius=1.8)).resize((bw, bh), Image.Resampling.LANCZOS)
    if not is_left:
        lid_up_down = ImageOps.mirror(lid_up_down)
    lid_up_cl = _sample_skin_patch(placed_head, h_ox, h_oy, ox, oy, lid_up_down)

    lid_lo_a = Image.new("L", (sw, sh), 0)
    ImageDraw.Draw(lid_lo_a).polygon(
        [
            (24, sh - 12),
            (sw - 24, sh - 12),
            (sw - 24, scy + 48),
            (scx + 158, scy + 54),
            (scx + 68, scy + 78),
            (scx - 44, scy + 78),
            (scx - 140, scy + 56),
            (24, scy + 52),
        ],
        fill=255,
    )
    lid_lo_down = lid_lo_a.filter(ImageFilter.GaussianBlur(radius=1.8)).resize((bw, bh), Image.Resampling.LANCZOS)
    if not is_left:
        lid_lo_down = ImageOps.mirror(lid_lo_down)
    lid_lo_cl = _sample_skin_patch(placed_head, h_ox, h_oy, ox, oy, lid_lo_down)

    return {
        f"{prefix}_Sclera": fin(Image.fromarray(sc_arr, "RGBA")),
        f"{prefix}_Iris": fin(Image.fromarray(ir_arr, "RGBA")),
        f"{prefix}_Pupil": fin(Image.fromarray(pu_arr, "RGBA")),
        f"{prefix}_Highlight_Main": fin(hl1, mirror_for_right=False),
        f"{prefix}_Highlight_Secondary": fin(hl2, mirror_for_right=False),
        f"{prefix}_Lid_Upper": lid_up_cl,
        f"{prefix}_Lid_Lower": lid_lo_cl,
        f"{prefix}_Lashes_Upper": fin(lash_up),
        f"{prefix}_Lashes_Lower": fin(lash_lo),
    }


def _build_brows_rig() -> dict[str, CroppedLayer]:
    ss = 3
    bw, bh = 210, 64
    sw, sh = bw * ss, bh * ss
    mx, my = sw // 2, sh // 2
    im = Image.new("RGBA", (sw, sh), (34, 14, 22, 0))
    ImageDraw.Draw(im).polygon(
        [
            (mx - 224, my + 14),
            (mx - 88, my - 20),
            (mx + 68, my - 24),
            (mx + 220, my + 6),
            (mx + 68, my - 10),
            (mx - 88, my - 5),
        ],
        fill=(38, 16, 26, 225),
    )
    brow_l = _blur_rgba_premultiplied(im, 1.2).resize((bw, bh), Image.Resampling.LANCZOS)
    brow_r = ImageOps.mirror(brow_l)
    return {
        "Brow_L": _tighten(brow_l, hcx(538) - bw // 2, hcy(426) - bh // 2),
        "Brow_R": _tighten(brow_r, hcx(309) - bw // 2, hcy(426) - bh // 2),
    }


def _build_mouth_rig(
    cx: int,
    cy: int,
    placed_head: np.ndarray,
    h_ox: int,
    h_oy: int,
) -> dict[str, CroppedLayer]:
    ss = 3
    bw, bh = 180, 128
    sw, sh = bw * ss, bh * ss
    mx, my = sw // 2, sh // 2
    ox, oy = cx - bw // 2, cy - bh // 2

    def fin(im_ss: Image.Image) -> CroppedLayer:
        return _tighten(im_ss.resize((bw, bh), Image.Resampling.LANCZOS), ox, oy)

    cav = Image.new("RGBA", (sw, sh), (92, 18, 38, 0))
    ImageDraw.Draw(cav).rounded_rectangle((mx - 88, my - 52, mx + 88, my + 68), radius=42, fill=(96, 18, 38, 255))
    cav = _blur_rgba_premultiplied(cav, 1.4)

    teeth = Image.new("RGBA", (sw, sh), (253, 249, 250, 0))
    ImageDraw.Draw(teeth).rounded_rectangle((mx - 66, my - 46, mx + 66, my - 16), radius=12, fill=(253, 249, 250, 255))
    teeth = _blur_rgba_premultiplied(teeth, 1.0)

    tongue = Image.new("RGBA", (sw, sh), (226, 94, 118, 0))
    ImageDraw.Draw(tongue).ellipse((mx - 68, my - 4, mx + 68, my + 66), fill=(226, 94, 118, 255))
    tongue = _blur_rgba_premultiplied(tongue, 1.2)

    # Soft oval outer mask so 07_Mouth never stamps a rectangular skin box over Face_Blush!
    oval_outer = Image.new("L", (sw, sh), 0)
    ImageDraw.Draw(oval_outer).ellipse((mx - 122, my - 74, mx + 122, my + 86), fill=255)
    oval_outer = oval_outer.filter(ImageFilter.GaussianBlur(radius=18.0))
    ov_f = np.asarray(oval_outer, dtype=np.float32) / 255.0

    ll_a = Image.new("L", (sw, sh), 0)
    ImageDraw.Draw(ll_a).polygon(
        [(0, my - 3), (mx - 88, my - 6), (mx, my + 5), (mx + 88, my - 6), (sw, my - 3), (sw, sh), (0, sh)],
        fill=255,
    )
    ll_seam = np.asarray(ll_a.filter(ImageFilter.GaussianBlur(radius=1.4)), dtype=np.float32) / 255.0
    ll_down = Image.fromarray(np.round(ll_seam * ov_f * 255.0).astype(np.uint8), "L").resize((bw, bh), Image.Resampling.LANCZOS)
    ll_gloss = Image.new("RGBA", (sw, sh), (246, 156, 170, 0))
    dg = ImageDraw.Draw(ll_gloss)
    dg.ellipse((mx - 54, my + 4, mx + 54, my + 30), fill=(244, 152, 168, 125))
    dg.ellipse((mx - 18, my + 10, mx + 18, my + 20), fill=(255, 248, 250, 180))
    ll_gloss_down = _blur_rgba_premultiplied(ll_gloss, 1.5).resize((bw, bh), Image.Resampling.LANCZOS)
    llip = _sample_skin_patch(placed_head, h_ox, h_oy, ox, oy, ll_down, extra_rgba=ll_gloss_down)

    ul_a = Image.new("L", (sw, sh), 0)
    ImageDraw.Draw(ul_a).polygon(
        [(0, 0), (sw, 0), (sw, my + 3), (mx + 90, my - 6), (mx, my + 6), (mx - 90, my - 6), (0, my + 3)],
        fill=255,
    )
    ul_seam = np.asarray(ul_a.filter(ImageFilter.GaussianBlur(radius=1.4)), dtype=np.float32) / 255.0
    ul_down = Image.fromarray(np.round(ul_seam * ov_f * 255.0).astype(np.uint8), "L").resize((bw, bh), Image.Resampling.LANCZOS)
    ul_line = Image.new("RGBA", (sw, sh), (120, 36, 56, 0))
    ImageDraw.Draw(ul_line).line(
        [(mx - 90, my - 8), (mx - 44, my + 2), (mx, my + 5), (mx + 44, my + 2), (mx + 90, my - 8)],
        fill=(120, 36, 56, 232),
        width=6,
    )
    ul_line_down = _blur_rgba_premultiplied(ul_line, 1.0).resize((bw, bh), Image.Resampling.LANCZOS)
    ulip = _sample_skin_patch(placed_head, h_ox, h_oy, ox, oy, ul_down, extra_rgba=ul_line_down)

    cl = Image.new("RGBA", (sw, sh), (114, 32, 52, 0))
    ImageDraw.Draw(cl).polygon([(mx + 82, my - 6), (mx + 104, my - 17), (mx + 94, my - 2)], fill=(114, 32, 52, 215))
    cr = ImageOps.mirror(cl)

    return {
        "Mouth_Cavity": fin(cav),
        "Mouth_Teeth": fin(teeth),
        "Mouth_Tongue": fin(tongue),
        "Mouth_LowerLip": llip,
        "Mouth_UpperLip": ulip,
        "Mouth_Corner_L": fin(_blur_rgba_premultiplied(cl, 0.9)),
        "Mouth_Corner_R": fin(_blur_rgba_premultiplied(cr, 0.9)),
    }


def _build_hair_groups(
    bh_clean_path: Path,
    hfr_placed: np.ndarray,
    hfr_ox: int,
    hfr_oy: int,
    hc_placed: np.ndarray,
) -> tuple[dict[str, CroppedLayer], dict[str, CroppedLayer]]:
    """Build 01_BackHair 100% from isolated `back_hair_clean.png` via physical white-background unmixing
    (zero white halo dots on thin strands, zero ghost body/jacket/head!) and 08_FrontHair with seamless temple roots."""
    bh_rgb = np.asarray(Image.open(bh_clean_path).convert("RGB"), dtype=np.float32)
    # True physical color-unmixing over #FFFFFF: every pixel in back_hair_clean is pure dark/crimson hair over white!
    bh_min = bh_rgb.min(axis=2)
    bh_alpha = np.clip((251.0 - bh_min) / 168.0, 0.0, 1.0)
    bh_alpha = np.where(bh_alpha < 0.03, 0.0, bh_alpha)
    bh_fg = np.clip((bh_rgb - 255.0 * (1.0 - bh_alpha[:, :, None])) / np.maximum(bh_alpha[:, :, None], 0.06), 0.0, 148.0)
    bh_rgba = np.zeros((*bh_rgb.shape[:2], 4), dtype=np.uint8)
    bh_rgba[:, :, :3] = np.round(bh_fg).astype(np.uint8)
    bh_rgba[:, :, 3] = np.round(bh_alpha * 255.0).astype(np.uint8)

    bh_sx, bh_sy = 2.02, 2.66
    bh_w = max(1, int(round(bh_rgba.shape[1] * bh_sx)))
    bh_h = max(1, int(round(bh_rgba.shape[0] * bh_sy)))
    bh_scaled_im = Image.fromarray(bh_rgba, "RGBA").resize((bh_w, bh_h), Image.Resampling.LANCZOS)
    bh_ox = int(round(DST_CX - 496.5 * bh_sx))
    bh_oy = int(round(244.0 - 49.0 * bh_sy))
    bh_clean_cl = _tighten(bh_scaled_im, bh_ox, bh_oy)
    bh_placed = np.asarray(bh_clean_cl.image)
    bh_ox, bh_oy = bh_clean_cl.left, bh_clean_cl.top

    bh_main = cut_poly_from_placed(
        bh_placed,
        bh_ox,
        bh_oy,
        [(760, 235), (2240, 235), (2240, 1860), (1860, 2120), (1140, 2120), (760, 1860)],
        feather=10.0,
    )
    bh_ltips = cut_poly_from_placed(
        bh_placed,
        bh_ox,
        bh_oy,
        [(1495, 1740), (2260, 1740), (2260, 2880), (1495, 2880)],
        feather=10.0,
    )
    bh_rtips = cut_poly_from_placed(
        bh_placed,
        bh_ox,
        bh_oy,
        [(740, 1740), (1505, 1740), (1505, 2880), (740, 2880)],
        feather=10.0,
    )

    sh_im = Image.new("RGBA", (540, 520), (12, 3, 8, 0))
    ImageDraw.Draw(sh_im).ellipse((45, 45, 495, 475), fill=(12, 3, 8, 165))
    bh_shadow = _tighten(_blur_rgba_premultiplied(sh_im, 22.0), 1230, 720)

    back_hair = {
        "BackHair_Main": bh_main,
        "BackHair_LeftTips": bh_ltips,
        "BackHair_RightTips": bh_rtips,
        "BackHair_Shadow": bh_shadow,
    }

    # Constrain outer bangs strictly inside temple hairline (x=246..601) so zero horizontal chop ever appears above ears!
    bang_polys_hc = {
        "Bangs_Right_02": [(246, 92), (305, 62), (308, 490), (248, 490)],
        "Bangs_Right_01": [(295, 60), (372, 54), (374, 488), (298, 488)],
        "Bangs_Center_01": [(365, 52), (428, 52), (428, 488), (366, 488)],
        "Bangs_Center_02": [(420, 52), (484, 54), (482, 488), (420, 488)],
        "Bangs_Left_01": [(475, 54), (552, 62), (548, 488), (474, 488)],
        "Bangs_Left_02": [(542, 62), (601, 92), (599, 490), (538, 490)],
    }
    front_hair: dict[str, CroppedLayer] = {}
    for lid, pts in bang_polys_hc.items():
        front_hair[lid] = decontaminate_dark_hair_layer(
            cut_poly_from_placed(
                hfr_placed,
                hfr_ox,
                hfr_oy,
                [(hcx(x), hcy(y)) for x, y in pts],
                feather=2.4,
            )
        )

    # Extract unbroken silky front face-framing locks with pointed temple roots inside head_hairline_no_bangs's dark hairline!
    hc_rf = hc_placed[:, :, :3].astype(np.float32)
    hc_dark_lock = (hc_rf[:, :, 0] < 98) & (hc_rf[:, :, 1] < 64) & (hc_placed[:, :, 3] > 80)
    lh_p, lw_p = hc_placed.shape[:2]
    ribbon_mask = Image.new("L", (lw_p, lh_p), 0)
    drb = ImageDraw.Draw(ribbon_mask)
    for ribbon in [
        # Right front lock: curved root starting inside dark scalp cap (192..268 at y=155) curving smoothly along temple!
        [
            (int(196 * HC_SCALE), int(155 * HC_SCALE)),
            (int(266 * HC_SCALE), int(175 * HC_SCALE)),
            (int(278 * HC_SCALE), int(340 * HC_SCALE)),
            (int(284 * HC_SCALE), int(530 * HC_SCALE)),
            (int(282 * HC_SCALE), int(760 * HC_SCALE)),
            (int(298 * HC_SCALE), int(960 * HC_SCALE)),
            (int(292 * HC_SCALE), int(1245 * HC_SCALE)),
            (int(175 * HC_SCALE), int(1245 * HC_SCALE)),
            (int(196 * HC_SCALE), int(960 * HC_SCALE)),
            (int(212 * HC_SCALE), int(760 * HC_SCALE)),
            (int(198 * HC_SCALE), int(530 * HC_SCALE)),
        ],
        # Left front lock: curved root starting inside dark scalp cap (579..651 at y=155)
        [
            (int(581 * HC_SCALE), int(175 * HC_SCALE)),
            (int(651 * HC_SCALE), int(155 * HC_SCALE)),
            (int(649 * HC_SCALE), int(530 * HC_SCALE)),
            (int(634 * HC_SCALE), int(760 * HC_SCALE)),
            (int(650 * HC_SCALE), int(960 * HC_SCALE)),
            (int(672 * HC_SCALE), int(1245 * HC_SCALE)),
            (int(555 * HC_SCALE), int(1245 * HC_SCALE)),
            (int(548 * HC_SCALE), int(960 * HC_SCALE)),
            (int(564 * HC_SCALE), int(760 * HC_SCALE)),
            (int(562 * HC_SCALE), int(530 * HC_SCALE)),
            (int(569 * HC_SCALE), int(340 * HC_SCALE)),
        ],
    ]:
        drb.polygon(ribbon, fill=255)
    in_ribbon = (np.asarray(ribbon_mask, dtype=np.float32) / 255.0) > 0.25
    lock_alpha = ndimage.gaussian_filter((hc_dark_lock & in_ribbon).astype(np.float32), sigma=0.9)

    pure_locks_placed = hc_placed.copy()
    pure_locks_placed[:, :, 3] = np.round(pure_locks_placed[:, :, 3].astype(np.float32) * lock_alpha).astype(np.uint8)

    lock_polys_hc = {
        "FaceLock_Right_Upper": [(212, 165), (258, 192), (298, 685), (194, 685), (196, 235)],
        "FaceLock_Right_Lower": [(160, 655), (326, 655), (305, 1245), (160, 1245)],
        "FaceLock_Left_Upper": [(589, 192), (635, 165), (651, 235), (653, 685), (549, 685)],
        "FaceLock_Left_Lower": [(517, 655), (683, 655), (683, 1245), (538, 1245)],
        "HairStray_Right": [(178, 245), (210, 225), (210, 485), (174, 485)],
        "HairStray_Left": [(637, 225), (669, 245), (673, 485), (637, 485)],
    }
    for lid, pts in lock_polys_hc.items():
        src_arr = hfr_placed if "HairStray" in lid else pure_locks_placed
        feath = 4.2 if "Upper" in lid else 2.4
        cl = decontaminate_dark_hair_layer(
            cut_poly_from_placed(
                src_arr,
                hfr_ox,
                hfr_oy,
                [(hcx(x), hcy(y)) for x, y in pts],
                feather=feath,
            )
        )
        if "Upper" in lid:
            # Softly taper top 28px into dark scalp cap so zero corner edge shows when bangs are hidden!
            ua = np.asarray(cl.image).copy()
            uh = ua.shape[0]
            if uh > 36:
                top_taper = np.clip(np.arange(uh, dtype=np.float32) / 26.0, 0.0, 1.0)[:, None]
                ua[:, :, 3] = np.round(ua[:, :, 3].astype(np.float32) * top_taper).astype(np.uint8)
                cl = _tighten(Image.fromarray(ua, "RGBA"), cl.left, cl.top)
        if "Lower" in lid:
            la = np.asarray(cl.image).copy()
            lh = la.shape[0]
            if lh > 48:
                taper = np.clip((lh - 1 - np.arange(lh, dtype=np.float32)) / 42.0, 0.0, 1.0)[:, None]
                la[:, :, 3] = np.round(la[:, :, 3].astype(np.float32) * taper).astype(np.uint8)
                cl = _tighten(Image.fromarray(la, "RGBA"), cl.left, cl.top)
        front_hair[lid] = cl

    return back_hair, front_hair


def _build_outfit_and_lower(
    tnj_placed: np.ndarray,
    tnj_ox: int,
    tnj_oy: int,
    bpm_placed: np.ndarray,
    bpm_ox: int,
    bpm_oy: int,
    jkt_path: Path,
    hc_placed: np.ndarray,
    hc_ox: int,
    hc_oy: int,
) -> tuple[dict[str, CroppedLayer], dict[str, CroppedLayer]]:
    """Build 09_Outfit & 10_LowerBody from `torso_no_jacket_clean.png` (intact off-shoulder burgundy top + sleeves,
    zero chest hair smudges!) + high-res `jacket_isolated.png` (~1.96x scale, zero hair baked on leather!)."""
    def tjx(x_src: float) -> int:
        return int(round(DST_CX + (x_src - 496.5) * FB_SCALE))

    def tjy(y_src: float) -> int:
        return int(round(DST_CROWN_Y + (y_src - FB_TOP_SRC_Y) * FB_SCALE))

    # 1. Clean Top_Burgundy clipped strictly to body+sleeve contour (zero crimson hair tufts outside shoulders!)
    top_cut = cut_poly_from_placed(
        tnj_placed,
        tnj_ox,
        tnj_oy,
        [
            (tjx(392), tjy(214)),
            (tjx(606), tjy(214)),
            (tjx(608), tjy(262)),
            (tjx(570), tjy(304)),
            (tjx(564), tjy(348)),
            (tjx(430), tjy(348)),
            (tjx(424), tjy(304)),
            (tjx(388), tjy(262)),
        ],
        feather=1.8,
    )
    ta = np.asarray(top_cut.image).copy()
    # Clip outer edges tightly to dilated body+arm silhouette (+7px for sleeve thickness) so zero hair blur enters Top_Burgundy!
    th_h, th_w = ta.shape[:2]
    by0 = np.clip(np.arange(top_cut.top - bpm_oy, top_cut.top - bpm_oy + th_h), 0, bpm_placed.shape[0] - 1)
    bx0 = np.clip(np.arange(top_cut.left - bpm_ox, top_cut.left - bpm_ox + th_w), 0, bpm_placed.shape[1] - 1)
    body_near = ndimage.binary_dilation(bpm_placed[np.ix_(by0, bx0)][:, :, 3] > 110, iterations=7)

    trf = ta[:, :, :3].astype(np.float32)
    is_burg_or_trim = (
        body_near
        & (ta[:, :, 3] > 60)
        & (~((trf[:, :, 0] > 180) & (trf[:, :, 1] > 124) & ((trf[:, :, 0] - trf[:, :, 1]) < 82)))
    )
    lbl_t, _ = ndimage.label(is_burg_or_trim)
    tc_y, tc_x = ta.shape[0] // 2, ta.shape[1] // 2
    main_top = lbl_t == lbl_t[tc_y, tc_x]
    # Inpaint any dark shadow blotch inside the burgundy chest fabric so Top_Burgundy is pure rich velvet!
    dark_blotch = main_top & (trf[:, :, 0] < 58) & (np.arange(th_h)[:, None] > 32) & (np.arange(th_h)[:, None] < th_h - 32)
    if np.any(dark_blotch):
        ta = _inpaint_rgba_mask(ta, ndimage.binary_dilation(dark_blotch, iterations=3), sigma=10.0)
    top_keep = ndimage.gaussian_filter(ndimage.binary_dilation(main_top, iterations=1).astype(np.float32), sigma=0.9)
    ta[:, :, 3] = np.round(ta[:, :, 3].astype(np.float32) * top_keep).astype(np.uint8)
    top_burgundy = _tighten(Image.fromarray(ta, "RGBA"), top_cut.left, top_cut.top)

    # 2. Clean 4K Choker Band & Silver O-Ring from head_closeup.png
    choker_band_cut = cut_poly_from_placed(
        hc_placed,
        hc_ox,
        hc_oy,
        [(hcx(330), hcy(772)), (hcx(517), hcy(772)), (hcx(516), hcy(848)), (hcx(331), hcy(848))],
        feather=1.2,
    )
    cba = np.asarray(choker_band_cut.image).copy()
    cb_rf = cba[:, :, :3].astype(np.float32)
    cb_skin = (cb_rf[:, :, 0] > 168) & (cb_rf[:, :, 1] > 110) & ((cb_rf[:, :, 0] - cb_rf[:, :, 2]) > 8)
    cba[cb_skin, 3] = 0
    choker_band = _tighten(Image.fromarray(cba, "RGBA"), choker_band_cut.left, choker_band_cut.top)

    choker_ring_cut = cut_poly_from_placed(
        hc_placed,
        hc_ox,
        hc_oy,
        [(hcx(384), hcy(792)), (hcx(463), hcy(792)), (hcx(463), hcy(920)), (hcx(384), hcy(920))],
        feather=1.2,
    )
    cra = np.asarray(choker_ring_cut.image).copy()
    cr_rf = cra[:, :, :3].astype(np.float32)
    cr_skin = (cr_rf[:, :, 0] > 168) & (cr_rf[:, :, 1] > 110) & ((cr_rf[:, :, 0] - cr_rf[:, :, 2]) > 8)
    cra[cr_skin, 3] = 0
    choker_ring = _tighten(Image.fromarray(cra, "RGBA"), choker_ring_cut.left, choker_ring_cut.top)

    # 3. High-Res Isolated Leather Biker Jacket (`jacket_isolated.png`, sx=1.96, sy=1.76, yj=310 -> ym=1245)
    # min_bg_area=6 removes all white pocket triangles between lapel & sleeve!
    jkt_rgba = extract_white_plate_rgba(jkt_path, min_bg_area=6)
    jsx, jsy = 1.96, 1.76
    jw = max(1, int(round(jkt_rgba.shape[1] * jsx)))
    jh = max(1, int(round(jkt_rgba.shape[0] * jsy)))
    jkt_scaled = np.asarray(Image.fromarray(jkt_rgba, "RGBA").resize((jw, jh), Image.Resampling.LANCZOS)).copy()
    j_ox = int(round(DST_CX - 507.0 * jsx))
    j_oy = int(round(1245.0 - 310.0 * jsy))

    def jkx(x_src: float) -> int:
        return int(round(DST_CX + (x_src - 507.0) * jsx))

    def jky(y_src: float) -> int:
        return int(round(1245.0 + (y_src - 310.0) * jsy))

    # Strip navy-blue inner back lining ((B - R) > 6) AND inner collar tabs along a smooth diagonal slope (zero 90-deg corner step!)
    jrf = jkt_scaled[:, :, :3].astype(np.float32)
    yy_j, xx_j = np.mgrid[0:jh, 0:jw]
    xm_j = xx_j + j_ox
    ym_j = yy_j + j_oy
    collar_slope_y = jky(328) + (jky(406) - jky(328)) * np.clip((455.0 - np.abs(xm_j - DST_CX)) / 145.0, 0.0, 1.0)
    is_inner_back = (
        (((jrf[:, :, 2] - jrf[:, :, 0]) > 6.0) & (np.abs(xm_j - DST_CX) < 420))
        | ((np.abs(xm_j - DST_CX) < 220) & (ym_j > 1180))
        | (ym_j < collar_slope_y)
    )

    jkt_front = jkt_scaled.copy()
    front_keep = ndimage.gaussian_filter((~is_inner_back).astype(np.float32), sigma=1.2)
    jkt_front[:, :, 3] = np.round(jkt_front[:, :, 3].astype(np.float32) * front_keep).astype(np.uint8)

    # Jacket_Back ONLY fills the two side inner-arm shadow wings (x=1080..1260 and 1740..1920), NEVER covering midriff/skirt!
    jb_im = Image.new("RGBA", (920, 620), (18, 15, 22, 0))
    djb = ImageDraw.Draw(jb_im)
    djb.polygon([(30, 40), (195, 40), (185, 560), (20, 540)], fill=(20, 16, 24, 240))
    djb.polygon([(725, 40), (890, 40), (900, 540), (735, 560)], fill=(20, 16, 24, 240))
    jacket_back = _tighten(_blur_rgba_premultiplied(jb_im, 2.5), DST_CX - 460, 1440)

    def cut_jkt(pts_jkt: list[tuple[float, float]]) -> CroppedLayer:
        return decontaminate_dark_hair_layer(
            cut_poly_from_placed(jkt_front, j_ox, j_oy, [(jkx(x), jky(y)) for x, y in pts_jkt], feather=2.2)
        )

    lapel_l = cut_jkt([(590, 350), (745, 350), (745, 565), (590, 565)])
    lapel_r = cut_jkt([(268, 350), (424, 350), (424, 565), (268, 565)])
    panel_l = cut_jkt([(590, 545), (760, 545), (760, 755), (590, 755)])
    panel_r = cut_jkt([(254, 545), (424, 545), (424, 755), (254, 755)])
    # Trim cuffs cleanly at y_jkt=896 (y_master=2276) so her hands emerge cleanly from the leather cuffs!
    sleeve_l = cut_jkt([(675, 305), (895, 305), (895, 896), (765, 896), (710, 680)])
    sleeve_r = cut_jkt([(118, 305), (338, 305), (304, 680), (248, 896), (118, 896)])

    jhw_cut = cut_poly_from_placed(
        jkt_front,
        j_ox,
        j_oy,
        [(jkx(220), jky(360)), (jkx(794), jky(360)), (jkx(794), jky(680)), (jkx(220), jky(680))],
        feather=1.2,
    )
    hwa = np.asarray(jhw_cut.image).copy()
    hrf = hwa[:, :, :3].astype(np.float32)
    is_silver = (hrf.mean(axis=2) > 130) & ((hrf.max(axis=2) - hrf.min(axis=2)) <= 24) & (hwa[:, :, 3] > 80)
    hwa[:, :, 3] = np.where(is_silver, hwa[:, :, 3], 0)
    hardware = _tighten(Image.fromarray(hwa, "RGBA"), jhw_cut.left, jhw_cut.top)

    seams_im = Image.new("RGBA", (1400, 900), (210, 214, 224, 0))
    dsm = ImageDraw.Draw(seams_im)
    sox, soy = 800, 1280
    for zip_pts in [
        [(jkx(320) - sox, jky(465) - soy), (jkx(385) - sox, jky(525) - soy), (jkx(382) - sox, jky(660) - soy)],
        [(jkx(694) - sox, jky(465) - soy), (jkx(629) - sox, jky(525) - soy), (jkx(632) - sox, jky(660) - soy)],
    ]:
        dsm.line(zip_pts, fill=(208, 212, 222, 175), width=3)
    seams = _tighten(_blur_rgba_premultiplied(seams_im, 0.8), sox, soy)

    outfit = {
        "Top_Burgundy": top_burgundy,
        "Jacket_Back": jacket_back,
        "Jacket_Lapel_L": lapel_l,
        "Jacket_Lapel_R": lapel_r,
        "Jacket_Panel_L": panel_l,
        "Jacket_Panel_R": panel_r,
        "Jacket_Sleeve_L": sleeve_l,
        "Jacket_Sleeve_R": sleeve_r,
        "Jacket_Seams": seams,
        "Jacket_Hardware": hardware,
        "Choker_Band": choker_band,
        "Choker_Ring": choker_ring,
    }

    # 4. LowerBody from torso_no_jacket_clean.png (1:1 pose-matched to body_pose_matched.png!)
    skirt_back_im = Image.new("RGBA", (960, 320), (18, 14, 20, 0))
    ImageDraw.Draw(skirt_back_im).polygon([(70, 20), (890, 20), (920, 285), (480, 305), (40, 285)], fill=(18, 14, 20, 255))
    skirt_back = _tighten(_blur_rgba_premultiplied(skirt_back_im, 2.5), 1020, tjy(420))

    skirt_cut = cut_poly_from_placed(
        tnj_placed,
        tnj_ox,
        tnj_oy,
        [(tjx(410), tjy(374)), (tjx(583), tjy(374)), (tjx(624), tjy(498)), (tjx(496.5), tjy(510)), (tjx(369), tjy(498))],
        feather=1.8,
    )
    ska = np.asarray(skirt_cut.image).copy()
    sk_rf = ska[:, :, :3].astype(np.float32)
    sk_skin = (sk_rf[:, :, 0] > 180) & (sk_rf[:, :, 1] > 125) & ((sk_rf[:, :, 0] - sk_rf[:, :, 1]) > 14)
    ska[sk_skin, 3] = 0
    skirt_front = _tighten(Image.fromarray(ska, "RGBA"), skirt_cut.left, skirt_cut.top)

    belt_cut = cut_poly_from_placed(
        tnj_placed,
        tnj_ox,
        tnj_oy,
        [(tjx(412), tjy(376)), (tjx(581), tjy(376)), (tjx(589), tjy(418)), (tjx(404), tjy(418))],
        feather=1.6,
    )
    bta = np.asarray(belt_cut.image).copy()
    bt_rf = bta[:, :, :3].astype(np.float32)
    bt_skin = (bt_rf[:, :, 0] > 180) & (bt_rf[:, :, 1] > 125) & ((bt_rf[:, :, 0] - bt_rf[:, :, 1]) > 14)
    bta[bt_skin, 3] = 0
    belt = _tighten(Image.fromarray(bta, "RGBA"), belt_cut.left, belt_cut.top)

    chain_cut = cut_poly_from_placed(
        tnj_placed,
        tnj_ox,
        tnj_oy,
        [(tjx(482), tjy(404)), (tjx(590), tjy(404)), (tjx(590), tjy(468)), (tjx(482), tjy(468))],
        feather=1.4,
    )
    cha = np.asarray(chain_cut.image).copy()
    ck = np.clip((cha[:, :, :3].mean(axis=2) - 58.0) / 55.0, 0.0, 1.0)
    cha[:, :, 3] = np.round(cha[:, :, 3].astype(np.float32) * ck).astype(np.uint8)
    chain = _tighten(Image.fromarray(cha, "RGBA"), chain_cut.left, chain_cut.top)

    straps_cut = cut_poly_from_placed(
        tnj_placed,
        tnj_ox,
        tnj_oy,
        [(tjx(404), tjy(492)), (tjx(495), tjy(492)), (tjx(495), tjy(566)), (tjx(408), tjy(566))],
        feather=1.4,
    )
    sta = np.asarray(straps_cut.image).copy()
    srf = sta[:, :, :3].astype(np.float32)
    is_thigh_skin = (srf[:, :, 0] > 168) & (srf[:, :, 1] > 112) & ((srf[:, :, 0] - srf[:, :, 1]) > 18)
    s_keep = ndimage.gaussian_filter((~is_thigh_skin).astype(np.float32), sigma=0.7)
    sta[:, :, 3] = np.round(sta[:, :, 3].astype(np.float32) * s_keep).astype(np.uint8)
    straps = _tighten(Image.fromarray(sta, "RGBA"), straps_cut.left, straps_cut.top)

    def clean_stocking(pts_src: list[tuple[float, float]]) -> CroppedLayer:
        scl = cut_poly_from_placed(tnj_placed, tnj_ox, tnj_oy, [(tjx(x), tjy(y)) for x, y in pts_src], feather=1.6)
        sa = np.asarray(scl.image).copy()
        srf2 = sa[:, :, :3].astype(np.float32)
        # Strip bare thigh skin & any crimson hair wisps so Lower_Stocking_* is pure black thigh-high stocking over Body_Leg_*!
        drop_st = (
            ((srf2[:, :, 0] > 168) & (srf2[:, :, 1] > 112) & ((srf2[:, :, 0] - srf2[:, :, 1]) > 16))
            | ((srf2[:, :, 0] > 88) & ((srf2[:, :, 0] - srf2[:, :, 1]) > 48) & (srf2[:, :, 1] < 48))
        )
        st_keep = ndimage.gaussian_filter((~drop_st).astype(np.float32), sigma=0.8)
        sa[:, :, 3] = np.round(sa[:, :, 3].astype(np.float32) * st_keep).astype(np.uint8)
        return _tighten(Image.fromarray(sa, "RGBA"), scl.left, scl.top)

    stock_l = clean_stocking([(498, 535), (588, 535), (576, 888), (498, 888)])
    stock_r = clean_stocking([(406, 535), (495, 535), (496, 888), (418, 888)])

    boot_l = decontaminate_dark_hair_layer(
        cut_poly_from_placed(
            tnj_placed,
            tnj_ox,
            tnj_oy,
            [(tjx(497), tjy(874)), (tjx(568), tjy(874)), (tjx(568), tjy(1061)), (tjx(497), tjy(1061))],
            feather=1.5,
        )
    )
    boot_r = decontaminate_dark_hair_layer(
        cut_poly_from_placed(
            tnj_placed,
            tnj_ox,
            tnj_oy,
            [(tjx(426), tjy(874)), (tjx(496), tjy(874)), (tjx(496), tjy(1061)), (tjx(426), tjy(1061))],
            feather=1.5,
        )
    )

    lower = {
        "Lower_Skirt_Front": skirt_front,
        "Lower_Skirt_Back": skirt_back,
        "Lower_Belt": belt,
        "Lower_Chain": chain,
        "Lower_Stocking_L": stock_l,
        "Lower_Stocking_R": stock_r,
        "Lower_Straps": straps,
        "Lower_Boot_L": boot_l,
        "Lower_Boot_R": boot_r,
    }
    return outfit, lower


def _build_effects_group(bfly_path: Path) -> dict[str, CroppedLayer]:
    gw, gh = 520, 1120
    glow_sm = Image.new("RGBA", (gw, gh), (205, 18, 68, 0))
    dg = ImageDraw.Draw(glow_sm)
    dg.ellipse((110, 90, 410, 590), fill=(210, 18, 68, 24))
    dg.ellipse((145, 520, 375, 980), fill=(190, 14, 58, 16))
    glow_sm = _blur_rgba_premultiplied(glow_sm, 34.0)
    glow = _tighten(glow_sm.resize((gw * 4, gh * 4), Image.Resampling.BILINEAR), 460, 220)

    bf_rgb = np.asarray(Image.open(bfly_path).convert("RGB")).astype(np.float32)
    bh_s, bw_s = bf_rgb.shape[:2]
    lum_max = bf_rgb.max(axis=2) / 255.0
    bf_alpha = np.clip((lum_max - 0.035) / 0.92, 0.0, 1.0) ** 0.88
    bf_fg = np.clip(bf_rgb / np.maximum(bf_alpha[:, :, None], 0.06), 0.0, 255.0)
    bf_rgba = np.zeros((bh_s, bw_s, 4), dtype=np.uint8)
    bf_rgba[:, :, :3] = np.round(bf_fg).astype(np.uint8)
    bf_rgba[:, :, 3] = np.round(bf_alpha * 255.0).astype(np.uint8)
    bf_pil = Image.fromarray(bf_rgba, "RGBA")

    mx, my = bw_s // 2, bh_s // 2
    quads = [
        (bf_pil.crop((0, 0, mx, my)), 760, 680, 0.92),
        (bf_pil.crop((mx, 0, bw_s, my)), 2230, 760, 0.88),
        (bf_pil.crop((0, my, mx, bh_s)), 720, 1820, 0.96),
        (bf_pil.crop((mx, my, bw_s, bh_s)), 2260, 2080, 0.90),
    ]
    box_x, box_y, bw_all, bh_all = 340, 320, 2320, 2240
    bfly_canvas = Image.new("RGBA", (bw_all, bh_all), (0, 0, 0, 0))
    for q_im, tx, ty, q_scale in quads:
        qw = max(1, int(round(q_im.width * q_scale)))
        qh = max(1, int(round(q_im.height * q_scale)))
        q_scaled = q_im.resize((qw, qh), Image.Resampling.LANCZOS)
        bfly_canvas.alpha_composite(q_scaled, (tx - box_x - qw // 2, ty - box_y - qh // 2))
    bfly_c = _tighten(bfly_canvas, box_x, box_y)

    pox, poy, pw, ph = 520, 360, 1960, 3860
    particles = Image.new("RGBA", (pw, ph), (255, 86, 132, 0))
    dp = ImageDraw.Draw(particles)
    rng = np.random.default_rng(42)
    anchors = [
        (790, 540, 12), (860, 960, 9), (710, 1380, 13), (770, 1940, 10),
        (880, 2620, 11), (2200, 520, 12), (2140, 980, 9), (2290, 1440, 13),
        (2220, 1980, 10), (2100, 2680, 11),
    ]
    for px, py, pr in anchors:
        qx, qy = px - pox, py - poy
        dp.ellipse((qx - pr * 2, qy - pr * 2, qx + pr * 2, qy + pr * 2), fill=(245, 36, 92, 72))
        dp.ellipse((qx - pr // 2, qy - pr // 2, qx + pr // 2, qy + pr // 2), fill=(255, 228, 238, 225))
    for _ in range(26):
        side = -1 if rng.random() < 0.5 else 1
        qx = int(1500 + side * rng.integers(540, 910)) - pox
        qy = int(rng.integers(410, 3980)) - poy
        pr = int(rng.integers(3, 8))
        dp.ellipse((qx - pr, qy - pr, qx + pr, qy + pr), fill=(255, 92, 138, int(rng.integers(110, 205))))
    part_c = _tighten(_blur_rgba_premultiplied(particles, 1.3), pox, poy)

    return {
        "Effect_RedGlow": glow,
        "Effect_Particles": part_c,
        "Effect_Butterflies": bfly_c,
    }


def _build_guide_group(fb_placed: np.ndarray, fb_ox: int, fb_oy: int) -> dict[str, CroppedLayer]:
    c_bbox, c_planes = _make_centerline_layer_planes(CANVAS_W, CANVAS_H)
    cl_w, cl_h = c_bbox[2] - c_bbox[0], c_bbox[3] - c_bbox[1]
    cl_sub = Image.merge(
        "RGBA",
        (
            Image.frombytes("L", (cl_w, cl_h), c_planes[0]),
            Image.frombytes("L", (cl_w, cl_h), c_planes[1]),
            Image.frombytes("L", (cl_w, cl_h), c_planes[2]),
            Image.frombytes("L", (cl_w, cl_h), c_planes[-1]),
        ),
    )
    centerline = CroppedLayer(c_bbox[0], c_bbox[1], cl_sub)

    pg_arr = fb_placed.copy()
    pg_arr[:, :, 3] = np.round(pg_arr[:, :, 3].astype(np.float32) * 0.28).astype(np.uint8)
    pose_guide = _tighten(Image.fromarray(pg_arr, "RGBA"), fb_ox, fb_oy)

    ox0, oy0, ow, oh = 1040, 360, 920, 2020
    ov = Image.new("RGBA", (ow, oh), (0, 0, 0, 0))
    do = ImageDraw.Draw(ov)
    for (zx0, zy0, zx1, zy1), col in [
        ((1300, 390, 1700, 640), (0, 210, 255, 185)),
        ((1290, 600, 1710, 725), (255, 190, 0, 185)),
        ((1380, 760, 1620, 980), (0, 235, 140, 185)),
        ((1080, 1020, 1920, 1580), (255, 90, 180, 185)),
        ((1140, 1880, 1860, 2320), (170, 120, 255, 185)),
    ]:
        do.rectangle((zx0 - ox0, zy0 - oy0, zx1 - ox0, zy1 - oy0), outline=col, width=4)

    return {
        "Centerline": centerline,
        "PoseGuide": pose_guide,
        "OverlapAnnotations": _tighten(ov, ox0, oy0),
    }


def encode_layered_psd(
    manifest: dict[str, Any],
    all_layers: dict[str, CroppedLayer],
    merged_composite: Image.Image,
) -> bytes:
    groups_by_id = {g["id"]: g for g in manifest["groups"]}
    channel_order = (-1, 0, 1, 2)
    layer_records: list[bytes] = []
    channel_blobs: list[bytes] = []

    def emit_record(
        name: str,
        *,
        visible: bool = True,
        opacity: int = 255,
        blend_key: bytes = b"norm",
        cl: CroppedLayer | None = None,
        divider_type: int | None = None,
        section_blend: bytes | None = None,
    ) -> None:
        if cl is not None:
            left, top, right, bottom = cl.bbox
            bw, bh = right - left, bottom - top
            arr = np.ascontiguousarray(np.asarray(cl.image))
            planes = {
                -1: arr[:, :, 3].tobytes(),
                0: arr[:, :, 0].tobytes(),
                1: arr[:, :, 1].tobytes(),
                2: arr[:, :, 2].tobytes(),
            }
        else:
            left = top = right = bottom = bw = bh = 0
            planes = None

        encoded_channels: list[tuple[int, bytes]] = []
        for cid in channel_order:
            if bw > 0 and bh > 0 and planes is not None:
                blob = _encode_channel_rle(planes[cid], bw, bh)
            else:
                blob = struct.pack(">H", 0)
            encoded_channels.append((cid, blob))

        extra_parts = [
            struct.pack(">I", 0),
            struct.pack(">I", 0),
            _pascal_padded(name),
            _luni_block(name),
        ]
        if divider_type is not None:
            extra_parts.append(_lsct_block(divider_type, blend_key=section_blend))
        extra = b"".join(extra_parts)

        flags = 0 if visible else 0x02
        chan_header = b"".join(struct.pack(">hI", cid, len(blob)) for cid, blob in encoded_channels)
        record = (
            struct.pack(">iiiiH", top, left, bottom, right, len(encoded_channels))
            + chan_header
            + struct.pack(">4s4sBBBBI", b"8BIM", blend_key, opacity, 0, flags, 0, len(extra))
            + extra
        )
        layer_records.append(record)
        for _cid, blob in encoded_channels:
            channel_blobs.append(blob)

    for gid in GROUP_DRAW_ORDER:
        group = groups_by_id[gid]
        group_visible = bool(group.get("export", True))
        emit_record("</Layer group>", visible=True, divider_type=3)

        declared_ids = [lyr["id"] for lyr in group["layers"]]
        ordered_ids = LAYER_DRAW_ORDER_OVERRIDES.get(gid, declared_ids)
        assert set(ordered_ids) == set(declared_ids), f"Layer mismatch in {gid}"

        for lid in ordered_ids:
            opacity = 165 if gid == "00_Guides" else 255
            emit_record(lid, visible=True, opacity=opacity, cl=all_layers[lid])

        emit_record(
            gid,
            visible=group_visible,
            opacity=255,
            blend_key=b"pass",
            divider_type=1,
            section_blend=b"pass",
        )

    header = struct.pack(">4sH6sHIIHH", b"8BPS", 1, b"\x00" * 6, 4, CANVAS_H, CANVAS_W, 8, 3)
    layer_info_body = struct.pack(">h", -len(layer_records)) + b"".join(layer_records) + b"".join(channel_blobs)
    if len(layer_info_body) % 2:
        layer_info_body += b"\x00"
    lm_body = struct.pack(">I", len(layer_info_body)) + layer_info_body + struct.pack(">I", 0)
    layer_and_mask_section = struct.pack(">I", len(lm_body)) + lm_body

    comp_arr = np.ascontiguousarray(np.asarray(merged_composite))
    all_rle_rows: list[bytes] = []
    for ch_idx in (0, 1, 2, 3):
        plane = comp_arr[:, :, ch_idx]
        for y in range(CANVAS_H):
            all_rle_rows.append(_packbits_encode_row(plane[y].tobytes()))
    counts = b"".join(struct.pack(">H", len(r)) for r in all_rle_rows)
    merged_image_data = struct.pack(">H", 1) + counts + b"".join(all_rle_rows)

    return header + struct.pack(">I", 0) + struct.pack(">I", 0) + layer_and_mask_section + merged_image_data


def build_all_ai_layers(plates_dir: Path, manifest: dict[str, Any]) -> tuple[dict[str, CroppedLayer], Image.Image]:
    fb_rgba = extract_white_plate_rgba(
        plates_dir / "fullbody_front.png",
        min_bg_area=12,
        protect_boxes_src=[
            (462, 102, 530, 130),
            (482, 165, 510, 188),
            (480, 385, 515, 420),
        ],
    )
    hc_rgba = extract_white_plate_rgba(
        plates_dir / "head_closeup.png",
        min_bg_area=20,
        protect_boxes_src=[(250, 470, 600, 555), (395, 835, 452, 912)],
    )
    hfr_rgba = extract_white_plate_rgba(plates_dir / "hair_front_isolated.png", min_bg_area=8)

    fb_placed, fb_ox, fb_oy = place_plate_on_master(fb_rgba, src_cx=FB_CX, src_top_y=FB_TOP_SRC_Y, scale=FB_SCALE)
    hc_placed, hc_ox, hc_oy = place_plate_on_master(hc_rgba, src_cx=HC_CX, src_top_y=HC_TOP_SRC_Y, scale=HC_SCALE)
    hfr_placed, hfr_ox, hfr_oy = place_plate_on_master(hfr_rgba, src_cx=HC_CX, src_top_y=HC_TOP_SRC_Y, scale=HC_SCALE)

    placed_head, _placed_bust_4k, h_ox, h_oy, scalp_l, scalp_r = _extract_head_hairline_and_bust(
        plates_dir / "head_hairline_no_bangs.png",
        plates_dir / "face_bald_blank.png",
    )

    from anime_body_wardrobe_rig import (
        build_all_body_layers,
        _render_top as _render_mod_top,
        _render_bottom as _render_mod_bottom,
        _render_outerwear as _render_mod_outerwear,
        _render_legwear as _render_mod_legwear,
        _render_footwear as _render_mod_footwear,
    )

    all_layers: dict[str, CroppedLayer] = {}
    all_layers.update(_build_guide_group(fb_placed, fb_ox, fb_oy))

    back_hair, front_hair = _build_hair_groups(
        plates_dir / "back_hair_clean.png",
        hfr_placed,
        hfr_ox,
        hfr_oy,
        hc_placed,
    )
    front_hair["HairStray_Left"] = _merge_cropped(scalp_l, front_hair["HairStray_Left"])
    front_hair["HairStray_Right"] = _merge_cropped(scalp_r, front_hair["HairStray_Right"])
    all_layers.update(back_hair)

    raw_body_layers, bust_sub, _lingerie_sets = build_all_body_layers(plates_dir)
    build_all_ai_layers._last_bust_sub = bust_sub  # type: ignore[attr-defined]
    for lid, (bx, by, bim) in raw_body_layers.items():
        all_layers[lid] = _tighten(bim, bx, by)

    # Canonical PSD 09_Outfit & 10_LowerBody (zero ghost hands, zero baked hair, zero light-bg halo!)
    burg_mod = _render_mod_top("burgundy_offshoulder")
    top_burgundy = _merge_cropped(
        _tighten(burg_mod["torso"][2], burg_mod["torso"][0], burg_mod["torso"][1]),
        _merge_cropped(
            _tighten(burg_mod["armL"][2], burg_mod["armL"][0], burg_mod["armL"][1]),
            _tighten(burg_mod["armR"][2], burg_mod["armR"][0], burg_mod["armR"][1]),
        ),
    )

    choker_band_cut = cut_poly_from_placed(
        hc_placed, hc_ox, hc_oy,
        [(hcx(330), hcy(772)), (hcx(517), hcy(772)), (hcx(516), hcy(848)), (hcx(331), hcy(848))],
        feather=1.2,
    )
    cba = np.asarray(choker_band_cut.image).copy()
    cb_rf = cba[:, :, :3].astype(np.float32)
    cba[(cb_rf[:, :, 0] > 168) & (cb_rf[:, :, 1] > 110) & ((cb_rf[:, :, 0] - cb_rf[:, :, 2]) > 8), 3] = 0
    choker_band = _tighten(Image.fromarray(cba, "RGBA"), choker_band_cut.left, choker_band_cut.top)

    choker_ring_cut = cut_poly_from_placed(
        hc_placed, hc_ox, hc_oy,
        [(hcx(384), hcy(792)), (hcx(463), hcy(792)), (hcx(463), hcy(920)), (hcx(384), hcy(920))],
        feather=1.2,
    )
    cra = np.asarray(choker_ring_cut.image).copy()
    cr_rf = cra[:, :, :3].astype(np.float32)
    cra[(cr_rf[:, :, 0] > 168) & (cr_rf[:, :, 1] > 110) & ((cr_rf[:, :, 0] - cr_rf[:, :, 2]) > 8), 3] = 0
    choker_ring = _tighten(Image.fromarray(cra, "RGBA"), choker_ring_cut.left, choker_ring_cut.top)

    jkt = _render_mod_outerwear("biker_jacket")
    jl_x, jl_y, jl_im = jkt["lapelL"]
    jr_x, jr_y, jr_im = jkt["lapelR"]
    jl_arr = np.asarray(jl_im)
    jr_arr = np.asarray(jr_im)
    jl_mid = max(1, min(jl_arr.shape[0] - 1, 1480 - jl_y))
    jr_mid = max(1, min(jr_arr.shape[0] - 1, 1480 - jr_y))

    jb_im = Image.new("RGBA", (880, 460), (0, 0, 0, 0))
    djb = ImageDraw.Draw(jb_im)
    djb.polygon([(20, 40), (140, 40), (150, 420), (30, 420)], fill=(20, 16, 24, 225))
    djb.polygon([(740, 40), (860, 40), (850, 420), (730, 420)], fill=(20, 16, 24, 225))
    seams_im = Image.new("RGBA", (620, 520), (0, 0, 0, 0))
    dsm = ImageDraw.Draw(seams_im)
    dsm.line([(68, 40), (96, 480)], fill=(215, 220, 232, 210), width=4)
    dsm.line([(552, 40), (524, 480)], fill=(215, 220, 232, 210), width=4)
    hw_im = Image.new("RGBA", (660, 320), (0, 0, 0, 0))
    dhw = ImageDraw.Draw(hw_im)
    for hx, hy in [(44, 68), (86, 175), (616, 68), (574, 175)]:
        dhw.ellipse((hx - 8, hy - 8, hx + 8, hy + 8), fill=(228, 232, 242, 255), outline=(45, 45, 55, 255), width=2)

    outfit = {
        "Top_Burgundy": top_burgundy,
        "Jacket_Back": _tighten(jb_im, 1060, 1280),
        "Jacket_Lapel_L": _tighten(Image.fromarray(jl_arr[:jl_mid].copy(), "RGBA"), jl_x, jl_y),
        "Jacket_Lapel_R": _tighten(Image.fromarray(jr_arr[:jr_mid].copy(), "RGBA"), jr_x, jr_y),
        "Jacket_Panel_L": _tighten(Image.fromarray(jl_arr[max(0, jl_mid - 8):].copy(), "RGBA"), jl_x, jl_y + max(0, jl_mid - 8)),
        "Jacket_Panel_R": _tighten(Image.fromarray(jr_arr[max(0, jr_mid - 8):].copy(), "RGBA"), jr_x, jr_y + max(0, jr_mid - 8)),
        "Jacket_Sleeve_L": _tighten(jkt["armL"][2], jkt["armL"][0], jkt["armL"][1]),
        "Jacket_Sleeve_R": _tighten(jkt["armR"][2], jkt["armR"][0], jkt["armR"][1]),
        "Jacket_Seams": _tighten(seams_im, 1190, 1340),
        "Jacket_Hardware": _tighten(hw_im, 1170, 1220),
        "Choker_Band": choker_band,
        "Choker_Ring": choker_ring,
    }

    sk_x, sk_y, sk_im = _render_mod_bottom("pleated_miniskirt")["pelvis"]
    sk_arr = np.asarray(sk_im)
    skirt_back_im = Image.new("RGBA", (740, 260), (0, 0, 0, 0))
    ImageDraw.Draw(skirt_back_im).polygon([(40, 30), (700, 30), (720, 240), (20, 240)], fill=(18, 14, 22, 255))
    chain_im = Image.new("RGBA", (260, 150), (0, 0, 0, 0))
    ImageDraw.Draw(chain_im).line([(15, 20), (110, 118), (235, 16)], fill=(226, 230, 240, 255), width=5)
    straps_im = Image.new("RGBA", (290, 190), (0, 0, 0, 0))
    dst = ImageDraw.Draw(straps_im)
    dst.polygon([(12, 32), (274, 16), (272, 54), (14, 70)], fill=(24, 18, 24, 255))
    dst.ellipse((122, 92, 162, 132), outline=(222, 226, 236, 255), width=6)
    legs_mod = _render_mod_legwear("sheer_stockings_garter")
    boots_mod = _render_mod_footwear("gothic_boots")

    lower = {
        "Lower_Skirt_Front": _tighten(sk_im, sk_x, sk_y),
        "Lower_Skirt_Back": _tighten(skirt_back_im, 1130, 1980),
        "Lower_Belt": _tighten(Image.fromarray(sk_arr[: min(sk_arr.shape[0], 130), :].copy(), "RGBA"), sk_x, sk_y),
        "Lower_Chain": _tighten(chain_im, 1520, 1850),
        "Lower_Stocking_L": _tighten(legs_mod["legL"][2], legs_mod["legL"][0], legs_mod["legL"][1]),
        "Lower_Stocking_R": _tighten(legs_mod["legR"][2], legs_mod["legR"][0], legs_mod["legR"][1]),
        "Lower_Straps": _tighten(straps_im, 1205, 2200),
        "Lower_Boot_L": _tighten(boots_mod["footL"][2], boots_mod["footL"][0], boots_mod["footL"][1]),
        "Lower_Boot_R": _tighten(boots_mod["footR"][2], boots_mod["footR"][0], boots_mod["footR"][1]),
    }

    all_layers.update(outfit)
    all_layers.update(lower)
    all_layers.update(_build_face_group(placed_head, h_ox, h_oy))

    eye_l_cx, eye_l_cy = hcx(538), hcy(514)
    eye_r_cx, eye_r_cy = hcx(309), hcy(514)
    mouth_cx, mouth_cy = DST_CX, hcy(676)

    all_layers.update(_build_4k_eye_rig("EyeL", cx=eye_l_cx, cy=eye_l_cy, is_left=True, placed_head=placed_head, h_ox=h_ox, h_oy=h_oy))
    all_layers.update(_build_4k_eye_rig("EyeR", cx=eye_r_cx, cy=eye_r_cy, is_left=False, placed_head=placed_head, h_ox=h_ox, h_oy=h_oy))
    all_layers.update(_build_brows_rig())
    all_layers.update(_build_mouth_rig(mouth_cx, mouth_cy, placed_head, h_ox, h_oy))
    all_layers.update(front_hair)
    all_layers.update(_build_effects_group(plates_dir / "butterflies_fx.png"))

    del fb_placed, hc_placed, hfr_placed, placed_head, _placed_bust_4k

    groups_by_id = {g["id"]: g for g in manifest["groups"]}
    composite = Image.new("RGBA", (CANVAS_W, CANVAS_H), (0, 0, 0, 0))
    retracted_in_merged = {
        "EyeL_Lid_Upper",
        "EyeL_Lid_Lower",
        "EyeR_Lid_Upper",
        "EyeR_Lid_Lower",
        "Mouth_Cavity",
        "Mouth_Teeth",
        "Mouth_Tongue",
    }
    for gid in GROUP_DRAW_ORDER:
        group = groups_by_id[gid]
        if not group.get("export", True):
            continue
        ordered_ids = LAYER_DRAW_ORDER_OVERRIDES.get(gid, [lyr["id"] for lyr in group["layers"]])
        for lid in ordered_ids:
            if lid in retracted_in_merged:
                continue
            cl = all_layers[lid]
            composite.alpha_composite(cl.image, (cl.left, cl.top))

    return all_layers, composite


def export_web_rig_bundle(
    all_layers: dict[str, CroppedLayer],
    manifest: dict[str, Any],
    bundle_dir: Path,
    logical_scale: float = 0.50,
    head_tex_scale: float = 1.00,
    body_tex_scale: float = 0.72,
) -> None:
    layers_dir = bundle_dir / "layers"
    layers_dir.mkdir(parents=True, exist_ok=True)
    groups_by_id = {g["id"]: g for g in manifest["groups"]}

    entries: list[dict[str, Any]] = []
    for gid in GROUP_DRAW_ORDER:
        group = groups_by_id[gid]
        if not group.get("export", True):
            continue
        ordered_ids = LAYER_DRAW_ORDER_OVERRIDES.get(gid, [l["id"] for l in group["layers"]])
        for lid in ordered_ids:
            cl = all_layers[lid]
            lw = max(1.0, round(cl.image.width * logical_scale, 2))
            lh = max(1.0, round(cl.image.height * logical_scale, 2))
            lx = round(cl.left * logical_scale, 2)
            ly = round(cl.top * logical_scale, 2)

            tex_s = head_tex_scale if (gid in HIDPI_HEAD_GROUPS or lid in HIDPI_EXTRA_LAYERS) else body_tex_scale
            tw = max(1, int(round(cl.image.width * tex_s)))
            th = max(1, int(round(cl.image.height * tex_s)))
            tex = _resize_rgba_premultiplied(cl.image, tw, th)
            rel_name = f"{lid}.png"
            tex.save(layers_dir / rel_name, optimize=True)
            entries.append(
                {
                    "id": lid,
                    "group": gid,
                    "x": lx,
                    "y": ly,
                    "w": lw,
                    "h": lh,
                    "texW": tw,
                    "texH": th,
                    "file": f"layers/{rel_name}",
                }
            )

    bundle_meta = {
        "canvas": {
            "width": int(round(CANVAS_W * logical_scale)),
            "height": int(round(CANVAS_H * logical_scale)),
            "sourceWidth": CANVAS_W,
            "sourceHeight": CANVAS_H,
            "scale": logical_scale,
        },
        "pivots": {
            "head": [round(DST_CX * logical_scale, 2), round(hcy(755) * logical_scale, 2)],
            "body": [round(DST_CX * logical_scale, 2), round(fby(375) * logical_scale, 2)],
            "eyeL": [round(hcx(538) * logical_scale, 2), round(hcy(514) * logical_scale, 2)],
            "eyeR": [round(hcx(309) * logical_scale, 2), round(hcy(514) * logical_scale, 2)],
            "mouth": [round(DST_CX * logical_scale, 2), round(hcy(676) * logical_scale, 2)],
        },
        "layers": entries,
    }
    (bundle_dir / "rig_bundle.json").write_text(json.dumps(bundle_meta, indent=2), encoding="utf-8")


def main() -> int:
    root = Path(__file__).resolve().parents[1]
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--plates-dir", type=Path, default=root / "artwork/source/plates")
    parser.add_argument("--manifest", type=Path, default=root / "artwork/layer_manifest.json")
    parser.add_argument("--output", type=Path, default=root / "artwork/source/ai_fullbody.psd")
    parser.add_argument("--export-preview-dir", type=Path)
    parser.add_argument("--export-web-bundle", type=Path)
    args = parser.parse_args()

    manifest = json.loads(args.manifest.read_text(encoding="utf-8"))
    all_layers, composite = build_all_ai_layers(args.plates_dir, manifest)

    psd_bytes = encode_layered_psd(manifest, all_layers, composite)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_bytes(psd_bytes)
    print(
        f"Built {args.output}: {CANVAS_W}x{CANVAS_H} px, "
        f"{len(manifest['groups'])} groups, {len(all_layers)} layers, "
        f"{len(psd_bytes) / (1024 * 1024):.2f} MB."
    )

    if args.export_preview_dir is not None:
        pdir = args.export_preview_dir
        pdir.mkdir(parents=True, exist_ok=True)
        groups_by_id = {g["id"]: g for g in manifest["groups"]}
        skip_retracted = {
            "EyeL_Lid_Upper",
            "EyeL_Lid_Lower",
            "EyeR_Lid_Upper",
            "EyeR_Lid_Lower",
            "Mouth_Cavity",
            "Mouth_Teeth",
            "Mouth_Tongue",
        }

        def render_filtered(pred) -> Image.Image:
            im = Image.new("RGBA", (CANVAS_W, CANVAS_H), (14, 10, 22, 255))
            for gid in GROUP_DRAW_ORDER:
                group = groups_by_id[gid]
                if not group.get("export", True):
                    continue
                for lid in LAYER_DRAW_ORDER_OVERRIDES.get(gid, [l["id"] for l in group["layers"]]):
                    if lid in skip_retracted or not pred(gid, lid):
                        continue
                    cl = all_layers[lid]
                    im.alpha_composite(cl.image, (cl.left, cl.top))
            return im

        full_im = render_filtered(lambda _g, _l: True)
        full_im.resize((960, 1600), Image.Resampling.LANCZOS).save(pdir / "01_full_composite.png")
        full_im.crop((960, 200, 2040, 1520)).save(pdir / "02_portrait_closeup.png")

        body_only = render_filtered(
            lambda g, _l: g in {"02_Body", "03_Face", "04_Eyes_L", "05_Eyes_R", "06_Brows", "07_Mouth"}
        )
        body_only.resize((960, 1600), Image.Resampling.LANCZOS).save(pdir / "03_body_base_only.png")

        no_jkt = render_filtered(lambda _g, l: not l.startswith("Jacket_"))
        no_jkt.resize((960, 1600), Image.Resampling.LANCZOS).save(pdir / "04_hide_jacket.png")

        no_bangs = render_filtered(lambda _g, l: not l.startswith("Bangs_") and l != "Face_Shadow")
        no_bangs.crop((960, 200, 2040, 1320)).save(pdir / "05_hide_bangs.png")

    if args.export_web_bundle is not None:
        del psd_bytes, composite
        import gc; gc.collect()
        export_web_rig_bundle(all_layers, manifest, args.export_web_bundle)
        del all_layers
        gc.collect()
        from anime_body_wardrobe_rig import export_modular_wardrobe_bundle
        from prepare_offline_bundles import build_static_model_bundle

        bust_sub = getattr(build_all_ai_layers, "_last_bust_sub", None)
        if bust_sub is not None:
            export_modular_wardrobe_bundle(args.export_web_bundle, bust_sub)
        model_bundle = build_static_model_bundle(root)
        (args.export_web_bundle / "model_bundle.json").write_text(
            json.dumps(model_bundle, indent=2) + "\n", encoding="utf-8"
        )
        print(f"Exported HiDPI web rig + modular wardrobe bundle to {args.export_web_bundle}")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
