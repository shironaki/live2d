#!/usr/bin/env python3
"""Build Ai's 3000x5000 8-bit RGB 12-group / 92-layer Live2D PSD from reference art.

v2 visual polish:
- Zero matte speckles or trapped hair-loop checkerboard pockets (connected-component
  filtering + tight anatomical core mask + RGB edge decontamination).
- Seamless eyelid & lip skin masks sampled from exact Face_Base gradient with
  premultiplied alpha feathering (zero dark border or rectangular patch).
- Mirror-symmetric 2x-supersampled EyeL/EyeR almond geometry with consistent
  top-left specular catchlights.
-Jacket_Back restricted behind shoulder/sleeve seams (never occluding midriff,
  belt, chain, or pleated skirt); hidden limb/stocking/hair underlays contoured
  strictly inside outer silhouettes.
- Right-thigh garter straps curved & alpha-clipped cleanly to Lower_Stocking_R.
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
SCALE = 2.84
SRC_PIVOT_X = 526.0
DST_CENTER_X = 1500
DST_TOP_Y = 280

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


def sx(x: float) -> int:
    return int(round(DST_CENTER_X + (x - SRC_PIVOT_X) * SCALE))


def sy(y: float) -> int:
    return int(round(DST_TOP_Y + y * SCALE))


def _blur_rgba_premultiplied(im: Image.Image, radius: float) -> Image.Image:
    """Blur an RGBA image in premultiplied space so transparent (0,0,0,0) never darkens edges!"""
    if radius <= 0:
        return im
    arr = np.asarray(im, dtype=np.float32)
    a = arr[:, :, 3:4] / 255.0
    pre = np.round(np.clip(arr[:, :, :3] * a, 0.0, 255.0)).astype(np.uint8)
    a_u8 = np.round(arr[:, :, 3]).astype(np.uint8)
    pre_b = np.asarray(Image.fromarray(pre, "RGB").filter(ImageFilter.GaussianBlur(radius=radius)), dtype=np.float32)
    a_b = np.asarray(Image.fromarray(a_u8, "L").filter(ImageFilter.GaussianBlur(radius=radius)), dtype=np.float32)[:, :, None] / 255.0
    rgb = np.where(a_b > 1e-3, np.clip(pre_b / np.maximum(a_b, 1e-3), 0.0, 255.0), 0.0)
    out = np.zeros_like(arr, dtype=np.uint8)
    out[:, :, :3] = np.round(rgb).astype(np.uint8)
    out[:, :, 3] = np.round(a_b[:, :, 0] * 255.0).astype(np.uint8)
    return Image.fromarray(out, "RGBA")


def _tighten(im: Image.Image, ox: int = 0, oy: int = 0) -> CroppedLayer:
    arr = np.asarray(im)
    ys, xs = np.where(arr[:, :, 3] > 2)
    if len(xs) == 0:
        return CroppedLayer(0, 0, Image.new("RGBA", (1, 1), (0, 0, 0, 0)))
    bx0, bx1 = int(xs.min()), int(xs.max()) + 1
    by0, by1 = int(ys.min()), int(ys.max()) + 1
    x0 = max(0, ox + bx0)
    y0 = max(0, oy + by0)
    x1 = min(CANVAS_W, ox + bx1)
    y1 = min(CANVAS_H, oy + by1)
    sub = im.crop((x0 - ox, y0 - oy, x1 - ox, y1 - oy))
    return CroppedLayer(x0, y0, sub)


def _merge_cropped(base: CroppedLayer, over: CroppedLayer) -> CroppedLayer:
    x0 = min(base.left, over.left)
    y0 = min(base.top, over.top)
    x1 = max(base.right, over.right)
    y1 = max(base.bottom, over.bottom)
    buf = Image.new("RGBA", (x1 - x0, y1 - y0), (0, 0, 0, 0))
    buf.alpha_composite(base.image, (base.left - x0, base.top - y0))
    buf.alpha_composite(over.image, (over.left - x0, over.top - y0))
    return _tighten(buf, x0, y0)


def _face_skin_rgb_field(x0: int, y0: int, w: int, h: int) -> np.ndarray:
    """Deterministic porcelain skin + soft cheek blush field shared by Face_Base, Eyelids, and Lip masks!"""
    yy, xx = np.meshgrid(
        np.arange(y0, y0 + h, dtype=np.float32),
        np.arange(x0, x0 + w, dtype=np.float32),
        indexing="ij",
    )
    edge_dist = np.sqrt(((xx - 1500.0) / 178.0) ** 2 + ((yy - 648.0) / 215.0) ** 2)
    edge_warm = np.clip((edge_dist - 0.56) / 0.46, 0.0, 1.0)
    rgb = (
        np.array([254.0, 226.0, 222.0]) * (1.0 - edge_warm[:, :, None])
        + np.array([247.0, 198.0, 200.0]) * edge_warm[:, :, None]
    )
    return rgb


def extract_clean_foreground(concept_rgb: np.ndarray) -> np.ndarray:
    """Remove baked 8x8 checkerboard, trapped hair-loop pockets, and stray background speckles."""
    h, w, _ = concept_rgb.shape
    c = concept_rgb.astype(np.float32)

    tile = np.zeros((16, 16, 3), dtype=np.float32)
    for py in range(16):
        for px in range(16):
            samples_left = c[py::16, px : 150 : 16, :]
            samples_right = c[py::16, (w - 150) + ((px - (w - 150)) % 16) : w : 16, :]
            all_s = np.concatenate([samples_left.reshape(-1, 3), samples_right.reshape(-1, 3)], axis=0)
            tile[py, px] = np.median(all_s, axis=0)

    yy, xx = np.meshgrid(np.arange(h), np.arange(w), indexing="ij")
    bg = tile[yy % 16, xx % 16]

    diff = np.abs(c - bg).max(axis=2)
    sat = c.max(axis=2) - c.min(axis=2)
    lum = c.mean(axis=2)

    # Tight core anatomy + hardware mask (protects eyes, skin, silver buckles, chain, boots; NEVER covers hair loops!)
    core_img = Image.new("L", (w, h), 0)
    cd = ImageDraw.Draw(core_img)
    cd.polygon(
        [
            (470, 80), (580, 80),      # face interior
            (570, 225), (654, 244),    # left shoulder
            (656, 320), (690, 405),    # jacket upper
            (678, 648), (628, 668),    # skirt right
            (606, 860), (608, 1522),   # right-side leg & boot
            (424, 1522), (438, 860),   # left-side boot & leg
            (416, 668), (368, 648),    # skirt left (tight so hair-loop pockets at x=360..412 are stripped!)
            (354, 405), (392, 320),    # jacket left
            (395, 244), (482, 225),    # right shoulder
        ],
        fill=255,
    )
    # Protect hands tightly
    cd.polygon([(270, 704), (326, 706), (328, 774), (272, 774)], fill=255)
    cd.polygon([(716, 706), (772, 708), (774, 778), (716, 778)], fill=255)
    core_body = np.asarray(core_img) > 0

    # Generous background criterion outside core_body so JPEG/checkerboard tile boundaries never survive as dots!
    is_bg_like = ((diff < 36.0) & (sat < 18.0) & (lum > 188.0)) | ((~core_body) & (sat < 15.0) & (lum > 192.0))

    seeds = np.zeros((h, w), dtype=bool)
    seeds[0, :] = True
    seeds[-1, :] = True
    seeds[:, 0] = True
    seeds[:, -1] = True
    exterior_bg = ndimage.binary_propagation(seeds, mask=is_bg_like, structure=np.ones((3, 3), bool))

    # Any bright neutral gray/white pixel outside core_body (trapped inside hair loops or between ankles!) is background
    between_legs = (yy > 880) & (yy < 1530) & (xx > 502) & (xx < 536) & (sat < 16.0) & (lum > 190.0)
    trapped_pockets = (~core_body) & (sat < 16.0) & (lum > 190.0)
    bg_mask = exterior_bg | trapped_pockets | between_legs

    # Remove tiny isolated foreground dust islands (< 80 pixels) in background!
    fg_prelim = ~bg_mask
    labeled, num_comp = ndimage.label(fg_prelim)
    if num_comp > 0:
        counts = np.bincount(labeled.ravel())
        tiny_labels = np.where(counts < 80)[0]
        tiny_mask = np.isin(labeled, tiny_labels) & (labeled > 0)
        bg_mask = bg_mask | tiny_mask

    # Smooth 2px boundary unmixing
    transition = ndimage.binary_dilation(bg_mask, iterations=2) & (~core_body | bg_mask)
    bg_min = bg.min(axis=2)
    c_min = c.min(axis=2)
    alpha_dark = (bg_min - c_min) / np.maximum(bg_min - 22.0, 1.0)
    alpha_sat = sat / 48.0
    alpha_est = np.clip(np.maximum(alpha_dark, alpha_sat), 0.0, 1.0)
    alpha_est = np.clip((alpha_est - 0.24) / 0.76, 0.0, 1.0)

    alpha = np.ones((h, w), dtype=np.float32)
    alpha[transition] = alpha_est[transition]
    alpha[bg_mask] = 0.0
    # Soft anti-aliased alpha without bringing back background dots
    alpha = ndimage.gaussian_filter(alpha, sigma=0.55)
    alpha[bg_mask] = 0.0

    # Decontaminate edge RGB against checkerboard AND clamp bright gray fringe on dark hair edges
    safe_a = np.maximum(alpha[:, :, None], 0.25)
    fg_rgb = np.where(
        alpha[:, :, None] < 0.99,
        np.clip((c - (1.0 - alpha[:, :, None]) * bg) / safe_a, 0.0, 255.0),
        c,
    )
    # On semi-transparent hair pixels outside core_body, prevent residual neutral light-gray halo
    semi_hair = (~core_body) & (alpha > 0.0) & (alpha < 0.85) & (sat < 25.0)
    fg_rgb[semi_hair] = np.minimum(fg_rgb[semi_hair], np.array([48.0, 22.0, 34.0]))

    out = np.zeros((h, w, 4), dtype=np.uint8)
    out[:, :, :3] = np.round(fg_rgb).astype(np.uint8)
    out[:, :, 3] = np.round(alpha * 255.0).astype(np.uint8)
    return out


def level_head_pose(rgba_src: np.ndarray) -> np.ndarray:
    h, w, _ = rgba_src.shape
    yy, xx = np.meshgrid(np.arange(h, dtype=np.float32), np.arange(w, dtype=np.float32), indexing="ij")

    piv_x, piv_y = 524.0, 200.0
    er = np.sqrt(((xx - 520.0) / 96.0) ** 2 + ((yy - 108.0) / 98.0) ** 2)
    t = np.clip((er - 0.92) / (1.55 - 0.92), 0.0, 1.0)
    weight = 0.5 * (1.0 + np.cos(np.pi * t)) * np.clip((224.0 - yy) / 26.0, 0.0, 1.0)

    theta = -math.radians(14.2) * weight
    cos_t = np.cos(theta)
    sin_t = np.sin(theta)
    dx = xx - piv_x
    dy = yy - piv_y
    src_x = piv_x + dx * cos_t - dy * sin_t
    src_y = piv_y + dx * sin_t + dy * cos_t

    f = rgba_src.astype(np.float32)
    a = f[:, :, 3:4] / 255.0
    pre = np.concatenate([f[:, :, :3] * a, a * 255.0], axis=2)

    warped = np.zeros_like(pre)
    for ch in range(4):
        warped[:, :, ch] = ndimage.map_coordinates(pre[:, :, ch], [src_y, src_x], order=1, mode="constant", cval=0.0)

    wa = np.clip(warped[:, :, 3:4] / 255.0, 0.0, 1.0)
    rgb = np.where(wa > 1e-3, np.clip(warped[:, :, :3] / np.maximum(wa, 1e-3), 0.0, 255.0), 0.0)
    out = np.zeros_like(rgba_src)
    out[:, :, :3] = np.round(rgb).astype(np.uint8)
    out[:, :, 3] = np.round(wa[:, :, 0] * 255.0).astype(np.uint8)
    return out


def upscale_to_master_array(leveled_rgba: np.ndarray) -> np.ndarray:
    h, w, _ = leveled_rgba.shape
    f = leveled_rgba.astype(np.float32)
    a = f[:, :, 3:4] / 255.0
    pre_rgb = np.round(np.clip(f[:, :, :3] * a, 0, 255)).astype(np.uint8)

    new_w = int(round(w * SCALE))
    new_h = int(round(h * SCALE))
    rgb_up = Image.fromarray(pre_rgb, "RGB").resize((new_w, new_h), Image.Resampling.LANCZOS)
    a_up = Image.fromarray(leveled_rgba[:, :, 3], "L").resize((new_w, new_h), Image.Resampling.LANCZOS)

    rgb_arr = np.asarray(rgb_up, dtype=np.float32)
    a_arr = np.asarray(a_up, dtype=np.float32)[:, :, None] / 255.0
    unpre = np.where(a_arr > 0.02, np.clip(rgb_arr / np.maximum(a_arr, 0.02), 0.0, 255.0), 0.0)

    sharp_pil = Image.fromarray(np.round(unpre).astype(np.uint8), "RGB").filter(
        ImageFilter.UnsharpMask(radius=1.5, percent=75, threshold=3)
    )
    rgba_up = Image.merge("RGBA", (*sharp_pil.split(), a_up))

    master = Image.new("RGBA", (CANVAS_W, CANVAS_H), (0, 0, 0, 0))
    paste_x = int(round(DST_CENTER_X - SRC_PIVOT_X * SCALE))
    master.alpha_composite(rgba_up, (paste_x, DST_TOP_Y))
    return np.asarray(master)


def _cut_poly(
    master_arr: np.ndarray,
    pts_src: list[tuple[float, float]],
    *,
    feather: float = 0.0,
    already_dst: bool = False,
    exclude_polys_src: list[list[tuple[float, float]]] | None = None,
) -> CroppedLayer:
    pts = [(int(round(x)), int(round(y))) if already_dst else (sx(x), sy(y)) for x, y in pts_src]
    pad = int(math.ceil(feather * 3.0)) + 4
    x0 = max(0, min(p[0] for p in pts) - pad)
    y0 = max(0, min(p[1] for p in pts) - pad)
    x1 = min(CANVAS_W, max(p[0] for p in pts) + pad)
    y1 = min(CANVAS_H, max(p[1] for p in pts) + pad)
    if x1 <= x0 or y1 <= y0:
        return CroppedLayer(0, 0, Image.new("RGBA", (1, 1), (0, 0, 0, 0)))

    mask = Image.new("L", (x1 - x0, y1 - y0), 0)
    md = ImageDraw.Draw(mask)
    md.polygon([(px - x0, py - y0) for px, py in pts], fill=255)
    if exclude_polys_src:
        for ex in exclude_polys_src:
            md.polygon([(sx(px) - x0, sy(py) - y0) for px, py in ex], fill=0)
    if feather > 0:
        mask = mask.filter(ImageFilter.GaussianBlur(radius=feather))

    m = np.asarray(mask, dtype=np.float32) / 255.0
    sub = master_arr[y0:y1, x0:x1].copy()
    sub[:, :, 3] = np.round(sub[:, :, 3].astype(np.float32) * m).astype(np.uint8)
    return _tighten(Image.fromarray(sub, "RGBA"), x0, y0)


def _local_poly_layer(
    pts_dst: list[tuple[float, float]],
    fill: tuple[int, int, int, int],
    *,
    blur: float = 1.5,
) -> CroppedLayer:
    pad = int(math.ceil(blur * 3.0)) + 6
    x0 = max(0, int(min(p[0] for p in pts_dst)) - pad)
    y0 = max(0, int(min(p[1] for p in pts_dst)) - pad)
    x1 = min(CANVAS_W, int(max(p[0] for p in pts_dst)) + pad)
    y1 = min(CANVAS_H, int(max(p[1] for p in pts_dst)) + pad)
    im = Image.new("RGBA", (x1 - x0, y1 - y0), (fill[0], fill[1], fill[2], 0))
    ImageDraw.Draw(im).polygon([(p[0] - x0, p[1] - y0) for p in pts_dst], fill=fill)
    return _tighten(_blur_rgba_premultiplied(im, blur), x0, y0)


def _limb_tube(
    p0: tuple[int, int],
    p1: tuple[int, int],
    r0: int,
    r1: int,
    col: tuple[int, int, int, int],
) -> CroppedLayer:
    pad = max(r0, r1) + 12
    x0 = max(0, min(p0[0], p1[0]) - pad)
    y0 = max(0, min(p0[1], p1[1]) - pad)
    x1 = min(CANVAS_W, max(p0[0], p1[0]) + pad)
    y1 = min(CANVAS_H, max(p0[1], p1[1]) + pad)
    im = Image.new("RGBA", (x1 - x0, y1 - y0), (col[0], col[1], col[2], 0))
    d = ImageDraw.Draw(im)
    q0 = (p0[0] - x0, p0[1] - y0)
    q1 = (p1[0] - x0, p1[1] - y0)
    vx, vy = q1[0] - q0[0], q1[1] - q0[1]
    ln = max(1.0, math.hypot(vx, vy))
    nx, ny = -vy / ln, vx / ln
    d.polygon(
        [
            (q0[0] + nx * r0, q0[1] + ny * r0),
            (q0[0] - nx * r0, q0[1] - ny * r0),
            (q1[0] - nx * r1, q1[1] - ny * r1),
            (q1[0] + nx * r1, q1[1] + ny * r1),
        ],
        fill=col,
    )
    d.ellipse((q0[0] - r0, q0[1] - r0, q0[0] + r0, q0[1] + r0), fill=col)
    d.ellipse((q1[0] - r1, q1[1] - r1, q1[0] + r1, q1[1] + r1), fill=col)
    return _tighten(_blur_rgba_premultiplied(im, 1.5), x0, y0)


def _inpaint_rgba_mask(arr: np.ndarray, bad_mask: np.ndarray, sigma: float = 9.0) -> np.ndarray:
    """Smoothly inpaint masked RGB pixels from valid surrounding pixels via normalized Gaussian convolution."""
    out = arr.copy()
    valid = ((~bad_mask) & (arr[:, :, 3] > 25)).astype(np.float32)
    denom = ndimage.gaussian_filter(valid, sigma=sigma)
    denom_safe = np.maximum(denom, 1e-4)
    for ch in range(3):
        num = ndimage.gaussian_filter(arr[:, :, ch].astype(np.float32) * valid, sigma=sigma)
        filled = np.clip(num / denom_safe, 0.0, 255.0)
        out[:, :, ch] = np.where(bad_mask, np.round(filled).astype(np.uint8), out[:, :, ch])
    return out


def _make_skin_mask_from_alpha(
    ox: int,
    oy: int,
    alpha_u8: Image.Image,
    *,
    ellipse_rx: float,
    ellipse_ry: float,
    cy_frac: float = 0.5,
    extra_rgba: Image.Image | None = None,
) -> CroppedLayer:
    """Fill an eyelid or lip mask with the EXACT Face_Base skin RGB field + compact elliptical outer fade!"""
    w, h = alpha_u8.size
    a = np.asarray(alpha_u8, dtype=np.float32) / 255.0
    yy, xx = np.meshgrid(np.arange(h, dtype=np.float32), np.arange(w, dtype=np.float32), indexing="ij")
    er = np.sqrt(((xx - w * 0.5) / ellipse_rx) ** 2 + ((yy - h * cy_frac) / ellipse_ry) ** 2)
    radial_fade = np.clip((1.0 - er) / 0.25, 0.0, 1.0)
    a = a * radial_fade
    skin_rgb = _face_skin_rgb_field(ox, oy, w, h)
    arr = np.zeros((h, w, 4), dtype=np.uint8)
    arr[:, :, :3] = np.round(skin_rgb).astype(np.uint8)
    arr[:, :, 3] = np.round(np.clip(a, 0.0, 1.0) * 255.0).astype(np.uint8)
    base = Image.fromarray(arr, "RGBA")
    if extra_rgba is not None:
        base.alpha_composite(extra_rgba)
    return _tighten(base, ox, oy)


def _draw_eye_rig(prefix: str, cx: int, cy: int, is_left: bool) -> dict[str, CroppedLayer]:
    """Build mirror-clean 9-layer anime eye rig in canonical EyeL coordinates, mirroring horizontally for EyeR."""
    ss = 2
    bw, bh = 210, 150
    sw, sh = bw * ss, bh * ss
    ox, oy = cx - bw // 2, cy - bh // 2
    scx, scy = sw // 2, sh // 2

    def maybe_mirror(im_ss: Image.Image, mirror_it: bool = True) -> Image.Image:
        down = im_ss.resize((bw, bh), Image.Resampling.LANCZOS)
        if not is_left and mirror_it:
            down = ImageOps.mirror(down)
        return down

    # Canonical EyeL (viewer's right: inner tear duct on left x<scx, outer winged corner on right x>scx)
    almond = [
        (scx - 86, scy + 8),
        (scx - 62, scy - 30),
        (scx - 10, scy - 42),
        (scx + 46, scy - 38),
        (scx + 92, scy - 10),
        (scx + 68, scy + 26),
        (scx + 14, scy + 40),
        (scx - 46, scy + 34),
    ]
    sclera_mask = Image.new("L", (sw, sh), 0)
    ImageDraw.Draw(sclera_mask).polygon(almond, fill=255)
    sclera_mask = sclera_mask.filter(ImageFilter.GaussianBlur(radius=3.0))
    sm_arr = np.asarray(sclera_mask, dtype=np.float32) / 255.0

    yy, xx = np.meshgrid(np.arange(sh, dtype=np.float32), np.arange(sw, dtype=np.float32), indexing="ij")
    blend = np.clip(((yy - (scy - 42)) / 82.0) * 1.45, 0.0, 1.0)[:, :, None]
    sc_rgb = np.zeros((sh, sw, 4), dtype=np.uint8)
    sc_rgb[:, :, :3] = np.round(
        np.array([204.0, 184.0, 202.0]) * (1.0 - blend) + np.array([253.0, 248.0, 250.0]) * blend
    ).astype(np.uint8)
    sc_rgb[:, :, 3] = np.round(np.clip((sm_arr - 0.14) / 0.86, 0.0, 1.0) * 255.0).astype(np.uint8)

    # Iris (centered slightly inward for focused gaze)
    icx, icy = scx - 4, scy - 2
    dx, dy = (xx - icx) / 48.0, (yy - icy) / 46.0
    r = np.sqrt(dx * dx + dy * dy)
    iris_alpha = np.clip((1.0 - r) * 18.0, 0.0, 1.0) * np.clip((sm_arr - 0.12) / 0.88, 0.0, 1.0)
    v_grad = np.clip((dy + 0.9) / 1.8, 0.0, 1.0)
    rays = 0.5 + 0.5 * np.sin(np.arctan2(dy, dx) * 22.0) * np.exp(-((r - 0.62) / 0.24) ** 2)
    c_top, c_mid, c_bot = np.array([56.0, 6.0, 24.0]), np.array([186.0, 16.0, 58.0]), np.array([254.0, 74.0, 118.0])
    iris_col = np.where(
        v_grad[:, :, None] < 0.52,
        c_top + (c_mid - c_top) * (v_grad[:, :, None] / 0.52),
        c_mid + (c_bot - c_mid) * ((v_grad[:, :, None] - 0.52) / 0.48),
    )
    crescent = np.exp(-((r - 0.68) / 0.14) ** 2) * np.clip((dy - 0.04) / 0.7, 0.0, 1.0)
    iris_col = iris_col + crescent[:, :, None] * np.array([46.0, 60.0, 64.0]) + (rays[:, :, None] - 0.5) * 20.0 * np.clip(v_grad[:, :, None], 0.2, 1.0)
    limbal = np.clip((r - 0.80) / 0.18, 0.0, 1.0)
    iris_col = iris_col * (1.0 - 0.82 * limbal[:, :, None]) + np.array([42.0, 4.0, 18.0]) * (0.82 * limbal[:, :, None])
    ir_arr = np.zeros((sh, sw, 4), dtype=np.uint8)
    ir_arr[:, :, :3] = np.round(np.clip(iris_col, 0.0, 255.0)).astype(np.uint8)
    ir_arr[:, :, 3] = np.round(iris_alpha * 255.0).astype(np.uint8)

    # Pupil
    pr = np.sqrt(((xx - icx) / 18.0) ** 2 + ((yy - (icy - 2)) / 22.0) ** 2)
    p_core = np.clip((1.0 - pr) * 8.0, 0.0, 1.0)
    p_alpha = np.clip(np.maximum(p_core, np.exp(-(pr ** 2) * 1.1) * 0.45), 0.0, 1.0) * iris_alpha
    pu_arr = np.zeros((sh, sw, 4), dtype=np.uint8)
    pu_arr[:, :, :3] = np.round(
        np.clip(np.array([24.0, 3.0, 12.0]) * p_core[:, :, None] + np.array([92.0, 8.0, 32.0]) * (1.0 - p_core[:, :, None]), 0, 255)
    ).astype(np.uint8)
    pu_arr[:, :, 3] = np.round(p_alpha * 255.0).astype(np.uint8)

    # Highlights (consistent upper-left light direction on BOTH eyes — do NOT mirror!)
    h_icx = (sw - icx) if not is_left else icx
    hl1 = Image.new("RGBA", (sw, sh), (255, 255, 255, 0))
    ImageDraw.Draw(hl1).ellipse((h_icx - 32, icy - 28, h_icx - 4, icy - 6), fill=(255, 255, 255, 248))
    hl1 = _blur_rgba_premultiplied(hl1, 1.0)

    hl2 = Image.new("RGBA", (sw, sh), (255, 240, 246, 0))
    dh2 = ImageDraw.Draw(hl2)
    dh2.ellipse((h_icx + 12, icy + 10, h_icx + 26, icy + 24), fill=(255, 245, 248, 232))
    dh2.ellipse((h_icx - 6, icy + 20, h_icx + 6, icy + 28), fill=(255, 195, 215, 180))
    hl2 = _blur_rgba_premultiplied(hl2, 0.9)

    # Upper & Lower Eyelid alpha masks (filled with exact Face_Base skin field!)
    lid_up_a = Image.new("L", (sw, sh), 0)
    ImageDraw.Draw(lid_up_a).polygon(
        [
            (10, 8), (sw - 10, 8), (sw - 10, scy - 8),
            (scx + 92, scy - 10), (scx + 46, scy - 38),
            (scx - 10, scy - 42), (scx - 62, scy - 30),
            (scx - 88, scy + 8), (10, scy + 8),
        ],
        fill=255,
    )
    lid_up_a = lid_up_a.filter(ImageFilter.GaussianBlur(radius=1.2)).resize((bw, bh), Image.Resampling.LANCZOS)
    if not is_left:
        lid_up_a = ImageOps.mirror(lid_up_a)

    crease_ss = Image.new("RGBA", (sw, sh), (172, 104, 116, 0))
    ImageDraw.Draw(crease_ss).line(
        [(scx - 54, scy - 48), (scx - 10, scy - 58), (scx + 44, scy - 54), (scx + 78, scy - 36)],
        fill=(172, 104, 116, 135),
        width=4,
    )
    crease_down = maybe_mirror(_blur_rgba_premultiplied(crease_ss, 1.0), mirror_it=True)
    lid_up_cl = _make_skin_mask_from_alpha(ox, oy, lid_up_a, ellipse_rx=70.0, ellipse_ry=66.0, cy_frac=0.30, extra_rgba=crease_down)

    lid_lo_a = Image.new("L", (sw, sh), 0)
    ImageDraw.Draw(lid_lo_a).polygon(
        [
            (10, sh - 8), (sw - 10, sh - 8), (sw - 10, scy + 18),
            (scx + 68, scy + 26), (scx + 14, scy + 40),
            (scx - 46, scy + 34), (scx - 86, scy + 10), (10, scy + 12),
        ],
        fill=255,
    )
    lid_lo_a = lid_lo_a.filter(ImageFilter.GaussianBlur(radius=1.2)).resize((bw, bh), Image.Resampling.LANCZOS)
    if not is_left:
        lid_lo_a = ImageOps.mirror(lid_lo_a)
    lid_lo_cl = _make_skin_mask_from_alpha(ox, oy, lid_lo_a, ellipse_rx=66.0, ellipse_ry=52.0, cy_frac=0.68)

    # Upper & Lower Eyelashes (premultiplied blur so dark plum lash color stays crisp!)
    lash_up = Image.new("RGBA", (sw, sh), (22, 6, 14, 0))
    dlshu = ImageDraw.Draw(lash_up)
    dlshu.polygon(
        [
            (scx - 90, scy + 10), (scx - 66, scy - 34),
            (scx - 12, scy - 50), (scx + 50, scy - 46),
            (scx + 98, scy - 18), (scx + 120, scy - 28),
            (scx + 92, scy - 2), (scx + 44, scy - 32),
            (scx - 12, scy - 36), (scx - 60, scy - 24),
        ],
        fill=(22, 6, 14, 255),
    )
    for k, (sx0, sy0, dx0, dy0) in enumerate([(58, -41, 16, -15), (78, -30, 20, -13), (90, -16, 20, -5)]):
        dlshu.polygon(
            [(scx + sx0, scy + sy0), (scx + sx0 + dx0, scy + sy0 + dy0), (scx + sx0 + 8, scy + sy0 + 5)],
            fill=(24, 6, 14, 245 - k * 15),
        )
    lash_up = _blur_rgba_premultiplied(lash_up, 0.8)

    lash_lo = Image.new("RGBA", (sw, sh), (64, 18, 32, 0))
    dlshl = ImageDraw.Draw(lash_lo)
    dlshl.line([(scx - 50, scy + 34), (scx + 14, scy + 41), (scx + 72, scy + 26)], fill=(68, 20, 34, 205), width=4)
    for sx0, sy0 in [(24, 40), (48, 35), (66, 28)]:
        dlshl.line([(scx + sx0, scy + sy0), (scx + sx0 + 6, scy + sy0 + 8)], fill=(48, 12, 24, 190), width=3)
    lash_lo = _blur_rgba_premultiplied(lash_lo, 0.8)

    return {
        f"{prefix}_Sclera": _tighten(maybe_mirror(Image.fromarray(sc_rgb, "RGBA")), ox, oy),
        f"{prefix}_Iris": _tighten(maybe_mirror(Image.fromarray(ir_arr, "RGBA")), ox, oy),
        f"{prefix}_Pupil": _tighten(maybe_mirror(Image.fromarray(pu_arr, "RGBA")), ox, oy),
        f"{prefix}_Highlight_Main": _tighten(maybe_mirror(hl1, mirror_it=False), ox, oy),
        f"{prefix}_Highlight_Secondary": _tighten(maybe_mirror(hl2, mirror_it=False), ox, oy),
        f"{prefix}_Lid_Upper": lid_up_cl,
        f"{prefix}_Lid_Lower": lid_lo_cl,
        f"{prefix}_Lashes_Upper": _tighten(maybe_mirror(lash_up), ox, oy),
        f"{prefix}_Lashes_Lower": _tighten(maybe_mirror(lash_lo), ox, oy),
    }


def _draw_brows_rig() -> dict[str, CroppedLayer]:
    out: dict[str, CroppedLayer] = {}
    ss = 2
    bw, bh = 200, 70
    im = Image.new("RGBA", (bw * ss, bh * ss), (32, 14, 22, 0))
    mx, my = bw * ss // 2, bh * ss // 2
    ImageDraw.Draw(im).polygon(
        [(mx - 92, my + 8), (mx - 32, my - 12), (mx + 42, my - 16), (mx + 98, my - 2), (mx + 42, my - 6), (mx - 32, my - 1)],
        fill=(32, 14, 22, 235),
    )
    brow_l_im = _blur_rgba_premultiplied(im, 1.1).resize((bw, bh), Image.Resampling.LANCZOS)
    brow_r_im = ImageOps.mirror(brow_l_im)
    out["Brow_L"] = _tighten(brow_l_im, 1584 - bw // 2, 603 - bh // 2)
    out["Brow_R"] = _tighten(brow_r_im, 1408 - bw // 2, 605 - bh // 2)
    return out


def _draw_mouth_rig(cx: int = 1500, cy: int = 784) -> dict[str, CroppedLayer]:
    ss = 2
    bw, bh = 180, 130
    sw, sh = bw * ss, bh * ss
    mx, my = sw // 2, sh // 2
    ox, oy = cx - bw // 2, cy - bh // 2

    def fin(im_ss: Image.Image) -> CroppedLayer:
        return _tighten(im_ss.resize((bw, bh), Image.Resampling.LANCZOS), ox, oy)

    cav = Image.new("RGBA", (sw, sh), (92, 16, 36, 0))
    ImageDraw.Draw(cav).rounded_rectangle((mx - 54, my - 34, mx + 54, my + 42), radius=26, fill=(92, 16, 36, 255))
    cav = _blur_rgba_premultiplied(cav, 1.2)

    teeth = Image.new("RGBA", (sw, sh), (252, 247, 248, 0))
    ImageDraw.Draw(teeth).rounded_rectangle((mx - 40, my - 30, mx + 40, my - 10), radius=8, fill=(252, 247, 248, 255))
    teeth = _blur_rgba_premultiplied(teeth, 0.8)

    tongue = Image.new("RGBA", (sw, sh), (218, 86, 112, 0))
    ImageDraw.Draw(tongue).ellipse((mx - 42, my - 2, mx + 42, my + 40), fill=(218, 86, 112, 255))
    tongue = _blur_rgba_premultiplied(tongue, 1.0)

    # LowerLip alpha mask + soft rose gloss
    ll_a = Image.new("L", (sw, sh), 0)
    ImageDraw.Draw(ll_a).polygon(
        [(12, my - 2), (mx - 52, my - 4), (mx, my + 3), (mx + 52, my - 4), (sw - 12, my - 2), (sw - 12, sh - 10), (12, sh - 10)],
        fill=255,
    )
    ll_a_down = ll_a.filter(ImageFilter.GaussianBlur(radius=1.0)).resize((bw, bh), Image.Resampling.LANCZOS)
    ll_gloss = Image.new("RGBA", (sw, sh), (242, 152, 166, 0))
    dll = ImageDraw.Draw(ll_gloss)
    dll.ellipse((mx - 32, my + 2, mx + 32, my + 17), fill=(242, 146, 162, 145))
    dll.ellipse((mx - 10, my + 6, mx + 10, my + 12), fill=(255, 244, 246, 180))
    ll_gloss_down = _blur_rgba_premultiplied(ll_gloss, 1.2).resize((bw, bh), Image.Resampling.LANCZOS)
    llip_cl = _make_skin_mask_from_alpha(ox, oy, ll_a_down, ellipse_rx=54.0, ellipse_ry=36.0, extra_rgba=ll_gloss_down)

    # UpperLip alpha mask + delicate smile line
    ul_a = Image.new("L", (sw, sh), 0)
    ImageDraw.Draw(ul_a).polygon(
        [(12, 10), (sw - 12, 10), (sw - 12, my + 2), (mx + 54, my - 4), (mx, my + 4), (mx - 54, my - 4), (12, my + 2)],
        fill=255,
    )
    ul_a_down = ul_a.filter(ImageFilter.GaussianBlur(radius=1.0)).resize((bw, bh), Image.Resampling.LANCZOS)
    ul_line = Image.new("RGBA", (sw, sh), (138, 42, 64, 0))
    ImageDraw.Draw(ul_line).line([(mx - 56, my - 5), (mx - 28, my + 2), (mx, my + 4), (mx + 28, my + 2), (mx + 56, my - 6)], fill=(138, 42, 64, 235), width=5)
    ul_line_down = _blur_rgba_premultiplied(ul_line, 0.9).resize((bw, bh), Image.Resampling.LANCZOS)
    ulip_cl = _make_skin_mask_from_alpha(ox, oy, ul_a_down, ellipse_rx=54.0, ellipse_ry=36.0, extra_rgba=ul_line_down)

    cl = Image.new("RGBA", (sw, sh), (118, 34, 54, 0))
    ImageDraw.Draw(cl).polygon([(mx + 50, my - 4), (mx + 66, my - 12), (mx + 58, my - 1)], fill=(118, 34, 54, 225))
    cl = _blur_rgba_premultiplied(cl, 0.8)

    cr = Image.new("RGBA", (sw, sh), (118, 34, 54, 0))
    ImageDraw.Draw(cr).polygon([(mx - 50, my - 4), (mx - 66, my - 12), (mx - 58, my - 1)], fill=(118, 34, 54, 225))
    cr = _blur_rgba_premultiplied(cr, 0.8)

    return {
        "Mouth_Cavity": fin(cav),
        "Mouth_Teeth": fin(teeth),
        "Mouth_Tongue": fin(tongue),
        "Mouth_LowerLip": llip_cl,
        "Mouth_UpperLip": ulip_cl,
        "Mouth_Corner_L": fin(cl),
        "Mouth_Corner_R": fin(cr),
    }


def _draw_face_group() -> dict[str, CroppedLayer]:
    x0, y0, x1, y1 = 1310, 415, 1690, 865
    lw, lh = x1 - x0, y1 - y0
    face_mask = Image.new("L", (lw, lh), 0)
    jaw_pts = [
        (1500, 428), (1595, 442), (1658, 505), (1674, 595),
        (1668, 675), (1650, 738), (1612, 790), (1558, 830),
        (1500, 850), (1442, 830), (1388, 790), (1350, 738),
        (1332, 675), (1326, 595), (1342, 505), (1405, 442),
    ]
    ImageDraw.Draw(face_mask).polygon([(px - x0, py - y0) for px, py in jaw_pts], fill=255)
    face_mask = face_mask.filter(ImageFilter.GaussianBlur(radius=2.2))
    sub_m = np.asarray(face_mask, dtype=np.float32) / 255.0

    rgb = _face_skin_rgb_field(x0, y0, lw, lh)
    yy = np.arange(y0, y1, dtype=np.float32)[:, None]
    eroded = ndimage.grey_erosion(sub_m, size=(5, 5))
    rim = np.clip((sub_m - eroded) * 2.2, 0.0, 1.0) * np.clip((yy - 680.0) / 45.0, 0.0, 1.0)
    rgb = rgb * (1.0 - 0.78 * rim[:, :, None]) + np.array([64.0, 22.0, 34.0]) * (0.78 * rim[:, :, None])

    fb_sub = np.zeros((lh, lw, 4), dtype=np.uint8)
    fb_sub[:, :, :3] = np.round(np.clip(rgb, 0, 255)).astype(np.uint8)
    fb_sub[:, :, 3] = np.round(np.clip((sub_m - 0.12) / 0.88, 0.0, 1.0) * 255.0).astype(np.uint8)
    face_base = _tighten(Image.fromarray(fb_sub, "RGBA"), x0, y0)

    ears: dict[str, CroppedLayer] = {}
    for lid, sign in [("Face_Ear_L", 1), ("Face_Ear_R", -1)]:
        ecx, ecy = 1500 + sign * 168, 678
        ex0, ey0 = ecx - 50, ecy - 60
        ear = Image.new("RGBA", (100, 125), (248, 202, 204, 0))
        de = ImageDraw.Draw(ear)
        pts = [
            (50 - sign * 24, 16), (50 + sign * 24, 22),
            (50 + sign * 32, 54), (50 + sign * 22, 96),
            (50 + sign * 4, 108), (50 - sign * 24, 94),
        ]
        de.polygon(pts, fill=(248, 202, 204, 255), outline=(78, 28, 40, 230))
        de.line([(50 + sign * 6, 40), (50 + sign * 14, 64), (50 + sign * 4, 84)], fill=(186, 114, 126, 190), width=4)
        ears[lid] = _tighten(_blur_rgba_premultiplied(ear, 1.0), ex0, ey0)

    nose = Image.new("RGBA", (40, 70), (255, 240, 240, 0))
    dn = ImageDraw.Draw(nose)
    dn.polygon([(14, 12), (21, 12), (19, 44), (12, 40)], fill=(255, 250, 250, 205))
    dn.polygon([(17, 42), (26, 48), (20, 56), (14, 50)], fill=(176, 102, 114, 175))
    nose_c = _tighten(_blur_rgba_premultiplied(nose, 1.0), 1480, 692)

    blushes: dict[str, CroppedLayer] = {}
    for lid, bcx in [("Face_Blush_L", 1598), ("Face_Blush_R", 1402)]:
        bl = Image.new("RGBA", (180, 120), (246, 126, 146, 0))
        ImageDraw.Draw(bl).ellipse((36, 38, 144, 86), fill=(246, 126, 146, 72))
        blushes[lid] = _tighten(_blur_rgba_premultiplied(bl, 16.0), bcx - 90, 682)

    fshad = Image.new("RGBA", (lw, lh), (188, 124, 138, 0))
    ImageDraw.Draw(fshad).polygon(
        [(px - x0, py - y0) for px, py in [(1340, 445), (1660, 445), (1666, 598), (1580, 590), (1500, 602), (1420, 590), (1334, 598)]],
        fill=(188, 124, 138, 68),
    )
    fshad = _blur_rgba_premultiplied(fshad, 10.0)
    fs_arr = np.asarray(fshad).copy()
    fs_arr[:, :, 3] = np.round(fs_arr[:, :, 3].astype(np.float32) * sub_m).astype(np.uint8)
    fshad_c = _tighten(Image.fromarray(fs_arr, "RGBA"), x0, y0)

    return {
        "Face_Base": face_base,
        "Face_Ear_L": ears["Face_Ear_L"],
        "Face_Ear_R": ears["Face_Ear_R"],
        "Face_NoseShade": nose_c,
        "Face_Blush_L": blushes["Face_Blush_L"],
        "Face_Blush_R": blushes["Face_Blush_R"],
        "Face_Shadow": fshad_c,
    }


def _draw_body_group(master_arr: np.ndarray) -> dict[str, CroppedLayer]:
    skin_base = (252, 218, 216, 255)
    skin_shade = (228, 174, 182, 255)
    skin_deep = (192, 118, 132, 255)

    # Neck sits UNDERNEATH Body_Torso and Face_Base, blending real neck shading!
    neck_base = _local_poly_layer([(1432, 765), (1568, 765), (1592, 995), (1408, 995)], skin_shade, blur=2.5)
    neck_cast = _local_poly_layer([(1434, 765), (1566, 765), (1562, 888), (1500, 912), (1438, 888)], skin_deep, blur=3.0)
    neck = _merge_cropped(neck_base, neck_cast)

    # Torso: contoured strictly inside waist/ribs so it never pokes outside Top_Burgundy or midriff!
    torso = _local_poly_layer(
        [
            (1310, 938), (1690, 938),
            (1715, 1160), (1655, 1435),
            (1645, 1615), (1695, 1725),
            (1680, 1840), (1320, 1840),
            (1305, 1725), (1355, 1615),
            (1345, 1435), (1285, 1160),
        ],
        skin_base,
        blur=3.0,
    )
    chest_cut = _cut_poly(master_arr, [(435, 236), (615, 236), (642, 292), (408, 292)], feather=7.0)
    ca = np.asarray(chest_cut.image).copy()
    dp = ndimage.binary_dilation((ca[:, :, :3].mean(axis=2) < 138) & (ca[:, :, 3] > 10), iterations=4)
    ca = _inpaint_rgba_mask(ca, dp, sigma=12.0)
    torso = _merge_cropped(torso, CroppedLayer(chest_cut.left, chest_cut.top, Image.fromarray(ca, "RGBA")))

    mid_cut = _cut_poly(master_arr, [(444, 430), (606, 430), (616, 500), (436, 500)], feather=5.0)
    ma = np.asarray(mid_cut.image).copy()
    dmp = ndimage.binary_dilation((ma[:, :, :3].mean(axis=2) < 128) & (ma[:, :, 3] > 10), iterations=3)
    ma = _inpaint_rgba_mask(ma, dmp, sigma=10.0)
    torso = _merge_cropped(torso, CroppedLayer(mid_cut.left, mid_cut.top, Image.fromarray(ma, "RGBA")))

    # Shoulders: joint extension stays strictly BELOW y=1095 (under off-shoulder top!), keeping top shoulder contour 100% pure!
    def build_shoulder(is_left: bool) -> CroppedLayer:
        if is_left:
            under = _local_poly_layer([(1660, 1085), (1865, 1095), (1855, 1185), (1660, 1175)], skin_base, blur=2.5)
            cut = _cut_poly(master_arr, [(582, 228), (664, 228), (668, 296), (582, 296)], feather=4.0)
        else:
            under = _local_poly_layer([(1135, 1095), (1340, 1085), (1340, 1175), (1145, 1185)], skin_base, blur=2.5)
            cut = _cut_poly(master_arr, [(386, 228), (468, 228), (468, 296), (382, 296)], feather=4.0)
        sa = np.asarray(cut.image).copy()
        sp = ndimage.binary_dilation((sa[:, :, :3].mean(axis=2) < 138) & (sa[:, :, 3] > 10), iterations=3)
        sa = _inpaint_rgba_mask(sa, sp, sigma=10.0)
        return _merge_cropped(under, CroppedLayer(cut.left, cut.top, Image.fromarray(sa, "RGBA")))

    hand_l = _merge_cropped(
        _limb_tube((2088, 2225), (2120, 2305), 28, 26, skin_base),
        _cut_poly(master_arr, [(708, 702), (766, 698), (786, 738), (782, 788), (710, 788), (704, 735)], feather=1.5),
    )
    hand_r = _merge_cropped(
        _limb_tube((912, 2215), (882, 2295), 28, 26, skin_base),
        _cut_poly(master_arr, [(282, 695), (336, 700), (340, 785), (262, 785), (258, 735)], feather=1.5),
    )

    # Underlying legs contoured strictly inside actual curved stocking silhouettes (zero shin/ankle bleed)!
    leg_l = _merge_cropped(
        _limb_tube((1655, 2150), (1592, 2960), 62, 34, skin_shade),
        _limb_tube((1592, 2960), (1612, 3910), 34, 18, skin_shade),
    )
    leg_r = _merge_cropped(
        _limb_tube((1345, 2150), (1408, 2960), 62, 34, skin_shade),
        _limb_tube((1408, 2960), (1332, 3910), 34, 18, skin_shade),
    )

    return {
        "Body_Neck": neck,
        "Body_Torso": torso,
        "Body_Shoulder_L": build_shoulder(True),
        "Body_Shoulder_R": build_shoulder(False),
        "Body_UpperArm_L": _limb_tube((1815, 1150), (1955, 1660), 54, 46, skin_shade),
        "Body_UpperArm_R": _limb_tube((1185, 1150), (1045, 1660), 54, 46, skin_shade),
        "Body_Forearm_L": _limb_tube((1955, 1660), (2090, 2255), 44, 32, skin_base),
        "Body_Forearm_R": _limb_tube((1045, 1660), (910, 2255), 44, 32, skin_base),
        "Body_Hand_L": hand_l,
        "Body_Hand_R": hand_r,
        "Body_LowerBody": _local_poly_layer([(1285, 1740), (1715, 1740), (1755, 2110), (1500, 2170), (1245, 2110)], skin_shade, blur=2.5),
        "Body_Leg_L": leg_l,
        "Body_Leg_R": leg_r,
        "Body_Foot_L": _limb_tube((1612, 3890), (1618, 4400), 28, 38, skin_shade),
        "Body_Foot_R": _limb_tube((1332, 3890), (1325, 4400), 28, 38, skin_shade),
    }


def _build_hair_groups(master_arr: np.ndarray) -> tuple[dict[str, CroppedLayer], dict[str, CroppedLayer]]:
    excl = [
        [(255, 694), (342, 696), (344, 792), (254, 792)],
        [(702, 696), (790, 696), (790, 792), (702, 792)],
        [(398, 665), (658, 665), (645, 1530), (405, 1530)],
    ]
    # BackHair_Main hidden fill contoured strictly inside actual upper hair width (x=1260..1740 at head, widening behind jacket)
    bx0, by0, bx1, by1 = 920, 315, 2080, 2380
    under = Image.new("RGBA", (bx1 - bx0, by1 - by0), (24, 10, 18, 0))
    du = ImageDraw.Draw(under)
    du.polygon(
        [
            (px - bx0, py - by0)
            for px, py in [
                (1500, 330), (1645, 390), (1735, 650), (1835, 1080),
                (1980, 1550), (1960, 2120), (1820, 2340), (1500, 2360),
                (1180, 2340), (1040, 2120), (1020, 1550), (1165, 1080),
                (1265, 650), (1355, 390),
            ]
        ],
        fill=(24, 10, 18, 255),
    )
    for x_off in (-280, -170, -80, 80, 170, 280):
        du.line(
            [
                (1500 + x_off // 2 - bx0, 460 - by0),
                (1500 + x_off - bx0, 1500 - by0),
                (1500 + x_off - bx0, 2280 - by0),
            ],
            fill=(74, 14, 34, 175),
            width=22,
        )
    under_c = _tighten(_blur_rgba_premultiplied(under, 3.0), bx0, by0)
    canopy_c = _cut_poly(master_arr, [(180, 5), (860, 5), (860, 560), (180, 560)], feather=10.0, exclude_polys_src=excl)
    bh_main = _merge_cropped(under_c, canopy_c)

    bh_ltips = _cut_poly(master_arr, [(522, 485), (900, 485), (900, 920), (522, 920)], feather=10.0, exclude_polys_src=excl)
    bh_rtips = _cut_poly(master_arr, [(140, 485), (530, 485), (530, 920), (140, 920)], feather=10.0, exclude_polys_src=excl)

    sh_im = Image.new("RGBA", (540, 480), (12, 3, 8, 0))
    ImageDraw.Draw(sh_im).ellipse((50, 50, 490, 430), fill=(12, 3, 8, 175))
    bh_shadow = _tighten(_blur_rgba_premultiplied(sh_im, 20.0), 1230, 700)

    back_hair = {
        "BackHair_Main": bh_main,
        "BackHair_LeftTips": bh_ltips,
        "BackHair_RightTips": bh_rtips,
        "BackHair_Shadow": bh_shadow,
    }

    # Exclude eye/face core oval from side locks so original eye corners never leak into FaceLock_*!
    eye_face_excl = [[(474, 108), (578, 108), (574, 196), (478, 196)]]

    def strip_skin_from_hair(cl: CroppedLayer, also_burgundy: bool = False) -> CroppedLayer:
        arr = np.asarray(cl.image).copy()
        rf = arr[:, :, :3].astype(np.float32)
        lum = rf.mean(axis=2)
        drop = (rf[:, :, 0] > 175) & (rf[:, :, 1] > 118) & ((rf[:, :, 0] - rf[:, :, 1]) < 102)
        if also_burgundy:
            drop = drop | ((rf[:, :, 0] > 90) & (rf[:, :, 1] < 38) & (rf[:, :, 2] < 68) & (lum > 44))
        keep = ndimage.gaussian_filter(np.where(drop, 0.0, 1.0).astype(np.float32), sigma=1.0)
        arr[:, :, 3] = np.round(arr[:, :, 3].astype(np.float32) * keep).astype(np.uint8)
        return _tighten(Image.fromarray(arr, "RGBA"), cl.left, cl.top)

    bang_defs = {
        "Bangs_Right_02": [(456, 22), (484, 18), (484, 130), (464, 132)],
        "Bangs_Right_01": [(480, 14), (503, 12), (502, 131), (481, 131)],
        "Bangs_Center_01": [(500, 8), (527, 8), (526, 132), (500, 132)],
        "Bangs_Center_02": [(523, 8), (545, 12), (543, 130), (523, 132)],
        "Bangs_Left_01": [(541, 12), (563, 18), (562, 126), (541, 129)],
        "Bangs_Left_02": [(559, 18), (586, 26), (584, 127), (559, 126)],
    }
    front_hair: dict[str, CroppedLayer] = {
        lid: strip_skin_from_hair(_cut_poly(master_arr, poly, feather=2.0))
        for lid, poly in bang_defs.items()
    }
    lock_defs = {
        "FaceLock_Left_Upper": [(568, 65), (608, 75), (618, 238), (564, 238)],
        "FaceLock_Left_Lower": [(574, 218), (648, 218), (664, 345), (585, 345)],
        "FaceLock_Right_Upper": [(440, 65), (476, 75), (484, 238), (434, 238)],
        "FaceLock_Right_Lower": [(418, 218), (486, 218), (472, 345), (398, 345)],
        "HairStray_Left": [(598, 55), (662, 95), (712, 295), (646, 295)],
        "HairStray_Right": [(392, 55), (446, 75), (420, 295), (345, 295)],
    }
    for lid, poly in lock_defs.items():
        front_hair[lid] = strip_skin_from_hair(
            _cut_poly(master_arr, poly, feather=2.8, exclude_polys_src=eye_face_excl),
            also_burgundy=True,
        )

    return back_hair, front_hair


def _build_outfit_and_lower(master_arr: np.ndarray) -> tuple[dict[str, CroppedLayer], dict[str, CroppedLayer]]:
    # Jacket_Back ONLY behind left & right shoulder/sleeve openings (NEVER across central midriff/skirt!)
    jb_l = _local_poly_layer([(1720, 1140), (1985, 1170), (2045, 2060), (1780, 2040)], (18, 14, 20, 255), blur=3.0)
    jb_r = _local_poly_layer([(1015, 1170), (1280, 1140), (1220, 2040), (955, 2060)], (18, 14, 20, 255), blur=3.0)
    jacket_back = _merge_cropped(jb_l, jb_r)

    top_under = _local_poly_layer(
        [(1125, 1088), (1875, 1088), (1860, 1235), (1705, 1365), (1665, 1482), (1335, 1482), (1295, 1365), (1140, 1235)],
        (92, 6, 32, 255),
        blur=2.5,
    )
    top_cut = _cut_poly(
        master_arr,
        [(386, 276), (664, 276), (662, 332), (606, 378), (588, 438), (462, 438), (444, 378), (388, 332)],
        feather=2.5,
    )
    ta = np.asarray(top_cut.image).copy()
    dlk = ndimage.binary_dilation((ta[:, :, 0] < 54) & (ta[:, :, 1] < 28) & (ta[:, :, 3] > 20), iterations=3)
    ta = _inpaint_rgba_mask(ta, dlk, sigma=10.0)
    top_burgundy = _merge_cropped(top_under, CroppedLayer(top_cut.left, top_cut.top, Image.fromarray(ta, "RGBA")))

    cb_im = Image.new("RGBA", (220, 100), (20, 16, 22, 0))
    dcb = ImageDraw.Draw(cb_im)
    dcb.polygon([(34, 14), (186, 14), (190, 66), (110, 76), (30, 66)], fill=(20, 16, 22, 255))
    dcb.line([(40, 28), (110, 36), (180, 28)], fill=(68, 58, 72, 180), width=4)
    choker_band = _tighten(_blur_rgba_premultiplied(cb_im, 0.9), 1390, 830)

    cr_im = Image.new("RGBA", (100, 110), (210, 212, 222, 0))
    dcr = ImageDraw.Draw(cr_im)
    dcr.rounded_rectangle((45, 12, 55, 36), radius=4, fill=(196, 198, 208, 255))
    dcr.ellipse((20, 28, 80, 88), outline=(212, 214, 224, 255), width=8)
    dcr.arc((22, 30, 78, 86), start=200, end=330, fill=(255, 255, 255, 235), width=3)
    choker_ring = _tighten(_blur_rgba_premultiplied(cr_im, 0.7), 1450, 870)

    def jacket_part(pts: list[tuple[float, float]]) -> CroppedLayer:
        cl = _cut_poly(master_arr, pts, feather=2.5)
        ja = np.asarray(cl.image).copy()
        spx = ndimage.binary_dilation((ja[:, :, 0] > 195) & (ja[:, :, 1] > 140) & (ja[:, :, 3] > 15), iterations=2)
        ja[spx, 3] = 0
        return _tighten(Image.fromarray(ja, "RGBA"), cl.left, cl.top)

    seams_im = Image.new("RGBA", (1200, 900), (214, 218, 228, 0))
    dsm = ImageDraw.Draw(seams_im)
    sox, soy = 900, 1100
    for zip_pts in [
        [(sx(342) - sox, sy(375) - soy), (sx(418) - sox, sy(392) - soy), (sx(446) - sox, sy(438) - soy), (sx(382) - sox, sy(615) - soy)],
        [(sx(706) - sox, sy(392) - soy), (sx(636) - sox, sy(404) - soy), (sx(604) - sox, sy(452) - soy), (sx(668) - sox, sy(625) - soy)],
    ]:
        dsm.line(zip_pts, fill=(214, 218, 228, 215), width=5)
    seams = _tighten(_blur_rgba_premultiplied(seams_im, 0.8), sox, soy)

    hw_im = Image.new("RGBA", (1200, 400), (215, 218, 228, 0))
    dhw = ImageDraw.Draw(hw_im)
    hox, hoy = 900, 1150
    for hx, hy, hr in [(352, 355, 14), (345, 402, 8), (688, 368, 14), (696, 412, 8)]:
        cx_h, cy_h = sx(hx) - hox, sy(hy) - hoy
        dhw.ellipse((cx_h - hr, cy_h - hr, cx_h + hr, cy_h + hr), fill=(215, 218, 228, 255), outline=(55, 55, 65, 255), width=3)
        dhw.ellipse((cx_h - hr // 2, cy_h - hr // 2, cx_h + 2, cy_h + 2), fill=(255, 255, 255, 230))
    hardware = _tighten(_blur_rgba_premultiplied(hw_im, 0.6), hox, hoy)

    outfit = {
        "Top_Burgundy": top_burgundy,
        "Jacket_Back": jacket_back,
        "Jacket_Panel_L": jacket_part([(582, 365), (695, 385), (726, 655), (655, 655), (582, 495)]),
        "Jacket_Panel_R": jacket_part([(355, 375), (468, 365), (468, 495), (388, 655), (322, 655)]),
        "Jacket_Sleeve_L": jacket_part([(655, 315), (722, 330), (778, 695), (702, 720), (668, 520)]),
        "Jacket_Sleeve_R": jacket_part([(332, 325), (398, 315), (382, 520), (344, 712), (266, 692)]),
        "Jacket_Lapel_L": jacket_part([(585, 305), (712, 315), (726, 435), (582, 475)]),
        "Jacket_Lapel_R": jacket_part([(332, 300), (462, 305), (468, 470), (326, 425)]),
        "Jacket_Seams": seams,
        "Jacket_Hardware": hardware,
        "Choker_Band": choker_band,
        "Choker_Ring": choker_ring,
    }

    skirt_back = _local_poly_layer([(1110, 1840), (1890, 1840), (1940, 2225), (1500, 2245), (1060, 2225)], (16, 12, 18, 255), blur=2.5)

    # Stocking underlays ONLY inside the upper skirt overlap zone (y=1980..2230) + real clean stocking cuts below!
    stock_l = _merge_cropped(
        _local_poly_layer([(1510, 1980), (1835, 1980), (1815, 2220), (1515, 2220)], (54, 38, 46, 255), blur=2.5),
        _cut_poly(master_arr, [(526, 655), (664, 655), (632, 880), (618, 1282), (528, 1282), (522, 960)], feather=1.8),
    )
    stock_r = _merge_cropped(
        _local_poly_layer([(1165, 1980), (1490, 1980), (1485, 2220), (1185, 2220)], (54, 38, 46, 255), blur=2.5),
        _cut_poly(master_arr, [(392, 648), (528, 655), (532, 955), (508, 1280), (425, 1280), (428, 880)], feather=1.8),
    )

    # Lower_Straps curved & clipped cleanly to stock_r's thigh silhouette!
    stox, stoy, stw, sth = 1140, 2170, 380, 310
    st_im = Image.new("RGBA", (stw, sth), (20, 15, 22, 0))
    dst = ImageDraw.Draw(st_im)
    dst.polygon([(12, 138), (180, 156), (355, 152), (355, 182), (180, 186), (16, 168)], fill=(20, 15, 22, 255))
    dst.line([(18, 148), (180, 165), (350, 161)], fill=(82, 68, 88, 190), width=4)
    dst.polygon([(24, 228), (180, 246), (350, 242), (350, 270), (180, 274), (28, 256)], fill=(20, 15, 22, 255))
    dst.line([(30, 238), (180, 255), (345, 251)], fill=(82, 68, 88, 190), width=4)
    dst.polygon([(176, 16), (204, 16), (200, 272), (172, 272)], fill=(22, 16, 24, 255))
    dst.ellipse((166, 148, 210, 192), outline=(212, 216, 226, 255), width=6)
    dst.rounded_rectangle((172, 228, 204, 274), radius=5, outline=(206, 210, 220, 255), width=5)
    st_im = _blur_rgba_premultiplied(st_im, 0.8)
    # Clip horizontal strap ends strictly to Lower_Stocking_R alpha!
    st_arr = np.asarray(st_im).copy()
    sr_arr = np.asarray(stock_r.image)
    for y in range(sth):
        gy = stoy + y - stock_r.top
        for x in range(stw):
            gx = stox + x - stock_r.left
            if 0 <= gy < sr_arr.shape[0] and 0 <= gx < sr_arr.shape[1]:
                st_arr[y, x, 3] = min(st_arr[y, x, 3], sr_arr[gy, gx, 3])
            else:
                st_arr[y, x, 3] = 0
    straps = _tighten(Image.fromarray(st_arr, "RGBA"), stox, stoy)

    skirt_cl = _cut_poly(master_arr, [(422, 486), (628, 486), (702, 672), (530, 688), (350, 668)], feather=2.0)
    ska = np.asarray(skirt_cl.image).copy()
    cy0 = max(0, sy(535) - skirt_cl.top)
    cy1 = min(ska.shape[0], sy(620) - skirt_cl.top)
    cx0 = max(0, sx(500) - skirt_cl.left)
    cx1 = min(ska.shape[1], sx(640) - skirt_cl.left)
    cz = ska[cy0:cy1, cx0:cx1]
    spx = ndimage.binary_dilation((cz[:, :, :3].mean(axis=2) > 85) & (cz[:, :, 3] > 20), iterations=2)
    ska[cy0:cy1, cx0:cx1] = _inpaint_rgba_mask(cz, spx, sigma=7.0)
    skirt_front = CroppedLayer(skirt_cl.left, skirt_cl.top, Image.fromarray(ska, "RGBA"))

    chain_cl = _cut_poly(master_arr, [(500, 526), (644, 526), (644, 622), (500, 622)], feather=1.5)
    cha = np.asarray(chain_cl.image).copy()
    ck = np.clip((cha[:, :, :3].mean(axis=2) - 68.0) / 55.0, 0.0, 1.0)
    cha[:, :, 3] = np.round(cha[:, :, 3].astype(np.float32) * ck).astype(np.uint8)
    chain = _tighten(Image.fromarray(cha, "RGBA"), chain_cl.left, chain_cl.top)

    lower = {
        "Lower_Skirt_Front": skirt_front,
        "Lower_Skirt_Back": skirt_back,
        "Lower_Belt": _cut_poly(master_arr, [(418, 494), (636, 498), (642, 548), (412, 544)], feather=2.0),
        "Lower_Chain": chain,
        "Lower_Stocking_L": stock_l,
        "Lower_Stocking_R": stock_r,
        "Lower_Straps": straps,
        "Lower_Boot_L": _cut_poly(master_arr, [(522, 1260), (624, 1260), (628, 1532), (518, 1532)], feather=1.5),
        "Lower_Boot_R": _cut_poly(master_arr, [(410, 1255), (516, 1255), (516, 1532), (408, 1532)], feather=1.5),
    }
    return outfit, lower


def _build_effects_group() -> dict[str, CroppedLayer]:
    gw, gh = 520, 1180
    glow_sm = Image.new("RGBA", (gw, gh), (205, 16, 64, 0))
    dg = ImageDraw.Draw(glow_sm)
    dg.ellipse((60, 40, 460, 660), fill=(210, 18, 68, 34))
    dg.ellipse((110, 580, 410, 1120), fill=(190, 14, 58, 24))
    glow_sm = _blur_rgba_premultiplied(glow_sm, 24.0)
    glow = _tighten(glow_sm.resize((gw * 4, gh * 4), Image.Resampling.BILINEAR), 460, 180)

    pox, poy, pw, ph = 520, 360, 1960, 3860
    particles = Image.new("RGBA", (pw, ph), (255, 82, 128, 0))
    dp = ImageDraw.Draw(particles)
    rng = np.random.default_rng(42)
    anchors = [
        (760, 560, 14), (840, 920, 10), (690, 1340, 16), (740, 1880, 12),
        (860, 2640, 14), (980, 3320, 11), (2220, 520, 15), (2160, 960, 11),
        (2310, 1420, 16), (2250, 1960, 12), (2120, 2720, 14), (1990, 3440, 10),
    ]
    for px, py, pr in anchors:
        qx, qy = px - pox, py - poy
        dp.ellipse((qx - pr * 2, qy - pr * 2, qx + pr * 2, qy + pr * 2), fill=(245, 36, 92, 85))
        dp.ellipse((qx - pr // 2, qy - pr // 2, qx + pr // 2, qy + pr // 2), fill=(255, 220, 232, 235))
    for _ in range(32):
        side = -1 if rng.random() < 0.5 else 1
        qx = int(1500 + side * rng.integers(560, 940)) - pox
        qy = int(rng.integers(390, 4120)) - poy
        pr = int(rng.integers(4, 10))
        dp.ellipse((qx - pr, qy - pr, qx + pr, qy + pr), fill=(255, 82, 128, int(rng.integers(120, 220))))
    part_c = _tighten(_blur_rgba_premultiplied(particles, 1.4), pox, poy)

    box_x, box_y, bw_all, bh_all = 540, 540, 1920, 1820
    bfly = Image.new("RGBA", (bw_all, bh_all), (0, 0, 0, 0))

    def draw_butterfly(cx: int, cy: int, size: int, angle_deg: float) -> None:
        bsz = size * 3
        b_im = Image.new("RGBA", (bsz, bsz), (235, 24, 82, 0))
        mc = bsz // 2
        ImageDraw.Draw(b_im).ellipse((mc - size, mc - size, mc + size, mc + size), fill=(235, 24, 82, 50))
        b_im = _blur_rgba_premultiplied(b_im, 12.0)
        bd = ImageDraw.Draw(b_im)
        for s in (-1, 1):
            fw = [(mc, mc - 6), (mc + s * int(size * 0.92), mc - int(size * 0.78)), (mc + s * int(size * 1.02), mc - int(size * 0.18)), (mc + s * int(size * 0.58), mc + int(size * 0.14))]
            hw = [(mc, mc + 4), (mc + s * int(size * 0.68), mc + int(size * 0.16)), (mc + s * int(size * 0.56), mc + int(size * 0.76)), (mc + s * int(size * 0.18), mc + int(size * 0.62))]
            bd.polygon(fw, fill=(228, 28, 84, 225), outline=(28, 6, 16, 245))
            bd.polygon(hw, fill=(192, 18, 66, 220), outline=(28, 6, 16, 245))
            bd.polygon([(mc + s * 10, mc - 6), (mc + s * int(size * 0.66), mc - int(size * 0.52)), (mc + s * int(size * 0.70), mc - int(size * 0.16))], fill=(255, 112, 152, 190))
        bd.rounded_rectangle((mc - 4, mc - int(size * 0.35), mc + 4, mc + int(size * 0.42)), radius=4, fill=(24, 6, 14, 250))
        rot_b = b_im.rotate(angle_deg, resample=Image.Resampling.BICUBIC, expand=True)
        bfly.alpha_composite(rot_b, (cx - box_x - rot_b.width // 2, cy - box_y - rot_b.height // 2))

    draw_butterfly(830, 740, 96, 18.0)
    draw_butterfly(2170, 820, 88, -22.0)
    draw_butterfly(730, 1780, 108, -14.0)
    draw_butterfly(2240, 2120, 94, 16.0)
    bfly_c = _tighten(bfly, box_x, box_y)

    return {
        "Effect_RedGlow": glow,
        "Effect_Particles": part_c,
        "Effect_Butterflies": bfly_c,
    }


def _build_guide_group(master_arr: np.ndarray) -> dict[str, CroppedLayer]:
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

    ys, xs = np.where(master_arr[:, :, 3] > 2)
    gx0, gx1 = int(xs.min()), int(xs.max()) + 1
    gy0, gy1 = int(ys.min()), int(ys.max()) + 1
    pg_sub = master_arr[gy0:gy1, gx0:gx1].copy()
    pg_sub[:, :, 3] = np.round(pg_sub[:, :, 3].astype(np.float32) * 0.30).astype(np.uint8)
    pose_guide = CroppedLayer(gx0, gy0, Image.fromarray(pg_sub, "RGBA"))

    ox0, oy0, ow, oh = 1080, 420, 840, 1860
    ov = Image.new("RGBA", (ow, oh), (0, 0, 0, 0))
    do = ImageDraw.Draw(ov)
    for (zx0, zy0, zx1, zy1), col in [
        ((1330, 435, 1670, 645), (0, 210, 255, 190)),
        ((1315, 615, 1685, 735), (255, 190, 0, 190)),
        ((1400, 765, 1600, 940), (0, 235, 140, 190)),
        ((1100, 1070, 1900, 1550), (255, 90, 180, 190)),
        ((1140, 1960, 1860, 2260), (170, 120, 255, 190)),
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


def build_all_ai_layers(concept_path: Path, manifest: dict[str, Any]) -> tuple[dict[str, CroppedLayer], Image.Image]:
    src_rgb = np.asarray(Image.open(concept_path).convert("RGB"))
    clean_rgba = extract_clean_foreground(src_rgb)
    leveled_rgba = level_head_pose(clean_rgba)
    master_arr = upscale_to_master_array(leveled_rgba)

    all_layers: dict[str, CroppedLayer] = {}
    all_layers.update(_build_guide_group(master_arr))
    back_hair, front_hair = _build_hair_groups(master_arr)
    all_layers.update(back_hair)
    all_layers.update(_draw_body_group(master_arr))
    outfit, lower = _build_outfit_and_lower(master_arr)
    all_layers.update(outfit)
    all_layers.update(lower)
    all_layers.update(_draw_face_group())
    all_layers.update(_draw_eye_rig("EyeL", cx=1584, cy=672, is_left=True))
    all_layers.update(_draw_eye_rig("EyeR", cx=1408, cy=674, is_left=False))
    all_layers.update(_draw_brows_rig())
    all_layers.update(_draw_mouth_rig(cx=1500, cy=784))
    all_layers.update(front_hair)
    all_layers.update(_build_effects_group())

    del master_arr

    groups_by_id = {g["id"]: g for g in manifest["groups"]}
    composite = Image.new("RGBA", (CANVAS_W, CANVAS_H), (0, 0, 0, 0))
    for gid in GROUP_DRAW_ORDER:
        group = groups_by_id[gid]
        if not group.get("export", True):
            continue
        ordered_ids = LAYER_DRAW_ORDER_OVERRIDES.get(gid, [lyr["id"] for lyr in group["layers"]])
        for lid in ordered_ids:
            cl = all_layers[lid]
            composite.alpha_composite(cl.image, (cl.left, cl.top))

    return all_layers, composite


def export_web_rig_bundle(
    all_layers: dict[str, CroppedLayer],
    manifest: dict[str, Any],
    bundle_dir: Path,
    scale: float = 0.36,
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
            sw = max(1, int(round(cl.image.width * scale)))
            sh = max(1, int(round(cl.image.height * scale)))
            sx0 = int(round(cl.left * scale))
            sy0 = int(round(cl.top * scale))
            small = cl.image.resize((sw, sh), Image.Resampling.LANCZOS)
            rel_name = f"{lid}.png"
            small.save(layers_dir / rel_name, optimize=True)
            entries.append(
                {
                    "id": lid,
                    "group": gid,
                    "x": sx0,
                    "y": sy0,
                    "w": sw,
                    "h": sh,
                    "file": f"layers/{rel_name}",
                }
            )

    bundle_meta = {
        "canvas": {
            "width": int(round(CANVAS_W * scale)),
            "height": int(round(CANVAS_H * scale)),
            "sourceWidth": CANVAS_W,
            "sourceHeight": CANVAS_H,
            "scale": scale,
        },
        "pivots": {
            "head": [int(round(1500 * scale)), int(round(848 * scale))],
            "body": [int(round(1500 * scale)), int(round(1720 * scale))],
            "eyeL": [int(round(1584 * scale)), int(round(672 * scale))],
            "eyeR": [int(round(1408 * scale)), int(round(674 * scale))],
            "mouth": [int(round(1500 * scale)), int(round(784 * scale))],
        },
        "layers": entries,
    }
    (bundle_dir / "rig_bundle.json").write_text(json.dumps(bundle_meta, indent=2), encoding="utf-8")


def main() -> int:
    root = Path(__file__).resolve().parents[1]
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--concept", type=Path, default=root / "artwork/source/ai_fullbody_concept.png")
    parser.add_argument("--manifest", type=Path, default=root / "artwork/layer_manifest.json")
    parser.add_argument("--output", type=Path, default=root / "artwork/source/ai_fullbody.psd")
    parser.add_argument("--export-preview-dir", type=Path)
    parser.add_argument("--export-web-bundle", type=Path)
    args = parser.parse_args()

    manifest = json.loads(args.manifest.read_text(encoding="utf-8"))
    all_layers, composite = build_all_ai_layers(args.concept, manifest)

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
        light = Image.new("RGBA", (CANVAS_W, CANVAS_H), (238, 236, 242, 255))
        light.alpha_composite(composite)
        light.resize((900, 1500), Image.Resampling.LANCZOS).save(pdir / "01_composite_light.png")

        dark = Image.new("RGBA", (CANVAS_W, CANVAS_H), (14, 9, 18, 255))
        dark.alpha_composite(composite)
        dark.resize((900, 1500), Image.Resampling.LANCZOS).save(pdir / "02_composite_dark.png")

        def render_face_crop(
            *,
            blink: float = 0.0,
            gaze_x: int = 0,
            gaze_y: int = 0,
            mouth_open: int = 0,
            hide_front_hair: bool = False,
        ) -> Image.Image:
            fx0, fy0, fw, fh = 1150, 320, 700, 700
            crop_c = Image.new("RGBA", (fw, fh), (22, 14, 28, 255))
            groups_by_id = {g["id"]: g for g in manifest["groups"]}
            for gid in GROUP_DRAW_ORDER:
                group = groups_by_id[gid]
                if not group.get("export", True):
                    continue
                if hide_front_hair and gid == "08_FrontHair":
                    continue
                ordered_ids = LAYER_DRAW_ORDER_OVERRIDES.get(gid, [l["id"] for l in group["layers"]])
                for lid in ordered_ids:
                    cl = all_layers[lid]
                    dx, dy = 0, 0
                    if lid in ("EyeL_Iris", "EyeL_Pupil", "EyeR_Iris", "EyeR_Pupil"):
                        dx, dy = gaze_x, gaze_y
                    elif lid in ("EyeL_Highlight_Main", "EyeR_Highlight_Main"):
                        dx, dy = gaze_x // 2, gaze_y // 2
                    elif lid in ("EyeL_Lid_Upper", "EyeR_Lid_Upper", "EyeL_Lashes_Upper", "EyeR_Lashes_Upper"):
                        dy = int(round(blink * 36))
                    elif lid in ("EyeL_Lid_Lower", "EyeR_Lid_Lower", "EyeL_Lashes_Lower", "EyeR_Lashes_Lower"):
                        dy = -int(round(blink * 12))
                    elif lid == "Mouth_UpperLip":
                        dy = -mouth_open // 2
                    elif lid == "Mouth_LowerLip":
                        dy = mouth_open

                    px, py = cl.left + dx - fx0, cl.top + dy - fy0
                    if px + cl.image.width <= 0 or py + cl.image.height <= 0 or px >= fw or py >= fh:
                        continue
                    crop_c.alpha_composite(cl.image, (px, py))
            return crop_c

        grid = Image.new("RGBA", (1400, 1400), (18, 12, 22, 255))
        grid.paste(render_face_crop(), (0, 0))
        grid.paste(render_face_crop(blink=1.0), (700, 0))
        grid.paste(render_face_crop(gaze_x=16, gaze_y=-6, mouth_open=26), (0, 700))
        grid.paste(render_face_crop(hide_front_hair=True, mouth_open=18), (700, 700))
        grid.save(pdir / "03_face_rig_states_2x2.png")

    if args.export_web_bundle is not None:
        export_web_rig_bundle(all_layers, manifest, args.export_web_bundle)
        print(f"Exported web rig bundle to {args.export_web_bundle}")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
