#!/usr/bin/env python3
"""
Pose-Locked High-Resolution Anime Body & Modular Wardrobe Extractor (v5.1).

Extracts all 15 articulated `02_Body` layers AND all 18 mix-and-match modular
wardrobe items directly from our pose-matched anime studio plates:
 - `body_closeup_hd.png` (crisp crimson-plum lineart porcelain body + lingerie)
 - `torso_no_jacket_clean.png` (signature ruched burgundy off-shoulder top)
 - `jacket_isolated.png` (glossy leather gothic biker jacket)
 - `cardigan_isolated.png` (chunky knit open-front cozy cardigan)
 - `lower_gothic_clean.png` (pleated gothic miniskirt + belt + chain + garter stockings + buckled boots, ZERO ghost hands!)
 - `outfit_casual_street.png` (tied white crop shirt + frayed denim shorts + white thigh-highs + Mary-Jane heels)
 - `outfit_crimson_evening.png` (crimson lace corset camisole + side-slit pencil skirt + bow stockings)
 - `outfit_cozy_hoodie.png` (cropped butterfly hoodie + heather-grey lounge shorts)

Every plate uses exact border-only white-matte color decontamination + premultiplied
LANCZOS resampling -> 0.0 px halo on BOTH light (#f7f3f6) and dark (#0b0910) backgrounds!
"""
from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage

MASTER_W = 3000
MASTER_H = 5000
DST_CX = 1500
DST_CROWN_Y = 240

# Exact calibrated transforms to 3000x5000 master space
BH_CX = 425.5
BH_TOP_Y = 15.5
BH_SCALE = 3.569

BPM_CX = 497.5
BPM_TOP_Y = 13.0
BPM_SCALE = 4.240


def resize_premult(im: Image.Image, tw: int, th: int) -> Image.Image:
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


def blur_premult_arr(arr: np.ndarray, sigma: float) -> np.ndarray:
    f = arr.astype(np.float32)
    a = f[:, :, 3:4] / 255.0
    prem = np.concatenate([f[:, :, :3] * a, f[:, :, 3:4]], axis=2)
    bl = np.stack([ndimage.gaussian_filter(prem[:, :, c], sigma=sigma) for c in range(4)], axis=2)
    a_out = np.clip(bl[:, :, 3:4], 0.0, 255.0)
    denom = np.maximum(a_out / 255.0, 1e-4)
    rgb = np.where(a_out > 0.35, bl[:, :, :3] / denom, 0.0)
    return np.round(np.concatenate([np.clip(rgb, 0.0, 255.0), a_out], axis=2)).astype(np.uint8)


def extract_clean_studio_plate(
    path: Path,
    *,
    white_min: int = 246,
    chroma_max: int = 8,
    min_bg_area: int = 8,
    min_fg_area: int = 30,
    protect_boxes: list[tuple[int, int, int, int]] | None = None,
) -> np.ndarray:
    """Zero-halo #FFFFFF unmixing: unpremultiplies ONLY the 1.6-px outer anti-aliased border,
    never carving into white fabric or pale skin and never adding an external dark ring."""
    rgb = np.asarray(Image.open(path).convert("RGB")).copy()
    rgb[:4, :] = 255
    rgb[-4:, :] = 255
    rgb[:, :4] = 255
    rgb[:, -4:] = 255

    rf = rgb.astype(np.float32)
    cmin = rf.min(axis=2)
    cmax = rf.max(axis=2)
    is_white = (cmin >= white_min) & ((cmax - cmin) <= chroma_max)
    if protect_boxes:
        for x0, y0, x1, y1 in protect_boxes:
            is_white[y0:y1, x0:x1] = False

    lbl, _ = ndimage.label(is_white)
    sizes = np.bincount(lbl.ravel())
    sizes[0] = 0
    bg = sizes[lbl] >= min_bg_area

    dist = ndimage.distance_transform_edt(~bg)
    max_ink = (255.0 - rf).max(axis=2) / 255.0
    alpha = np.where(bg, 0.0, 1.0).astype(np.float32)
    edge = (~bg) & (dist <= 1.7) & (cmin > 165)
    alpha[edge] = np.clip((max_ink[edge] - 0.02) * 1.18, 0.0, 1.0)

    a_safe = np.maximum(alpha, 0.08)[:, :, None]
    fg_rgb = np.where(
        edge[:, :, None],
        (rf - (1.0 - alpha[:, :, None]) * 255.0) / a_safe,
        rf,
    )
    # Pull residual bright boundary pixels (outer 2px rim) toward warm anime lineart [74, 20, 29] so dark Obsidian #0b0910 has ZERO white stipple!
    outer_rim = (~bg) & (dist <= 2.2) & (fg_rgb.min(axis=2) > 155.0) & (~((fg_rgb[:, :, 0] > 235) & (dist > 1.3)))
    ink_target = np.array([74.0, 20.0, 29.0])[None, None, :]
    fg_rgb = np.where(outer_rim[:, :, None], fg_rgb * 0.22 + ink_target * 0.78, fg_rgb)

    out = np.zeros((*rgb.shape[:2], 4), dtype=np.uint8)
    out[:, :, :3] = np.round(np.clip(fg_rgb, 0.0, 255.0)).astype(np.uint8)
    out[:, :, 3] = np.round(alpha * 255.0).astype(np.uint8)

    lbl_fg, _ = ndimage.label(out[:, :, 3] > 8)
    sz_fg = np.bincount(lbl_fg.ravel())
    sz_fg[0] = 0
    out[sz_fg[lbl_fg] < min_fg_area, 3] = 0
    return out


def place_to_master(
    rgba: np.ndarray,
    *,
    src_cx: float,
    src_top_y: float,
    sx: float,
    sy: float | None = None,
    dst_cx: float = DST_CX,
    dst_top_y: float = DST_CROWN_Y,
) -> tuple[np.ndarray, int, int]:
    sy_eff = sx if sy is None else sy
    sh, sw = rgba.shape[:2]
    nw = max(1, int(round(sw * sx)))
    nh = max(1, int(round(sh * sy_eff)))
    im = resize_premult(Image.fromarray(rgba, "RGBA"), nw, nh)
    ox = int(round(dst_cx - src_cx * sx))
    oy = int(round(dst_top_y - src_top_y * sy_eff))
    return np.asarray(im).copy(), ox, oy


def cut_master_poly(
    placed: np.ndarray,
    ox: int,
    oy: int,
    poly_master: list[tuple[float, float]],
    feather: float = 2.0,
) -> tuple[int, int, Image.Image]:
    ph, pw = placed.shape[:2]
    xs = [p[0] for p in poly_master]
    ys = [p[1] for p in poly_master]
    pad = int(math.ceil(feather * 3 + 6))
    mx0 = max(16, int(math.floor(min(xs))) - pad)
    my0 = max(16, int(math.floor(min(ys))) - pad)
    mx1 = min(MASTER_W - 16, int(math.ceil(max(xs))) + pad)
    my1 = min(MASTER_H - 16, int(math.ceil(max(ys))) + pad)

    sx0 = max(0, mx0 - ox)
    sy0 = max(0, my0 - oy)
    sx1 = min(pw, mx1 - ox)
    sy1 = min(ph, my1 - oy)
    if sx1 <= sx0 or sy1 <= sy0:
        return DST_CX, DST_CROWN_Y + 200, Image.new("RGBA", (4, 4), (0, 0, 0, 0))

    sub = placed[sy0:sy1, sx0:sx1].copy()
    sub_ox = ox + sx0
    sub_oy = oy + sy0

    mask_im = Image.new("L", (sx1 - sx0, sy1 - sy0), 0)
    ImageDraw.Draw(mask_im).polygon([(x - sub_ox, y - sub_oy) for x, y in poly_master], fill=255)
    m = np.asarray(mask_im, dtype=np.float32) / 255.0
    if feather > 0.1:
        m = ndimage.gaussian_filter(m, sigma=feather)
    sub[:, :, 3] = np.round(sub[:, :, 3].astype(np.float32) * m).astype(np.uint8)

    ay, ax = np.where(sub[:, :, 3] >= 3)
    if len(ax) == 0:
        return sub_ox, sub_oy, Image.new("RGBA", (4, 4), (0, 0, 0, 0))
    x0, y0, x1, y1 = int(ax.min()), int(ay.min()), int(ax.max()) + 1, int(ay.max()) + 1
    return sub_ox + x0, sub_oy + y0, Image.fromarray(sub[y0:y1, x0:x1].copy(), "RGBA")


def bhx(x: float) -> float:
    return DST_CX + (x - BH_CX) * BH_SCALE


def bhy(y: float) -> float:
    return DST_CROWN_Y + (y - BH_TOP_Y) * BH_SCALE


def bpmx(x: float) -> float:
    return DST_CX + (x - BPM_CX) * BPM_SCALE


def bpmy(y: float) -> float:
    return DST_CROWN_Y + (y - BPM_TOP_Y) * BPM_SCALE


def build_all_body_layers(
    plates_dir: Path | None = None,
) -> tuple[dict[str, tuple[int, int, Image.Image]], tuple[int, int, Image.Image], dict[str, dict[str, tuple[int, int, Image.Image]]]]:
    """Build 15 crisp anime `02_Body` layers + soft-body Bust + extracted lingerie sets from `body_closeup_hd.png`."""
    pdir = plates_dir or (Path(__file__).resolve().parents[1] / "artwork/source/plates")
    bh_rgba = extract_clean_studio_plate(pdir / "body_closeup_hd.png", min_bg_area=8)

    # Extend neck column upward behind Face_Base jaw (y_bh = 152..196) and erase blank head above y_bh=188
    neck_rgb = bh_rgba[196:206, 408:444, :3].astype(np.float32).mean(axis=(0, 1))
    bh_rgba[:189, :, 3] = 0
    for y_ext in range(152, 192):
        t = np.clip((192.0 - y_ext) / 40.0, 0.0, 1.0)
        col = np.clip(neck_rgb * (1.0 - 0.09 * t), 0.0, 255.0)
        bh_rgba[y_ext, 404:448, :3] = np.round(col).astype(np.uint8)
        bh_rgba[y_ext, 404:448, 3] = 255

    # Harmonize skin tone to exact Face_Base porcelain ([250, 228, 223])
    rf = bh_rgba[:, :, :3].astype(np.float32)
    skin_m = (bh_rgba[:, :, 3] > 180) & (rf[:, :, 0] > 185) & (rf[:, :, 1] > 135)
    if np.any(skin_m):
        target_skin = np.array([250.0, 227.0, 222.0], dtype=np.float32)
        cur_skin = rf[skin_m].mean(axis=0)
        gain = np.clip(target_skin / np.maximum(cur_skin, 1.0), 0.94, 1.06)
        sw = ndimage.gaussian_filter(skin_m.astype(np.float32), sigma=1.4)[:, :, None]
        bh_rgba[:, :, :3] = np.round(rf * (1.0 - sw) + np.clip(rf * gain[None, None, :], 0, 255) * sw).astype(np.uint8)

    # Raise boyshorts leg hem slightly on thighs (y_bh=562..618, strictly x=318..532 so hands at x<290, x>560 are untouched!)
    thigh_skin = bh_rgba[632:642, :, :3].mean(axis=0)
    yy, xx = np.mgrid[0 : bh_rgba.shape[0], 0 : bh_rgba.shape[1]]
    rf2 = bh_rgba[:, :, :3].astype(np.float32)
    is_black_cloth = (bh_rgba[:, :, 3] > 160) & (rf2.max(axis=2) < 68) & ((rf2.max(axis=2) - rf2.min(axis=2)) < 22)

    # 1. Extract exact artist-drawn bandeau (`bra`) and boyshorts (`panties`) including full anti-aliased edge!
    not_skin_cloth = (bh_rgba[:, :, 3] > 160) & (
        (rf2.max(axis=2) < 165) & ((rf2.max(axis=2) - rf2.min(axis=2)) < 34)
    )
    bra_mask = not_skin_cloth & (yy >= 262) & (yy <= 380) & (xx >= 300) & (xx <= 552)
    pan_mask = not_skin_cloth & (yy >= 460) & (yy <= 624) & (xx >= 304) & (xx <= 548)

    def make_lingerie_rgba(mask_bool: np.ndarray, tint_mode: str) -> np.ndarray:
        a_soft = ndimage.gaussian_filter(mask_bool.astype(np.float32), sigma=0.7)
        out = np.zeros_like(bh_rgba)
        lum = np.clip(rf2.mean(axis=2) / 95.0, 0.0, 1.0)
        if tint_mode == "classic_black":
            out[:, :, :3] = bh_rgba[:, :, :3]
        elif tint_mode == "crimson_lace":
            out[:, :, 0] = np.round(np.clip(84.0 + lum * 96.0, 0, 255)).astype(np.uint8)
            out[:, :, 1] = np.round(np.clip(10.0 + lum * 24.0, 0, 255)).astype(np.uint8)
            out[:, :, 2] = np.round(np.clip(26.0 + lum * 44.0, 0, 255)).astype(np.uint8)
        else:  # pure_white
            out[:, :, 0] = np.round(np.clip(224.0 + lum * 30.0, 0, 255)).astype(np.uint8)
            out[:, :, 1] = np.round(np.clip(220.0 + lum * 32.0, 0, 255)).astype(np.uint8)
            out[:, :, 2] = np.round(np.clip(230.0 + lum * 24.0, 0, 255)).astype(np.uint8)
        out[:, :, 3] = np.round(np.clip(a_soft * 1.15, 0, 1) * (bh_rgba[:, :, 3].astype(np.float32) / 255.0) * 255.0).astype(np.uint8)
        return out

    lingerie_sets: dict[str, dict[str, tuple[int, int, Image.Image]]] = {}
    for style in ("classic_black", "crimson_lace", "pure_white"):
        bra_pl, b_ox, b_oy = place_to_master(make_lingerie_rgba(bra_mask, style), src_cx=BH_CX, src_top_y=BH_TOP_Y, sx=BH_SCALE)
        pan_pl, p_ox, p_oy = place_to_master(make_lingerie_rgba(pan_mask, style), src_cx=BH_CX, src_top_y=BH_TOP_Y, sx=BH_SCALE)
        lingerie_sets[style] = {
            "bra": cut_master_poly(bra_pl, b_ox, b_oy, [(bhx(295), bhy(258)), (bhx(556), bhy(258)), (bhx(556), bhy(386)), (bhx(295), bhy(386))], feather=1.0),
            "panties": cut_master_poly(pan_pl, p_ox, p_oy, [(bhx(300), bhy(456)), (bhx(552), bhy(456)), (bhx(552), bhy(628)), (bhx(300), bhy(628))], feather=1.0),
        }

    # 2. Replace ALL bandeau/boyshorts + transition border pixels inside body interior with seamless porcelain skin!
    body_clean = bh_rgba.copy()
    in_body = body_clean[:, :, 3] > 140
    interior_body = ndimage.binary_erosion(in_body, iterations=3)
    dilated_cloth = ndimage.binary_dilation(bra_mask | pan_mask, iterations=5)
    cloth_to_skin = dilated_cloth & interior_body
    cloth_rim = dilated_cloth & in_body & (~interior_body)
    if np.any(cloth_to_skin):
        rel_x = np.abs(xx - BH_CX) / 108.0
        shade_t = np.clip(rel_x ** 1.6, 0.0, 1.0)
        lit = np.array([250.0, 229.0, 224.0])[None, None, :]
        shd = np.array([238.0, 206.0, 202.0])[None, None, :]
        synth_skin = lit * (1.0 - 0.52 * shade_t[:, :, None]) + shd * (0.52 * shade_t[:, :, None])
        w_fill = ndimage.gaussian_filter(ndimage.binary_dilation(cloth_to_skin, iterations=2).astype(np.float32), sigma=2.5)[:, :, None]
        w_fill = np.where(interior_body[:, :, None], np.clip(w_fill * 1.25, 0, 1), 0.0)
        cur_f = body_clean[:, :, :3].astype(np.float32)
        body_clean[:, :, :3] = np.round(cur_f * (1.0 - w_fill) + synth_skin * w_fill).astype(np.uint8)
        body_clean[cloth_rim, 0] = 88
        body_clean[cloth_rim, 1] = 28
        body_clean[cloth_rim, 2] = 38

    placed_body, ox, oy = place_to_master(body_clean, src_cx=BH_CX, src_top_y=BH_TOP_Y, sx=BH_SCALE)

    # Paint subtle anime collarbone & navel accents onto placed_body
    pb_im = Image.fromarray(placed_body, "RGBA")
    dpb = ImageDraw.Draw(pb_im)
    # Cute subtle anime navel at waist (y_bh=440)
    nx_p = int(round(DST_CX - ox))
    ny_p = int(round(bhy(442) - oy))
    dpb.line([(nx_p, ny_p - 9), (nx_p, ny_p + 9)], fill=(138, 68, 76, 175), width=3)
    placed_body = np.asarray(pb_im)

    # Slice into the 15 canonical `02_Body` layers with generous overlap feathering (ZERO plastic ball-joint seams!)
    body_layers: dict[str, tuple[int, int, Image.Image]] = {
        "Body_Neck": cut_master_poly(
            placed_body, ox, oy,
            [(bhx(365), bhy(150)), (bhx(486), bhy(150)), (bhx(532), bhy(255)), (bhx(319), bhy(255))],
            feather=2.4,
        ),
        "Body_Torso": cut_master_poly(
            placed_body, ox, oy,
            [
                (bhx(338), bhy(232)), (bhx(513), bhy(232)),
                (bhx(516), bhy(365)), (bhx(502), bhy(468)),
                (bhx(349), bhy(468)), (bhx(335), bhy(365)),
            ],
            feather=2.6,
        ),
        "Body_Shoulder_L": cut_master_poly(
            placed_body, ox, oy,
            [(bhx(498), bhy(232)), (bhx(556), bhy(232)), (bhx(556), bhy(305)), (bhx(498), bhy(305))],
            feather=2.4,
        ),
        "Body_Shoulder_R": cut_master_poly(
            placed_body, ox, oy,
            [(bhx(295), bhy(232)), (bhx(353), bhy(232)), (bhx(353), bhy(305)), (bhx(295), bhy(305))],
            feather=2.4,
        ),
        "Body_UpperArm_L": cut_master_poly(
            placed_body, ox, oy,
            [(bhx(506), bhy(288)), (bhx(576), bhy(288)), (bhx(598), bhy(435)), (bhx(518), bhy(435))],
            feather=2.2,
        ),
        "Body_UpperArm_R": cut_master_poly(
            placed_body, ox, oy,
            [(bhx(275), bhy(288)), (bhx(345), bhy(288)), (bhx(333), bhy(435)), (bhx(253), bhy(435))],
            feather=2.2,
        ),
        "Body_Forearm_L": cut_master_poly(
            placed_body, ox, oy,
            [(bhx(524), bhy(420)), (bhx(615), bhy(420)), (bhx(642), bhy(585)), (bhx(555), bhy(585))],
            feather=2.2,
        ),
        "Body_Forearm_R": cut_master_poly(
            placed_body, ox, oy,
            [(bhx(236), bhy(420)), (bhx(327), bhy(420)), (bhx(296), bhy(585)), (bhx(209), bhy(585))],
            feather=2.2,
        ),
        "Body_Hand_L": cut_master_poly(
            placed_body, ox, oy,
            [(bhx(565), bhy(572)), (bhx(652), bhy(572)), (bhx(652), bhy(682)), (bhx(565), bhy(682))],
            feather=1.6,
        ),
        "Body_Hand_R": cut_master_poly(
            placed_body, ox, oy,
            [(bhx(199), bhy(572)), (bhx(286), bhy(572)), (bhx(286), bhy(682)), (bhx(199), bhy(682))],
            feather=1.6,
        ),
        "Body_LowerBody": cut_master_poly(
            placed_body, ox, oy,
            [(bhx(338), bhy(452)), (bhx(513), bhy(452)), (bhx(545), bhy(595)), (bhx(425.5), bhy(608)), (bhx(306), bhy(595))],
            feather=2.5,
        ),
        "Body_Leg_L": cut_master_poly(
            placed_body, ox, oy,
            [(bhx(425.5), bhy(575)), (bhx(545), bhy(575)), (bhx(515), bhy(1128)), (bhx(425.5), bhy(1128))],
            feather=2.2,
        ),
        "Body_Leg_R": cut_master_poly(
            placed_body, ox, oy,
            [(bhx(306), bhy(575)), (bhx(425.5), bhy(575)), (bhx(425.5), bhy(1128)), (bhx(336), bhy(1128))],
            feather=2.2,
        ),
        "Body_Foot_L": cut_master_poly(
            placed_body, ox, oy,
            [(bhx(425.5), bhy(1112)), (bhx(502), bhy(1112)), (bhx(502), bhy(1262)), (bhx(425.5), bhy(1262))],
            feather=1.8,
        ),
        "Body_Foot_R": cut_master_poly(
            placed_body, ox, oy,
            [(bhx(349), bhy(1112)), (bhx(425.5), bhy(1112)), (bhx(425.5), bhy(1262)), (bhx(349), bhy(1262))],
            feather=1.8,
        ),
    }

    bust_sub = cut_master_poly(
        placed_body, ox, oy,
        [(bhx(335), bhy(265)), (bhx(516), bhy(265)), (bhx(516), bhy(382)), (bhx(335), bhy(382))],
        feather=4.5,
    )
    return body_layers, bust_sub, lingerie_sets


# ==============================================================================
# 2. EXTRACT ALL POSE-LOCKED ANIME WARDROBE GARMENTS
# ==============================================================================

def build_all_wardrobe_items(plates_dir: Path | None = None) -> dict[str, dict[str, dict[str, tuple[int, int, Image.Image]]]]:
    pdir = plates_dir or (Path(__file__).resolve().parents[1] / "artwork/source/plates")
    _, _, lingerie_sets = build_all_body_layers(pdir)

    # --- Plate 1: Signature Burgundy Off-Shoulder Top (`torso_no_jacket_clean.png`) ---
    tnj_rgba = extract_clean_studio_plate(
        pdir / "torso_no_jacket_clean.png",
        min_bg_area=14,
        protect_boxes=[(478, 160, 516, 195), (478, 382, 518, 422)],
    )
    # Strip skin & dark hair wisps from Top_Burgundy and tuck bottom hem cleanly at waistline (y<=388 -> ym<=1830)!
    trf = tnj_rgba[:, :, :3].astype(np.float32)
    yy_t, xx_t = np.mgrid[0 : tnj_rgba.shape[0], 0 : tnj_rgba.shape[1]]
    hem_y_t = 342.0 + 4.0 * np.cos(np.clip((xx_t - 497.0) / 85.0, -1.0, 1.0) * np.pi * 0.5)
    is_top_burg = (
        (tnj_rgba[:, :, 3] > 60)
        & (yy_t >= 212) & (yy_t <= hem_y_t)
        & (xx_t >= 390) & (xx_t <= 604)
        & (~((trf[:, :, 0] > 180) & (trf[:, :, 1] > 124) & ((trf[:, :, 0] - trf[:, :, 1]) < 82)))
    )
    lbl_tb, _ = ndimage.label(is_top_burg)
    top_core = lbl_tb == lbl_tb[275, 497]
    top_clean = tnj_rgba.copy()
    blotch = top_core & (trf[:, :, 0] < 58) & (yy_t > 224) & (yy_t < 332)
    if np.any(blotch):
        valid = top_core & (~blotch)
        w = valid.astype(np.float32)
        wb = ndimage.gaussian_filter(w, sigma=8.0) + 1e-5
        for c in range(3):
            ch = ndimage.gaussian_filter(top_clean[:, :, c].astype(np.float32) * w, sigma=8.0) / wb
            top_clean[:, :, c] = np.where(blotch, np.round(np.clip(ch, 0, 255)), top_clean[:, :, c]).astype(np.uint8)
    top_keep = ndimage.gaussian_filter(ndimage.binary_dilation(top_core, iterations=1).astype(np.float32), sigma=0.85)
    top_clean[:, :, 3] = np.round(top_clean[:, :, 3].astype(np.float32) * top_keep).astype(np.uint8)
    tnj_pl, tnj_ox, tnj_oy = place_to_master(top_clean, src_cx=496.5, src_top_y=BPM_TOP_Y, sx=BPM_SCALE)
    burgundy_top = cut_master_poly(
        tnj_pl, tnj_ox, tnj_oy,
        [(bpmx(385), bpmy(208)), (bpmx(610), bpmy(208)), (bpmx(610), bpmy(392)), (bpmx(385), bpmy(392))],
        feather=1.2,
    )

    # Build master body silhouette mask once for clipping sheer stockings & barefoot sock toes!
    bh_sil_pl, bh_ox, bh_oy = place_to_master(
        extract_clean_studio_plate(pdir / "body_closeup_hd.png", min_bg_area=8),
        src_cx=BH_CX, src_top_y=BH_TOP_Y, sx=BH_SCALE,
    )
    body_alpha_master = np.zeros((MASTER_H, MASTER_W), dtype=bool)
    by0, bx0 = max(0, bh_oy), max(0, bh_ox)
    by1, bx1 = min(MASTER_H, bh_oy + bh_sil_pl.shape[0]), min(MASTER_W, bh_ox + bh_sil_pl.shape[1])
    body_alpha_master[by0:by1, bx0:bx1] = bh_sil_pl[by0 - bh_oy : by1 - bh_oy, bx0 - bh_ox : bx1 - bh_ox, 3] > 60
    body_alpha_dil = ndimage.binary_dilation(body_alpha_master, iterations=2)

    # --- Plate 2: Casual Street (`outfit_casual_street.png`) ---
    cs_rgba = extract_clean_studio_plate(pdir / "outfit_casual_street.png", white_min=251, chroma_max=4, min_bg_area=250)
    # Clear cool-gray collar throat skin inside open V-neck (`y = 152..226`) so warm porcelain Body_Neck + Choker show cleanly!
    yy_cs, xx_cs = np.mgrid[0 : cs_rgba.shape[0], 0 : cs_rgba.shape[1]]
    cs_shirt_rgba = cs_rgba.copy()
    vneck_open = (yy_cs >= 150) & (yy_cs <= 226) & (np.abs(xx_cs - BPM_CX) < (25.0 * np.clip(1.0 - (yy_cs - 152.0) / 76.0, 0.12, 1.0)))
    cs_shirt_rgba[vneck_open, 3] = 0
    cs_pl, cs_ox, cs_oy = place_to_master(cs_shirt_rgba, src_cx=BPM_CX, src_top_y=BPM_TOP_Y, sx=BPM_SCALE)
    white_shirt = cut_master_poly(
        cs_pl, cs_ox, cs_oy,
        [(bpmx(316), bpmy(150)), (bpmx(678), bpmy(150)), (bpmx(678), bpmy(366)), (bpmx(316), bpmy(366))],
        feather=1.2,
    )
    denim_shorts = cut_master_poly(
        cs_pl, cs_ox, cs_oy,
        [(bpmx(390), bpmy(368)), (bpmx(606), bpmy(368)), (bpmx(606), bpmy(535)), (bpmx(390), bpmy(535))],
        feather=1.2,
    )
    # Separate white thigh-high socks (above Mary-Jane dark burgundy shoes!) + complete barefoot sock toes!
    cs_socks_rgba = cs_rgba.copy()
    csrf = cs_socks_rgba[:, :, :3].astype(np.float32)
    is_maryjane = (yy_cs >= 942) & (csrf[:, :, 0] < 135) & (csrf[:, :, 1] < 65)
    cs_socks_rgba[ndimage.binary_dilation(is_maryjane, iterations=1), 3] = 0
    cs_shoes_rgba = cs_rgba.copy()
    shoe_keep = ndimage.gaussian_filter(ndimage.binary_dilation(is_maryjane, iterations=1).astype(np.float32), sigma=0.8)
    cs_shoes_rgba[:, :, 3] = np.round(cs_shoes_rgba[:, :, 3].astype(np.float32) * shoe_keep).astype(np.uint8)

    socks_pl, sk_ox, sk_oy = place_to_master(cs_socks_rgba, src_cx=BPM_CX, src_top_y=BPM_TOP_Y, sx=BPM_SCALE)
    # Complete sock toes inside Body_Foot silhouette (`ym = 4120..4668`) so Cozy Home barefoot socks look 100% finished!
    ym_sk, xm_sk = np.mgrid[0 : socks_pl.shape[0], 0 : socks_pl.shape[1]]
    ym_sk_f = ym_sk + sk_oy
    xm_sk_f = xm_sk + sk_ox
    wy0, wx0 = max(0, sk_oy), max(0, sk_ox)
    wy1, wx1 = min(MASTER_H, sk_oy + socks_pl.shape[0]), min(MASTER_W, sk_ox + socks_pl.shape[1])
    foot_sil = np.zeros(socks_pl.shape[:2], dtype=bool)
    foot_sil[wy0 - sk_oy : wy1 - sk_oy, wx0 - sk_ox : wx1 - sk_ox] = body_alpha_master[wy0:wy1, wx0:wx1]
    sock_foot_fill = (ym_sk_f >= 4120) & (ym_sk_f <= 4668) & foot_sil & (socks_pl[:, :, 3] < 220)
    foot_inner = ndimage.binary_erosion(foot_sil, iterations=3)
    foot_rim = sock_foot_fill & (~foot_inner)
    rib = 6.0 * (0.5 + 0.5 * np.sin((xm_sk_f - DST_CX) * 0.30))
    socks_pl[sock_foot_fill, 0] = np.round(244.0 - rib[sock_foot_fill]).astype(np.uint8)
    socks_pl[sock_foot_fill, 1] = np.round(241.0 - rib[sock_foot_fill]).astype(np.uint8)
    socks_pl[sock_foot_fill, 2] = np.round(245.0 - rib[sock_foot_fill] * 0.8).astype(np.uint8)
    socks_pl[foot_rim, 0] = 88
    socks_pl[foot_rim, 1] = 28
    socks_pl[foot_rim, 2] = 38
    socks_pl[sock_foot_fill, 3] = 255
    shoes_pl, sh_ox, sh_oy = place_to_master(cs_shoes_rgba, src_cx=BPM_CX, src_top_y=BPM_TOP_Y, sx=BPM_SCALE)

    white_kneehighs = {
        "legL": cut_master_poly(socks_pl, sk_ox, sk_oy, [(DST_CX, bpmy(565)), (bpmx(605), bpmy(565)), (bpmx(605), 4675), (DST_CX, 4675)], feather=1.2),
        "legR": cut_master_poly(socks_pl, sk_ox, sk_oy, [(bpmx(390), bpmy(565)), (DST_CX, bpmy(565)), (DST_CX, 4675), (bpmx(390), 4675)], feather=1.2),
    }
    strap_heels = {
        "footL": cut_master_poly(shoes_pl, sh_ox, sh_oy, [(DST_CX, bpmy(935)), (bpmx(585), bpmy(935)), (bpmx(585), bpmy(1062)), (DST_CX, bpmy(1062))], feather=1.2),
        "footR": cut_master_poly(shoes_pl, sh_ox, sh_oy, [(bpmx(410), bpmy(935)), (DST_CX, bpmy(935)), (DST_CX, bpmy(1062)), (bpmx(410), bpmy(1062))], feather=1.2),
    }

    # --- Plate 3: Crimson Evening (`outfit_crimson_evening.png`) ---
    ce_rgba = extract_clean_studio_plate(pdir / "outfit_crimson_evening.png", min_bg_area=20)
    yy_ce, xx_ce = np.mgrid[0 : ce_rgba.shape[0], 0 : ce_rgba.shape[1]]
    y_waist_curve = 413.0 - 27.0 * np.clip(np.abs(xx_ce - BPM_CX) / 70.0, 0.0, 1.2)

    cam_rgba = ce_rgba.copy()
    cam_w = np.clip((y_waist_curve + 2.5 - yy_ce) / 2.5, 0.0, 1.0)
    cam_rgba[:, :, 3] = np.round(cam_rgba[:, :, 3].astype(np.float32) * cam_w).astype(np.uint8)
    cam_pl, cm_ox, cm_oy = place_to_master(cam_rgba, src_cx=BPM_CX, src_top_y=BPM_TOP_Y, sx=BPM_SCALE)
    silk_camisole = cut_master_poly(
        cam_pl, cm_ox, cm_oy,
        [(bpmx(385), bpmy(175)), (bpmx(610), bpmy(175)), (bpmx(610), bpmy(420)), (bpmx(385), bpmy(420))],
        feather=1.0,
    )

    psk_rgba = ce_rgba.copy()
    psk_w = np.clip((yy_ce - (y_waist_curve - 1.5)) / 2.5, 0.0, 1.0) * (yy_ce <= 617).astype(np.float32)
    psk_rgba[:, :, 3] = np.round(psk_rgba[:, :, 3].astype(np.float32) * psk_w).astype(np.uint8)
    psk_pl, ps_ox, ps_oy = place_to_master(psk_rgba, src_cx=BPM_CX, src_top_y=BPM_TOP_Y, sx=BPM_SCALE)
    crimson_pencil_skirt = cut_master_poly(
        psk_pl, ps_ox, ps_oy,
        [(bpmx(392), bpmy(378)), (bpmx(604), bpmy(378)), (bpmx(604), bpmy(618)), (bpmx(392), bpmy(618))],
        feather=1.0,
    )

    ce_pl, ce_ox, ce_oy = place_to_master(ce_rgba, src_cx=BPM_CX, src_top_y=BPM_TOP_Y, sx=BPM_SCALE)
    crimson_thighhighs = {
        "legL": cut_master_poly(ce_pl, ce_ox, ce_oy, [(DST_CX, bpmy(620)), (bpmx(595), bpmy(620)), (bpmx(595), bpmy(1060)), (DST_CX, bpmy(1060))], feather=1.2),
        "legR": cut_master_poly(ce_pl, ce_ox, ce_oy, [(bpmx(400), bpmy(620)), (DST_CX, bpmy(620)), (DST_CX, bpmy(1060)), (bpmx(400), bpmy(1060))], feather=1.2),
    }

    # --- Plate 4: Cozy Hoodie & Lounge Shorts (`outfit_cozy_hoodie.png`) ---
    ch_rgba = extract_clean_studio_plate(pdir / "outfit_cozy_hoodie.png", white_min=250, chroma_max=5, min_bg_area=80)
    yy_ch, xx_ch = np.mgrid[0 : ch_rgba.shape[0], 0 : ch_rgba.shape[1]]
    in_shorts_box = (yy_ch >= 348) & (xx_ch >= 394) & (xx_ch <= 601)

    hood_rgba = ch_rgba.copy()
    hood_rgba[in_shorts_box, 3] = 0
    hood_pl, hd_ox, hd_oy = place_to_master(hood_rgba, src_cx=BPM_CX, src_top_y=BPM_TOP_Y, sx=BPM_SCALE)
    cropped_hoodie = {
        "torso": cut_master_poly(hood_pl, hd_ox, hd_oy, [(bpmx(402), bpmy(148)), (bpmx(594), bpmy(148)), (bpmx(594), bpmy(348)), (bpmx(402), bpmy(348))], feather=1.8),
        "armL": cut_master_poly(hood_pl, hd_ox, hd_oy, [(bpmx(572), bpmy(182)), (bpmx(680), bpmy(182)), (bpmx(680), bpmy(482)), (bpmx(585), bpmy(482))], feather=1.8),
        "armR": cut_master_poly(hood_pl, hd_ox, hd_oy, [(bpmx(316), bpmy(182)), (bpmx(424), bpmy(182)), (bpmx(410), bpmy(482)), (bpmx(316), bpmy(482))], feather=1.8),
    }

    lsh_rgba = ch_rgba.copy()
    lsh_rgba[~in_shorts_box, 3] = 0
    lsh_pl, ls_ox, ls_oy = place_to_master(lsh_rgba, src_cx=BPM_CX, src_top_y=BPM_TOP_Y, sx=BPM_SCALE)
    lounge_shorts = cut_master_poly(
        lsh_pl, ls_ox, ls_oy,
        [(bpmx(394), bpmy(348)), (bpmx(602), bpmy(348)), (bpmx(602), bpmy(530)), (bpmx(394), bpmy(530))],
        feather=1.2,
    )

    # --- Plate 5: Clean Gothic Lower (`lower_gothic_clean.png`: ZERO ghost hands!) ---
    lg_rgba = extract_clean_studio_plate(pdir / "lower_gothic_clean.png", min_bg_area=18)
    lgrf = lg_rgba[:, :, :3].astype(np.float32)
    yy_lg, _ = np.mgrid[0 : lg_rgba.shape[0], 0 : lg_rgba.shape[1]]
    # Strip bare thigh skin between skirt hem and stocking welt so real Body_Leg_L/R skin shows!
    lg_skin = (yy_lg >= 355) & (yy_lg <= 490) & (lgrf[:, :, 0] > 182) & (lgrf[:, :, 1] > 132) & ((lgrf[:, :, 0] - lgrf[:, :, 1]) > 14)

    # Calibrate `lower_gothic_clean.png` (belt y=208 -> waist ym=1735, boots y=1056 -> ym=4695, sx=3.26, sy=3.49)
    lg_sx, lg_sy = 3.26, 3.49
    lg_dst_top = 1735.0 - 208.0 * lg_sy

    def lgx(x: float) -> float:
        return DST_CX + (x - 497.5) * lg_sx

    def lgy(y: float) -> float:
        return lg_dst_top + y * lg_sy

    sk_only = lg_rgba.copy()
    sk_only[lg_skin | (yy_lg > 392), 3] = 0
    sk_g_pl, skg_ox, skg_oy = place_to_master(sk_only, src_cx=497.5, src_top_y=0.0, sx=lg_sx, sy=lg_sy, dst_top_y=lg_dst_top)
    pleated_miniskirt = cut_master_poly(
        sk_g_pl, skg_ox, skg_oy,
        [(lgx(342), lgy(202)), (lgx(654), lgy(202)), (lgx(654), lgy(394)), (lgx(342), lgy(394))],
        feather=1.2,
    )

    stk_only = lg_rgba.copy()
    stk_keep = (~lg_skin) & (yy_lg >= 368) & (yy_lg <= 858)
    stk_only[:, :, 3] = np.round(stk_only[:, :, 3].astype(np.float32) * ndimage.gaussian_filter(stk_keep.astype(np.float32), sigma=0.8)).astype(np.uint8)
    stk_sx = 3.76  # Match body_closeup_hd calf width (ZERO pale skin sliver on calves!)
    stk_pl, stk_ox, stk_oy = place_to_master(stk_only, src_cx=497.5, src_top_y=0.0, sx=stk_sx, sy=lg_sy, dst_top_y=lg_dst_top)
    sy0, sx0 = max(0, stk_oy), max(0, stk_ox)
    sy1, sx1 = min(MASTER_H, stk_oy + stk_pl.shape[0]), min(MASTER_W, stk_ox + stk_pl.shape[1])
    stk_sub = stk_pl[sy0 - stk_oy : sy1 - stk_oy, sx0 - stk_ox : sx1 - stk_ox, 3]
    stk_pl[sy0 - stk_oy : sy1 - stk_oy, sx0 - stk_ox : sx1 - stk_ox, 3] = np.where(body_alpha_dil[sy0:sy1, sx0:sx1], stk_sub, 0)
    sheer_stockings_garter = {
        "legL": cut_master_poly(stk_pl, stk_ox, stk_oy, [(DST_CX, lgy(366)), (DST_CX + 165 * stk_sx, lgy(366)), (DST_CX + 165 * stk_sx, lgy(860)), (DST_CX, lgy(860))], feather=1.2),
        "legR": cut_master_poly(stk_pl, stk_ox, stk_oy, [(DST_CX - 165 * stk_sx, lgy(366)), (DST_CX, lgy(366)), (DST_CX, lgy(860)), (DST_CX - 165 * stk_sx, lgy(860))], feather=1.2),
    }

    bt_only = lg_rgba.copy()
    bt_only[yy_lg < 842, 3] = 0
    bt_pl, bt_ox, bt_oy = place_to_master(bt_only, src_cx=497.5, src_top_y=0.0, sx=lg_sx, sy=lg_sy, dst_top_y=lg_dst_top)
    gothic_boots = {
        "footL": cut_master_poly(bt_pl, bt_ox, bt_oy, [(DST_CX, lgy(840)), (lgx(600), lgy(840)), (lgx(600), lgy(1062)), (DST_CX, lgy(1062))], feather=1.2),
        "footR": cut_master_poly(bt_pl, bt_ox, bt_oy, [(lgx(395), lgy(840)), (DST_CX, lgy(840)), (DST_CX, lgy(1062)), (lgx(395), lgy(1062))], feather=1.2),
    }

    # --- Plate 6: Leather Biker Jacket (`jacket_isolated.png`) ---
    jkt_rgba = extract_clean_studio_plate(pdir / "jacket_isolated.png", min_bg_area=8)
    j_sx, j_sy = 1.96, 1.76
    j_dst_top = 1245.0 - 310.0 * j_sy

    def jkx(x: float) -> float:
        return DST_CX + (x - 507.0) * j_sx

    def jky(y: float) -> float:
        return j_dst_top + y * j_sy

    jkt_pl, j_ox, j_oy = place_to_master(jkt_rgba, src_cx=507.0, src_top_y=0.0, sx=j_sx, sy=j_sy, dst_top_y=j_dst_top)
    # Strip back-neck collar bridge between shoulders (`|xm - 1500| < 420` above sloped collar line)
    j_yy, j_xx = np.mgrid[0 : jkt_pl.shape[0], 0 : jkt_pl.shape[1]]
    xm = j_xx + j_ox
    ym = j_yy + j_oy
    collar_slope = jky(328) + (jky(406) - jky(328)) * np.clip((455.0 - np.abs(xm - DST_CX)) / 145.0, 0.0, 1.0)
    jrf = jkt_pl[:, :, :3].astype(np.float32)
    jkt_pl[(np.abs(xm - DST_CX) < 420) & (ym < collar_slope) & ((jrf[:, :, 2] - jrf[:, :, 0]) > 4), 3] = 0
    # Trim cuff below y_jkt=885 so hands emerge cleanly
    jkt_pl[ym > jky(885), 3] = 0

    biker_jacket = {
        "torso": cut_master_poly(jkt_pl, j_ox, j_oy, [(jkx(250), jky(345)), (jkx(764), jky(345)), (jkx(764), jky(760)), (jkx(250), jky(760))], feather=2.0),
        "armL": cut_master_poly(jkt_pl, j_ox, j_oy, [(jkx(675), jky(305)), (jkx(898), jky(305)), (jkx(898), jky(886)), (jkx(755), jky(886)), (jkx(705), jky(660))], feather=2.0),
        "armR": cut_master_poly(jkt_pl, j_ox, j_oy, [(jkx(116), jky(305)), (jkx(339), jky(305)), (jkx(309), jky(660)), (jkx(259), jky(886)), (jkx(116), jky(886))], feather=2.0),
    }

    # --- Plate 7: Cozy Knit Cardigan (`cardigan_isolated.png`) ---
    cd_rgba = extract_clean_studio_plate(pdir / "cardigan_isolated.png", min_bg_area=12)
    # Remove center back-hem bridge (`x=362..486, y=970..1130`) so front stays open over belly/shorts!
    cd_rgba[965:1140, 366:484, 3] = 0
    cd_sx, cd_sy = 1.98, 1.42
    cd_dst_top = 1090.0 - 250.0 * cd_sy

    def cdx(x: float) -> float:
        return DST_CX + (x - 425.5) * cd_sx

    def cdy(y: float) -> float:
        return cd_dst_top + y * cd_sy

    cd_pl, cd_ox, cd_oy = place_to_master(cd_rgba, src_cx=425.5, src_top_y=0.0, sx=cd_sx, sy=cd_sy, dst_top_y=cd_dst_top)
    oversized_cardigan = {
        "torso": cut_master_poly(cd_pl, cd_ox, cd_oy, [(cdx(195), cdy(245)), (cdx(655), cdy(245)), (cdx(655), cdy(1185)), (cdx(195), cdy(1185))], feather=2.0),
        "armL": cut_master_poly(cd_pl, cd_ox, cd_oy, [(cdx(605), cdy(310)), (cdx(805), cdy(310)), (cdx(805), cdy(1080)), (cdx(635), cdy(1080))], feather=2.0),
        "armR": cut_master_poly(cd_pl, cd_ox, cd_oy, [(cdx(45), cdy(275)), (cdx(245), cdy(275)), (cdx(215), cdy(1080)), (cdx(45), cdy(1080))], feather=2.0),
    }

    return {
        "underwear": lingerie_sets,
        "top": {
            "burgundy_offshoulder": {"torso": burgundy_top},
            "white_shirt_tied": {"torso": white_shirt},
            "silk_camisole": {"torso": silk_camisole},
            "cropped_hoodie": cropped_hoodie,
        },
        "bottom": {
            "pleated_miniskirt": {"pelvis": pleated_miniskirt},
            "denim_shorts": {"pelvis": denim_shorts},
            "crimson_pencil_skirt": {"pelvis": crimson_pencil_skirt},
            "lounge_shorts": {"pelvis": lounge_shorts},
        },
        "outerwear": {
            "biker_jacket": biker_jacket,
            "oversized_cardigan": oversized_cardigan,
        },
        "legwear": {
            "sheer_stockings_garter": sheer_stockings_garter,
            "white_kneehighs": white_kneehighs,
            "crimson_ribbon_thighhighs": crimson_thighhighs,
        },
        "footwear": {
            "gothic_boots": gothic_boots,
            "strap_heels": strap_heels,
        },
    }


# Convenience wrappers used by `tools/build_ai_fullbody_psd.py` for canonical PSD layers
_WARDROBE_CACHE: dict[str, Any] | None = None


def _get_cached_wardrobe() -> dict[str, Any]:
    global _WARDROBE_CACHE
    if _WARDROBE_CACHE is None:
        _WARDROBE_CACHE = build_all_wardrobe_items()
    return _WARDROBE_CACHE


def _render_top(item_id: str) -> dict[str, tuple[int, int, Image.Image]]:
    return _get_cached_wardrobe()["top"][item_id]


def _render_bottom(item_id: str) -> dict[str, tuple[int, int, Image.Image]]:
    return _get_cached_wardrobe()["bottom"][item_id]


def _render_outerwear(item_id: str) -> dict[str, tuple[int, int, Image.Image]]:
    out = _get_cached_wardrobe()["outerwear"][item_id]
    # Provide backward-compatible upperArmL/forearmL keys for PSD merge if needed
    if "armL" in out and "upperArmL" not in out:
        ax_l, ay_l, aim_l = out["armL"]
        ax_r, ay_r, aim_r = out["armR"]
        empty = (DST_CX, 1500, Image.new("RGBA", (4, 4), (0, 0, 0, 0)))
        return {
            **out,
            "upperArmL": (ax_l, ay_l, aim_l),
            "forearmL": empty,
            "upperArmR": (ax_r, ay_r, aim_r),
            "forearmR": empty,
        }
    return out


def _render_legwear(item_id: str) -> dict[str, tuple[int, int, Image.Image]]:
    return _get_cached_wardrobe()["legwear"][item_id]


def _render_footwear(item_id: str) -> dict[str, tuple[int, int, Image.Image]]:
    return _get_cached_wardrobe()["footwear"][item_id]


def export_modular_wardrobe_bundle(
    preview_assets_dir: Path,
    bust_master: tuple[int, int, Image.Image],
) -> dict[str, Any]:
    out_dir = preview_assets_dir / "wardrobe"
    out_dir.mkdir(parents=True, exist_ok=True)
    all_items = _get_cached_wardrobe()

    def save_logical(name: str, master_part: tuple[int, int, Image.Image], tex_scale: float = 0.65) -> dict[str, Any]:
        mx, my, mim = master_part
        tw = max(1, int(round(mim.width * tex_scale)))
        th = max(1, int(round(mim.height * tex_scale)))
        im_lo = resize_premult(mim, tw, th)
        rel = f"wardrobe/{name}.png"
        im_lo.save(preview_assets_dir / rel, format="PNG", optimize=True)
        return {
            "file": rel,
            "x": round(mx * 0.5, 2),
            "y": round(my * 0.5, 2),
            "w": round(mim.width * 0.5, 2),
            "h": round(mim.height * 0.5, 2),
        }

    manifest: dict[str, Any] = {
        "logicalSize": [1500, 2500],
        "joints": {
            "neck": [750.0, round(bhy(235) * 0.5, 2)],
            "torso": [750.0, round(bhy(425) * 0.5, 2)],
            "bust": [750.0, round(bhy(315) * 0.5, 2)],
            "pelvis": [750.0, round(bhy(510) * 0.5, 2)],
            "shoulderL": [round(bhx(522) * 0.5, 2), round(bhy(258) * 0.5, 2)],
            "shoulderR": [round(bhx(329) * 0.5, 2), round(bhy(258) * 0.5, 2)],
            "elbowL": [round(bhx(558) * 0.5, 2), round(bhy(426) * 0.5, 2)],
            "elbowR": [round(bhx(293) * 0.5, 2), round(bhy(426) * 0.5, 2)],
            "wristL": [round(bhx(598) * 0.5, 2), round(bhy(578) * 0.5, 2)],
            "wristR": [round(bhx(253) * 0.5, 2), round(bhy(578) * 0.5, 2)],
            "hipL": [round(bhx(475) * 0.5, 2), round(bhy(580) * 0.5, 2)],
            "hipR": [round(bhx(376) * 0.5, 2), round(bhy(580) * 0.5, 2)],
            "ankleL": [round(bhx(458) * 0.5, 2), round(bhy(1122) * 0.5, 2)],
            "ankleR": [round(bhx(393) * 0.5, 2), round(bhy(1122) * 0.5, 2)],
        },
        "softBodyBust": save_logical("body_bust", bust_master),
        "items": {},
    }

    for slot_id, slot_dict in all_items.items():
        manifest["items"][slot_id] = {}
        for item_id, parts in slot_dict.items():
            manifest["items"][slot_id][item_id] = {
                part_key: save_logical(f"{slot_id}_{item_id}_{part_key}", part_val)
                for part_key, part_val in parts.items()
            }

    (out_dir / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    return manifest
