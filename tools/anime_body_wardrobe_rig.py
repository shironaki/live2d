#!/usr/bin/env python3
"""
Pose-Locked Volumetric Anime Body, Hairstyles & Modular Wardrobe Extractor (v6.0).

Fixes every pixel-level artifact identified in live studio QA:
1. Uses volumetric soft-shaded `body_sculpted_lingerie.png` (992x1064, cx=497.5,
   top_y=15.0, scale=4.240) — slender hourglass waist, soft skin-toned rim shading,
   sweetheart satin bralette + sleek low-rise bikini briefs, separated arms & legs.
2. True interior-color diffusion unmixing on #FFFFFF (`extract_clean_studio_plate`)
   so ZERO white/pinkish staircase fringe appears on dark #0b0810 Obsidian AND
   ZERO dark halo appears on #f7f3f6 Light.
3. Exports unified seamless limb/torso meshes (`body_torso_neck`, `body_arm_l/r`,
   `body_leg_l/r`, `body_bust`) + `hair_short_bob` (`bobBack`, `bobFront`) alongside
   the 15 canonical `02_Body` PSD layers and cleanly segmented modular garments:
   - `biker_jacket`: navy back lining removed from front (`lapelL`, `lapelR`, `armL`, `armR`),
   - `lounge_shorts`: pure heather-grey shorts component (zero black side blocks / hair),
   - `burgundy_offshoulder` & `white_shirt_tied`: split into `torso` + `armL` + `armR`
     so sleeves/straps articulate smoothly with the arms, zero shoulder hair blotches.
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
DST_CX = 1500.0
DST_CROWN_Y = 240.0

# Canonical 992x1064 studio plate calibration (`body_sculpted_lingerie.png` & outfits)
BPM_CX = 497.5
BPM_TOP_Y = 15.0
BPM_SCALE = 4.240

# Head closeup calibration (`head_closeup.png` & `hair_short_bob.png`, 843x1264)
HC_CX = 423.5
HC_TOP_Y = 56.0
HC_SCALE = 0.888


def resize_premult(im: Image.Image, tw: int, th: int) -> Image.Image:
    if tw == im.width and th == im.height:
        return im.copy()
    arr = np.asarray(im, dtype=np.float32)
    a = arr[:, :, 3:4] / 255.0
    prem = np.concatenate([arr[:, :, :3] * a, arr[:, :, 3:4]], axis=2)
    chans = [
        np.asarray(
            Image.fromarray(prem[:, :, c], mode="F").resize((tw, th), Image.Resampling.LANCZOS),
            dtype=np.float32,
        )
        for c in range(4)
    ]
    st = np.stack(chans, axis=2)
    a_out = np.clip(st[:, :, 3:4], 0.0, 255.0)
    denom = np.maximum(a_out / 255.0, 1e-4)
    rgb = np.where(a_out > 0.35, st[:, :, :3] / denom, 0.0)
    return Image.fromarray(
        np.round(np.concatenate([np.clip(rgb, 0.0, 255.0), a_out], axis=2)).astype(np.uint8),
        "RGBA",
    )


def extract_clean_studio_plate(
    path: Path,
    *,
    white_min: int = 244,
    chroma_max: int = 10,
    min_bg_area: int = 24,
    min_fg_area: int = 36,
    protect_boxes: list[tuple[int, int, int, int]] | None = None,
    extra_bg_seeds: list[tuple[int, int]] | None = None,
    erode_fringe_px: float = 0.35,
) -> np.ndarray:
    """Border-connected topological #FFFFFF background extraction + local-ink edge unmixing:
    1. Never punches holes in interior specular skin highlights, white shirt cloth, or white trim.
    2. Unmixes semi-transparent boundary pixels against the local dark lineart ink (5x5 min filter)
       rather than bright interior skin, eliminating 100% of chalky/pink edge stipples on #0b0810
       while keeping crisp, natural anti-aliasing on #f7f3f6."""
    rgb = np.asarray(Image.open(path).convert("RGB")).copy()
    h, w = rgb.shape[:2]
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

    lbl, num_comp = ndimage.label(is_white)
    sizes = np.bincount(lbl.ravel())
    sizes[0] = 0

    # Keep border-connected background + explicit seeds + large pure-#FFFFFF enclosed background loops
    keep_labels = set(
        int(v)
        for v in np.unique(np.concatenate([lbl[0, :], lbl[-1, :], lbl[:, 0], lbl[:, -1]]))
        if v != 0
    )
    if extra_bg_seeds:
        for sx_seed, sy_seed in extra_bg_seeds:
            if 0 <= sy_seed < h and 0 <= sx_seed < w and lbl[sy_seed, sx_seed] != 0:
                keep_labels.add(int(lbl[sy_seed, sx_seed]))
    # Also permit true enclosed studio-background cutouts (between hair strands, armpits, crotch hems)
    # while NEVER touching interior specular highlights on bright skin or white cloth!
    pure_studio = (cmin >= 252) & ((cmax - cmin) <= 4)
    ink_probe = np.stack([ndimage.minimum_filter(rf[:, :, c], size=7) for c in range(3)], axis=2).max(axis=2)
    for cid in range(1, num_comp + 1):
        if cid not in keep_labels and sizes[cid] >= 35:
            comp_m = lbl == cid
            if sizes[cid] >= 340 and float(pure_studio[comp_m].mean()) > 0.72:
                keep_labels.add(cid)
            elif float(pure_studio[comp_m].mean()) > 0.65 and float(np.median(ink_probe[comp_m])) < 115.0:
                # Surrounded by dark hair/garment lineart, NOT bright skin/cloth!
                keep_labels.add(cid)

    bg = np.isin(lbl, list(keep_labels)) & (sizes[lbl] >= min_bg_area)

    # Distance inside foreground from true exterior #FFFFFF background
    dist = ndimage.distance_transform_edt(~bg)

    # Local darkest lineart ink color within 5x5 window along the silhouette edge
    ink_rgb = np.stack([ndimage.minimum_filter(rf[:, :, c], size=5) for c in range(3)], axis=2)

    # Color-to-alpha unmixing in the outer 2.8px anti-aliased boundary: C_obs = a * C_ink + (1 - a) * 255
    rim = (~bg) & (dist < 2.8)
    diff_obs = np.maximum(0.0, 255.0 - rf).max(axis=2)
    diff_ink = np.maximum(36.0, (255.0 - ink_rgb).max(axis=2))
    unmixed_alpha = np.clip(diff_obs / diff_ink, 0.0, 1.0)

    sdf_alpha = np.clip((dist - erode_fringe_px) / 1.35, 0.0, 1.0)
    alpha = np.where(bg, 0.0, 1.0).astype(np.float32)
    alpha[rim] = np.minimum(sdf_alpha[rim], np.clip(unmixed_alpha[rim] * 1.06, 0.0, 1.0))

    # Algebraically unmix #FFFFFF out of semi-transparent rim pixels toward local lineart ink!
    a_safe = np.maximum(alpha, 0.08)[:, :, None]
    unmixed_rgb = np.clip((rf - (1.0 - a_safe) * 255.0) / a_safe, 0.0, 255.0)
    unmixed_rgb = np.minimum(unmixed_rgb, rf)  # Removing white can only darken or keep RGB
    rim_w = np.clip((2.8 - dist) / 1.8, 0.0, 1.0)[:, :, None]
    target_rim_rgb = unmixed_rgb * 0.65 + ink_rgb * 0.35
    clean_rgb = np.where(rim[:, :, None], rf * (1.0 - rim_w) + target_rim_rgb * rim_w, rf)

    out = np.zeros((h, w, 4), dtype=np.uint8)
    out[:, :, :3] = np.round(np.clip(clean_rgb, 0.0, 255.0)).astype(np.uint8)
    out[:, :, 3] = np.round(np.clip(alpha, 0.0, 1.0) * 255.0).astype(np.uint8)

    lbl_fg, _ = ndimage.label(out[:, :, 3] > 12)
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
    feather: float = 1.8,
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
        return int(DST_CX), int(DST_CROWN_Y + 200), Image.new("RGBA", (4, 4), (0, 0, 0, 0))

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


def cut_capsule_limb_master(
    placed: np.ndarray,
    ox: int,
    oy: int,
    poly_master: list[tuple[float, float]],
    caps_master: list[tuple[float, float, float]],
    feather: float = 1.4,
) -> tuple[int, int, Image.Image]:
    """Slice a limb segment with rounded anatomical joint caps (`caps_master = [(cx, cy, radius), ...]`)
    so Live2D Cubism rotation deformers and segmented 2D rigs rotate around shoulder/elbow/wrist/knee/ankle
    pivots with zero angular wedge gaps."""
    ph, pw = placed.shape[:2]
    xs = [p[0] for p in poly_master] + [c[0] - c[2] for c in caps_master] + [c[0] + c[2] for c in caps_master]
    ys = [p[1] for p in poly_master] + [c[1] - c[2] for c in caps_master] + [c[1] + c[2] for c in caps_master]
    pad = int(math.ceil(feather * 3 + 8))
    mx0 = max(16, int(math.floor(min(xs))) - pad)
    my0 = max(16, int(math.floor(min(ys))) - pad)
    mx1 = min(MASTER_W - 16, int(math.ceil(max(xs))) + pad)
    my1 = min(MASTER_H - 16, int(math.ceil(max(ys))) + pad)

    sx0 = max(0, mx0 - ox)
    sy0 = max(0, my0 - oy)
    sx1 = min(pw, mx1 - ox)
    sy1 = min(ph, my1 - oy)
    if sx1 <= sx0 or sy1 <= sy0:
        return int(DST_CX), int(DST_CROWN_Y + 200), Image.new("RGBA", (4, 4), (0, 0, 0, 0))

    sub = placed[sy0:sy1, sx0:sx1].copy()
    sub_ox = ox + sx0
    sub_oy = oy + sy0

    mask_im = Image.new("L", (sx1 - sx0, sy1 - sy0), 0)
    draw = ImageDraw.Draw(mask_im)
    draw.polygon([(x - sub_ox, y - sub_oy) for x, y in poly_master], fill=255)
    for cx, cy, r in caps_master:
        lx = cx - sub_ox
        ly = cy - sub_oy
        draw.ellipse((lx - r, ly - r, lx + r, ly + r), fill=255)

    m = np.asarray(mask_im, dtype=np.float32) / 255.0
    if feather > 0.1:
        m = ndimage.gaussian_filter(m, sigma=feather)
    sub[:, :, 3] = np.round(sub[:, :, 3].astype(np.float32) * m).astype(np.uint8)

    ay, ax = np.where(sub[:, :, 3] >= 3)
    if len(ax) == 0:
        return sub_ox, sub_oy, Image.new("RGBA", (4, 4), (0, 0, 0, 0))
    x0, y0, x1, y1 = int(ax.min()), int(ay.min()), int(ax.max()) + 1, int(ay.max()) + 1
    return sub_ox + x0, sub_oy + y0, Image.fromarray(sub[y0:y1, x0:x1].copy(), "RGBA")


def bpmx(x: float) -> float:
    return DST_CX + (x - BPM_CX) * BPM_SCALE


def bpmy(y: float) -> float:
    return DST_CROWN_Y + (y - BPM_TOP_Y) * BPM_SCALE


def _inpaint_masked_rgba(rgba: np.ndarray, mask: np.ndarray, sigma: float = 9.0) -> np.ndarray:
    """Smoothly diffuse surrounding non-masked foreground colors into `mask`."""
    if not np.any(mask):
        return rgba.copy()
    out = rgba.copy()
    valid = (rgba[:, :, 3] > 140) & (~mask)
    w = valid.astype(np.float32)
    wb = ndimage.gaussian_filter(w, sigma=sigma) + 1e-5
    blend = ndimage.gaussian_filter(mask.astype(np.float32), sigma=2.0)
    blend = np.where(rgba[:, :, 3] > 40, np.clip(blend * 1.25, 0.0, 1.0), 0.0)
    for c in range(3):
        diffused = ndimage.gaussian_filter(rgba[:, :, c].astype(np.float32) * w, sigma=sigma) / wb
        cur = out[:, :, c].astype(np.float32)
        out[:, :, c] = np.round(np.clip(cur * (1.0 - blend) + diffused * blend, 0.0, 255.0)).astype(np.uint8)
    return out


# ==============================================================================
# 1. VOLUMETRIC SCULPTED BASE BODY + 3 LINGERIE SETS + SEAMLESS SKINNING MESHES
# ==============================================================================

_BODY_CACHE: dict[str, Any] | None = None


def build_all_body_layers(
    plates_dir: Path | None = None,
) -> tuple[
    dict[str, tuple[int, int, Image.Image]],
    tuple[int, int, Image.Image],
    dict[str, dict[str, tuple[int, int, Image.Image]]],
]:
    global _BODY_CACHE
    pdir = (plates_dir or (Path(__file__).resolve().parents[1] / "artwork/source/plates")).resolve()
    if _BODY_CACHE is not None and _BODY_CACHE.get("pdir") == str(pdir):
        return _BODY_CACHE["psd_layers"], _BODY_CACHE["bust_sub"], _BODY_CACHE["lingerie_sets"]

    bsl_rgba = extract_clean_studio_plate(pdir / "body_sculpted_lingerie.png", min_bg_area=12, erode_fringe_px=1.35)

    # Extend neck column upward behind Face_Base jaw (y_src = 118..162) and clear faceless mannequin head above y=156
    neck_sample = bsl_rgba[164:174, 482:513, :3].astype(np.float32).mean(axis=(0, 1))
    bsl_rgba[:157, :, 3] = 0
    for y_ext in range(118, 160):
        t = np.clip((160.0 - y_ext) / 42.0, 0.0, 1.0)
        col = np.clip(neck_sample * (1.0 - 0.07 * t), 0.0, 255.0)
        bsl_rgba[y_ext, 479:516, :3] = np.round(col).astype(np.uint8)
        bsl_rgba[y_ext, 479:516, 3] = 255

    # Harmonize skin tone gently to match Face_Base luminous porcelain ([251, 229, 224])
    rf = bsl_rgba[:, :, :3].astype(np.float32)
    yy, xx = np.mgrid[0 : bsl_rgba.shape[0], 0 : bsl_rgba.shape[1]]
    skin_m = (bsl_rgba[:, :, 3] > 160) & (rf[:, :, 0] > 185) & (rf[:, :, 1] > 130)
    if np.any(skin_m):
        # Measure bright mid-torso skin and align hue/warmth seamlessly with Face_Base
        mid_skin = rf[(yy >= 340) & (yy <= 410) & (xx >= 465) & (xx <= 530)]
        cur_med = np.median(mid_skin, axis=0) if len(mid_skin) else np.array([251.0, 228.0, 221.0])
        target_med = np.array([251.0, 229.0, 224.0], dtype=np.float32)
        gain = np.clip(target_med / np.maximum(cur_med, 1.0), 0.95, 1.05)
        sw = ndimage.gaussian_filter(skin_m.astype(np.float32), sigma=1.5)[:, :, None]
        bsl_rgba[:, :, :3] = np.round(rf * (1.0 - sw) + np.clip(rf * gain[None, None, :], 0, 255) * sw).astype(np.uint8)

    # 1. Extract sculpted satin sweetheart bralette (`bra`) & low-rise bikini (`panties`)
    rf2 = bsl_rgba[:, :, :3].astype(np.float32)
    is_dark_satin = (bsl_rgba[:, :, 3] > 140) & (
        (rf2.max(axis=2) < 155) & ((rf2[:, :, 0] - rf2[:, :, 2]) < 26)
    )
    bra_mask = is_dark_satin & (yy >= 232) & (yy <= 332) & (xx >= 425) & (xx <= 570)
    pan_mask = is_dark_satin & (yy >= 428) & (yy <= 510) & (xx >= 404) & (xx <= 592)

    def make_lingerie_rgba(mask_bool: np.ndarray, style: str) -> np.ndarray:
        a_soft = ndimage.gaussian_filter(mask_bool.astype(np.float32), sigma=0.65)
        out = np.zeros_like(bsl_rgba)
        lum = np.clip(rf2.mean(axis=2) / 92.0, 0.0, 1.25)
        if style == "classic_black":
            out[:, :, :3] = bsl_rgba[:, :, :3]
        elif style == "crimson_lace":
            out[:, :, 0] = np.round(np.clip(72.0 + lum * 112.0, 0, 255)).astype(np.uint8)
            out[:, :, 1] = np.round(np.clip(8.0 + lum * 26.0, 0, 255)).astype(np.uint8)
            out[:, :, 2] = np.round(np.clip(24.0 + lum * 48.0, 0, 255)).astype(np.uint8)
        else:  # pure_white pearl satin
            out[:, :, 0] = np.round(np.clip(218.0 + lum * 36.0, 0, 255)).astype(np.uint8)
            out[:, :, 1] = np.round(np.clip(214.0 + lum * 38.0, 0, 255)).astype(np.uint8)
            out[:, :, 2] = np.round(np.clip(224.0 + lum * 30.0, 0, 255)).astype(np.uint8)
        out[:, :, 3] = np.round(
            np.clip(a_soft * 1.18, 0, 1) * (bsl_rgba[:, :, 3].astype(np.float32) / 255.0) * 255.0
        ).astype(np.uint8)
        return out

    lingerie_sets: dict[str, dict[str, tuple[int, int, Image.Image]]] = {}
    for style in ("classic_black", "crimson_lace", "pure_white"):
        bra_pl, b_ox, b_oy = place_to_master(
            make_lingerie_rgba(bra_mask, style), src_cx=BPM_CX, src_top_y=BPM_TOP_Y, sx=BPM_SCALE
        )
        pan_pl, p_ox, p_oy = place_to_master(
            make_lingerie_rgba(pan_mask, style), src_cx=BPM_CX, src_top_y=BPM_TOP_Y, sx=BPM_SCALE
        )
        lingerie_sets[style] = {
            "bra": cut_master_poly(
                bra_pl, b_ox, b_oy,
                [(bpmx(422), bpmy(230)), (bpmx(573), bpmy(230)), (bpmx(573), bpmy(335)), (bpmx(422), bpmy(335))],
                feather=0.9,
            ),
            "panties": cut_master_poly(
                pan_pl, p_ox, p_oy,
                [(bpmx(402), bpmy(425)), (bpmx(594), bpmy(425)), (bpmx(594), bpmy(512)), (bpmx(402), bpmy(512))],
                feather=0.9,
            ),
        }

    # 2. Smoothly replace satin cloth on raw `02_Body` with 3D-shaded porcelain skin
    #    so V-necks, crop tops, and low-waist bottoms NEVER show black cloth edges!
    cloth_dil = ndimage.binary_dilation(bra_mask | pan_mask, iterations=7)
    body_skin_coarse = _inpaint_masked_rgba(bsl_rgba, cloth_dil, sigma=24.0)
    body_skin_fine = _inpaint_masked_rgba(bsl_rgba, cloth_dil, sigma=9.5)
    blend_m = ndimage.gaussian_filter(cloth_dil.astype(np.float32), sigma=6.0)[:, :, None]
    body_skin_only = body_skin_fine.copy()
    body_skin_only[:, :, :3] = np.round(
        body_skin_fine[:, :, :3].astype(np.float32) * (1.0 - 0.65 * blend_m)
        + body_skin_coarse[:, :, :3].astype(np.float32) * (0.65 * blend_m)
    ).astype(np.uint8)
    # Preserve exact outer body contour alpha from `bsl_rgba`!
    body_skin_only[:, :, 3] = bsl_rgba[:, :, 3]

    # Add soft anatomical underbust, clavicle & patella blush accents onto skin-only body
    in_body = body_skin_only[:, :, 3] > 160
    underbust_arc = (
        in_body
        & (np.abs(yy - (312.0 + 6.0 * np.cos((xx - BPM_CX) / 28.0 * np.pi))) < 3.0)
        & (np.abs(xx - BPM_CX) < 56)
        & (np.abs(xx - BPM_CX) > 6)
    )
    clavicle_arc = (
        in_body
        & (np.abs(yy - (196.0 - 4.5 * np.clip((np.abs(xx - BPM_CX) - 10.0) / 42.0, 0.0, 1.0))) < 1.8)
        & (np.abs(xx - BPM_CX) > 12)
        & (np.abs(xx - BPM_CX) < 52)
    )
    knee_blush = (
        in_body
        & (((np.abs(xx - BPM_CX) - 30.0) / 14.0) ** 2 + ((yy - 712.0) / 18.0) ** 2 <= 1.0)
    )
    ub_w = (
        ndimage.gaussian_filter(underbust_arc.astype(np.float32), sigma=2.2) * 0.24
        + ndimage.gaussian_filter(clavicle_arc.astype(np.float32), sigma=1.6) * 0.16
        + ndimage.gaussian_filter(knee_blush.astype(np.float32), sigma=4.5) * 0.09
    )[:, :, None]
    bsf = body_skin_only[:, :, :3].astype(np.float32)
    shade_col = np.array([216.0, 158.0, 156.0])[None, None, :]
    body_skin_only[:, :, :3] = np.round(bsf * (1.0 - ub_w) + shade_col * ub_w).astype(np.uint8)

    placed_body, ox, oy = place_to_master(body_skin_only, src_cx=BPM_CX, src_top_y=BPM_TOP_Y, sx=BPM_SCALE)

    # 3. Build 5 Unified Seamless High-DPI Skinning Meshes for WebGL2 / Triangle Mesh Runtime:
    #    - Torso+Neck+Pelvis (arms & lower legs cleanly separated at armpits & hip sockets!)
    #    - ArmL (ShoulderL -> HandL, single unbroken mesh!)
    #    - ArmR (ShoulderR -> HandR, single unbroken mesh!)
    #    - LegL (ThighL -> FootL, single unbroken mesh!)
    #    - LegR (ThighR -> FootR, single unbroken mesh!)
    torso_poly = [
        (bpmx(455), bpmy(118)),
        (bpmx(540), bpmy(118)),
        (bpmx(582), bpmy(196)),
        (bpmx(574), bpmy(255)),
        (bpmx(563), bpmy(295)),
        (bpmx(556), bpmy(360)),
        (bpmx(602), bpmy(448)),
        (bpmx(602), bpmy(516)),
        (bpmx(497.5), bpmy(520)),
        (bpmx(393), bpmy(516)),
        (bpmx(393), bpmy(448)),
        (bpmx(439), bpmy(360)),
        (bpmx(432), bpmy(295)),
        (bpmx(421), bpmy(255)),
        (bpmx(413), bpmy(196)),
    ]
    arm_l_poly = [
        (bpmx(562), bpmy(194)),
        (bpmx(615), bpmy(194)),
        (bpmx(690), bpmy(530)),
        (bpmx(690), bpmy(592)),
        (bpmx(618), bpmy(592)),
        (bpmx(592), bpmy(430)),
        (bpmx(564), bpmy(294)),
    ]
    arm_r_poly = [
        (bpmx(380), bpmy(194)),
        (bpmx(433), bpmy(194)),
        (bpmx(431), bpmy(294)),
        (bpmx(403), bpmy(430)),
        (bpmx(377), bpmy(592)),
        (bpmx(305), bpmy(592)),
        (bpmx(305), bpmy(530)),
    ]
    leg_l_poly = [
        (bpmx(497.5), bpmy(492)),
        (bpmx(598), bpmy(492)),
        (bpmx(585), bpmy(1063)),
        (bpmx(497.5), bpmy(1063)),
    ]
    leg_r_poly = [
        (bpmx(397), bpmy(492)),
        (bpmx(497.5), bpmy(492)),
        (bpmx(497.5), bpmy(1063)),
        (bpmx(410), bpmy(1063)),
    ]

    seamless_meshes = {
        "torso": cut_master_poly(placed_body, ox, oy, torso_poly, feather=2.2),
        "armL": cut_master_poly(placed_body, ox, oy, arm_l_poly, feather=2.0),
        "armR": cut_master_poly(placed_body, ox, oy, arm_r_poly, feather=2.0),
        "legL": cut_master_poly(placed_body, ox, oy, leg_l_poly, feather=2.0),
        "legR": cut_master_poly(placed_body, ox, oy, leg_r_poly, feather=2.0),
    }

    # 4. Also slice the 15 canonical `02_Body` layers for the 92-layer PSD contract
    psd_layers: dict[str, tuple[int, int, Image.Image]] = {
        "Body_Neck": cut_master_poly(
            placed_body, ox, oy,
            [(bpmx(455), bpmy(118)), (bpmx(540), bpmy(118)), (bpmx(575), bpmy(212)), (bpmx(420), bpmy(212))],
            feather=2.2,
        ),
        "Body_Torso": cut_master_poly(
            placed_body, ox, oy,
            [
                (bpmx(420), bpmy(195)), (bpmx(575), bpmy(195)),
                (bpmx(564), bpmy(295)), (bpmx(556), bpmy(385)),
                (bpmx(439), bpmy(385)), (bpmx(431), bpmy(295)),
            ],
            feather=2.4,
        ),
        "Body_Shoulder_L": cut_master_poly(
            placed_body, ox, oy,
            [(bpmx(560), bpmy(194)), (bpmx(608), bpmy(194)), (bpmx(608), bpmy(268)), (bpmx(560), bpmy(268))],
            feather=2.2,
        ),
        "Body_Shoulder_R": cut_master_poly(
            placed_body, ox, oy,
            [(bpmx(387), bpmy(194)), (bpmx(435), bpmy(194)), (bpmx(435), bpmy(268)), (bpmx(387), bpmy(268))],
            feather=2.2,
        ),
        "Body_UpperArm_L": cut_capsule_limb_master(
            placed_body, ox, oy,
            [(bpmx(564), bpmy(248)), (bpmx(618), bpmy(248)), (bpmx(634), bpmy(378)), (bpmx(578), bpmy(378))],
            [(1764.0, 1036.0, 56.0), (1928.0, 1548.0, 54.0)],
            feather=1.5,
        ),
        "Body_UpperArm_R": cut_capsule_limb_master(
            placed_body, ox, oy,
            [(bpmx(377), bpmy(248)), (bpmx(431), bpmy(248)), (bpmx(417), bpmy(378)), (bpmx(361), bpmy(378))],
            [(1236.0, 1036.0, 56.0), (1072.0, 1548.0, 54.0)],
            feather=1.5,
        ),
        "Body_Forearm_L": cut_capsule_limb_master(
            placed_body, ox, oy,
            [(bpmx(582), bpmy(374)), (bpmx(642), bpmy(374)), (bpmx(670), bpmy(496)), (bpmx(614), bpmy(496))],
            [(1928.0, 1548.0, 54.0), (2076.0, 1990.0, 38.0)],
            feather=1.4,
        ),
        "Body_Forearm_R": cut_capsule_limb_master(
            placed_body, ox, oy,
            [(bpmx(353), bpmy(374)), (bpmx(413), bpmy(374)), (bpmx(381), bpmy(496)), (bpmx(325), bpmy(496))],
            [(1072.0, 1548.0, 54.0), (924.0, 1990.0, 38.0)],
            feather=1.4,
        ),
        "Body_Hand_L": cut_capsule_limb_master(
            placed_body, ox, oy,
            [(bpmx(622), bpmy(494)), (bpmx(690), bpmy(494)), (bpmx(690), bpmy(592)), (bpmx(622), bpmy(592))],
            [(2076.0, 1990.0, 38.0)],
            feather=1.3,
        ),
        "Body_Hand_R": cut_capsule_limb_master(
            placed_body, ox, oy,
            [(bpmx(305), bpmy(494)), (bpmx(373), bpmy(494)), (bpmx(373), bpmy(592)), (bpmx(305), bpmy(592))],
            [(924.0, 1990.0, 38.0)],
            feather=1.3,
        ),
        "Body_LowerBody": cut_master_poly(
            placed_body, ox, oy,
            [(bpmx(434), bpmy(372)), (bpmx(561), bpmy(372)), (bpmx(596), bpmy(515)), (bpmx(497.5), bpmy(522)), (bpmx(399), bpmy(515))],
            feather=2.2,
        ),
        "Body_Leg_L": cut_master_poly(
            placed_body, ox, oy,
            [(bpmx(497.5), bpmy(498)), (bpmx(598), bpmy(498)), (bpmx(568), bpmy(945)), (bpmx(497.5), bpmy(945))],
            feather=2.0,
        ),
        "Body_Leg_R": cut_master_poly(
            placed_body, ox, oy,
            [(bpmx(397), bpmy(498)), (bpmx(497.5), bpmy(498)), (bpmx(497.5), bpmy(945)), (bpmx(427), bpmy(945))],
            feather=2.0,
        ),
        "Body_Foot_L": cut_master_poly(
            placed_body, ox, oy,
            [(bpmx(497.5), bpmy(932)), (bpmx(565), bpmy(932)), (bpmx(565), bpmy(1063)), (bpmx(497.5), bpmy(1063))],
            feather=1.8,
        ),
        "Body_Foot_R": cut_master_poly(
            placed_body, ox, oy,
            [(bpmx(430), bpmy(932)), (bpmx(497.5), bpmy(932)), (bpmx(497.5), bpmy(1063)), (bpmx(430), bpmy(1063))],
            feather=1.8,
        ),
    }

    bust_sub = cut_master_poly(
        placed_body, ox, oy,
        [(bpmx(424), bpmy(226)), (bpmx(571), bpmy(226)), (bpmx(571), bpmy(336)), (bpmx(424), bpmy(336))],
        feather=3.8,
    )

    # Master silhouette mask for clipping garments cleanly
    body_alpha_master = np.zeros((MASTER_H, MASTER_W), dtype=bool)
    by0, bx0 = max(0, oy), max(0, ox)
    by1, bx1 = min(MASTER_H, oy + placed_body.shape[0]), min(MASTER_W, ox + placed_body.shape[1])
    body_alpha_master[by0:by1, bx0:bx1] = placed_body[by0 - oy : by1 - oy, bx0 - ox : bx1 - ox, 3] > 55

    _BODY_CACHE = {
        "pdir": str(pdir),
        "psd_layers": psd_layers,
        "bust_sub": bust_sub,
        "lingerie_sets": lingerie_sets,
        "seamless_meshes": seamless_meshes,
        "body_alpha_master": body_alpha_master,
        "bsl_clean": bsl_rgba,
    }
    return psd_layers, bust_sub, lingerie_sets


# ==============================================================================
# 2. CLEANLY SEGMENTED MODULAR GARMENTS & SHORT BOB HAIRSTYLE
# ==============================================================================

_WARDROBE_CACHE: dict[str, Any] | None = None


def build_all_wardrobe_items(
    plates_dir: Path | None = None,
) -> dict[str, dict[str, dict[str, tuple[int, int, Image.Image]]]]:
    global _WARDROBE_CACHE
    pdir = (plates_dir or (Path(__file__).resolve().parents[1] / "artwork/source/plates")).resolve()
    if _WARDROBE_CACHE is not None and _WARDROBE_CACHE.get("pdir") == str(pdir):
        return _WARDROBE_CACHE["items"]

    build_all_body_layers(pdir)
    assert _BODY_CACHE is not None
    lingerie_sets = _BODY_CACHE["lingerie_sets"]
    body_alpha_master = _BODY_CACHE["body_alpha_master"]
    body_alpha_dil = ndimage.binary_dilation(body_alpha_master, iterations=4)
    bsl_clean = _BODY_CACHE["bsl_clean"]

    # Source-space body mask (992x1064) for clean arm/torso/hip clipping!
    bsl_fg_src = ndimage.binary_dilation(bsl_clean[:, :, 3] > 50, iterations=3)

    # --- Plate 1: Burgundy Off-Shoulder Crop Top (`torso_no_jacket_clean.png`) ---
    # Split into `torso` + `armL` + `armR` AND clip strictly to `bsl_fg_src` so ZERO hair blotches float outside shoulders!
    tnj_rgba = extract_clean_studio_plate(
        pdir / "torso_no_jacket_clean.png",
        min_bg_area=14,
        protect_boxes=[(478, 160, 516, 195), (478, 382, 518, 422)],
    )
    trf = tnj_rgba[:, :, :3].astype(np.float32)
    yy_t, xx_t = np.mgrid[0 : tnj_rgba.shape[0], 0 : tnj_rgba.shape[1]]
    on_outer_shoulder = np.abs(xx_t - BPM_CX) > 64.0
    is_burgundy_fabric = (
        (tnj_rgba[:, :, 3] > 60)
        & bsl_fg_src
        & (yy_t >= 218)
        & (yy_t <= 346)
        & (xx_t >= 390)
        & (xx_t <= 605)
        & ((trf[:, :, 0] - trf[:, :, 1]) > 19.0)
        & ((trf[:, :, 0] - trf[:, :, 2]) > 9.0)
        & (trf[:, :, 0] >= 34.0)
        & (~(on_outer_shoulder & (yy_t < 236) & (trf[:, :, 0] < 72.0)))
        & (~((trf[:, :, 0] > 182) & (trf[:, :, 1] > 120)))
    )
    # Remove any isolated tiny hair speckles on outer sleeves
    lbl_burg, _ = ndimage.label(is_burgundy_fabric)
    sz_burg = np.bincount(lbl_burg.ravel())
    sz_burg[0] = 0
    is_burgundy_fabric = sz_burg[lbl_burg] >= 90
    # Inpaint thin dark front-lock hair shadows crossing upper chest of burgundy top
    top_clean = _inpaint_masked_rgba(
        tnj_rgba,
        is_burgundy_fabric & (trf[:, :, 0] < 58) & (yy_t < 290),
        sigma=7.5,
    )
    top_keep = ndimage.gaussian_filter(ndimage.binary_dilation(is_burgundy_fabric, iterations=1).astype(np.float32), sigma=0.70)
    top_clean[:, :, 3] = np.round(top_clean[:, :, 3].astype(np.float32) * np.where(bsl_clean[:, :, 3] > 50, top_keep, 0.0)).astype(np.uint8)
    tnj_pl, tnj_ox, tnj_oy = place_to_master(top_clean, src_cx=496.5, src_top_y=BPM_TOP_Y, sx=BPM_SCALE)

    burgundy_offshoulder = {
        "torso": cut_master_poly(
            tnj_pl, tnj_ox, tnj_oy,
            [(bpmx(428), bpmy(215)), (bpmx(567), bpmy(215)), (bpmx(562), bpmy(348)), (bpmx(433), bpmy(348))],
            feather=1.5,
        ),
        "armL": cut_master_poly(
            tnj_pl, tnj_ox, tnj_oy,
            [(bpmx(560), bpmy(215)), (bpmx(608), bpmy(215)), (bpmx(608), bpmy(292)), (bpmx(560), bpmy(292))],
            feather=1.5,
        ),
        "armR": cut_master_poly(
            tnj_pl, tnj_ox, tnj_oy,
            [(bpmx(387), bpmy(215)), (bpmx(435), bpmy(215)), (bpmx(435), bpmy(292)), (bpmx(387), bpmy(292))],
            feather=1.5,
        ),
    }

    # --- Plate 2: Casual Street (`outfit_casual_street.png`) ---
    # Split `white_shirt_tied` into `torso` + `armL` + `armR` so sleeves rotate with arms!
    cs_rgba = extract_clean_studio_plate(
        pdir / "outfit_casual_street.png",
        white_min=251,
        chroma_max=4,
        min_bg_area=30,
        extra_bg_seeds=[(497, 514)],
    )
    yy_cs, xx_cs = np.mgrid[0 : cs_rgba.shape[0], 0 : cs_rgba.shape[1]]
    csrf = cs_rgba[:, :, :3].astype(np.float32)
    is_skin_cs = (csrf[:, :, 0] > 205) & (csrf[:, :, 1] > 166) & ((csrf[:, :, 0] - csrf[:, :, 1]) > 14)
    vneck_open = (
        (yy_cs >= 150)
        & (yy_cs <= 232)
        & (np.abs(xx_cs - BPM_CX) < (26.0 * np.clip(1.0 - (yy_cs - 152.0) / 80.0, 0.10, 1.0)))
    )
    # Remove dark hair strands outside shirt & inpaint any dark hair lock inside white shirt shoulders!
    outer_hair_cs = (csrf.max(axis=2) < 105) & (
        (yy_cs < 176)
        | ((yy_cs > 296) & (np.abs(xx_cs - BPM_CX) > 74))
        | (np.abs(xx_cs - BPM_CX) > 168)
    )
    shirt_mask_cs = (cs_rgba[:, :, 3] > 35) & (~is_skin_cs) & (~vneck_open) & (~outer_hair_cs) & (yy_cs >= 156) & (yy_cs <= 364)
    # Inpaint dark front-hair tips resting on the white collar (`csrf.max < 130` inside `shirt_mask_cs`)
    cs_shirt_clean = _inpaint_masked_rgba(
        cs_rgba,
        shirt_mask_cs & (csrf.max(axis=2) < 135) & (yy_cs < 275),
        sigma=8.5,
    )
    cs_shirt_clean[:, :, 3] = np.round(
        cs_shirt_clean[:, :, 3].astype(np.float32)
        * ndimage.gaussian_filter(shirt_mask_cs.astype(np.float32), sigma=0.75)
    ).astype(np.uint8)
    cs_pl, cs_ox, cs_oy = place_to_master(cs_shirt_clean, src_cx=BPM_CX, src_top_y=BPM_TOP_Y, sx=BPM_SCALE)

    white_shirt_tied = {
        "torso": cut_master_poly(
            cs_pl, cs_ox, cs_oy,
            [(bpmx(426), bpmy(154)), (bpmx(569), bpmy(154)), (bpmx(566), bpmy(365)), (bpmx(429), bpmy(365))],
            feather=1.6,
        ),
        "armL": cut_master_poly(
            cs_pl, cs_ox, cs_oy,
            [(bpmx(562), bpmy(168)), (bpmx(670), bpmy(168)), (bpmx(670), bpmy(304)), (bpmx(562), bpmy(304))],
            feather=1.6,
        ),
        "armR": cut_master_poly(
            cs_pl, cs_ox, cs_oy,
            [(bpmx(325), bpmy(168)), (bpmx(433), bpmy(168)), (bpmx(433), bpmy(304)), (bpmx(325), bpmy(304))],
            feather=1.6,
        ),
    }

    # Denim shorts (`y = 368..532`, strictly blue-indigo denim chroma `B > R + 6` or waistband button!)
    is_denim = (
        (cs_rgba[:, :, 3] > 40)
        & (~is_skin_cs)
        & (yy_cs >= 368)
        & (yy_cs <= 532)
        & (xx_cs >= 390)
        & (xx_cs <= 605)
        & (~((csrf.min(axis=2) > 224) & (yy_cs >= 492) & (np.abs(xx_cs - BPM_CX) <= 16)))
        & (~((csrf.max(axis=2) < 68) & ((xx_cs < 402) | (xx_cs > 593) | ((yy_cs >= 506) & (np.abs(xx_cs - BPM_CX) < 8)))))
    )
    # Zero out any pure-white studio background pixels under the crotch before inpainting seam!
    crotch_white_bg = (csrf.min(axis=2) > 218) & ((csrf.max(axis=2) - csrf.min(axis=2)) < 14) & (yy_cs >= 488) & (np.abs(xx_cs - BPM_CX) <= 18)
    cs_rgba_clean_crotch = cs_rgba.copy()
    cs_rgba_clean_crotch[crotch_white_bg, 3] = 0
    is_denim = is_denim & (~crotch_white_bg)
    crotch_gap = (yy_cs >= 482) & (yy_cs <= 492) & (np.abs(xx_cs - BPM_CX) <= 5) & (~is_denim)
    cs_dn = _inpaint_masked_rgba(cs_rgba_clean_crotch, crotch_gap, sigma=5.0)
    is_denim_closed = is_denim | crotch_gap
    cs_dn[:, :, 3] = np.round(
        np.where(is_denim_closed, 255.0, 0.0)
        * ndimage.gaussian_filter(is_denim_closed.astype(np.float32), sigma=0.70)
    ).astype(np.uint8)
    dn_pl, dn_ox, dn_oy = place_to_master(cs_dn, src_cx=BPM_CX, src_top_y=BPM_TOP_Y, sx=BPM_SCALE * 1.02)
    denim_shorts = {
        "pelvis": cut_master_poly(
            dn_pl, dn_ox, dn_oy,
            [(bpmx(386), bpmy(366)), (bpmx(609), bpmy(366)), (bpmx(609), bpmy(534)), (bpmx(386), bpmy(534))],
            feather=1.0,
        ),
    }

    # White ribbed thigh-high socks (`legL`, `legR`) + Mary-Jane strap heels (`footL`, `footR`)
    is_maryjane = (yy_cs >= 942) & (csrf[:, :, 0] < 138) & (csrf[:, :, 1] < 68)
    is_sock_cs = (
        (cs_rgba[:, :, 3] > 35)
        & (~is_skin_cs)
        & (~ndimage.binary_dilation(is_maryjane, iterations=1))
        & (yy_cs >= 570)
        & (yy_cs <= 1055)
        & (xx_cs >= 402)
        & (xx_cs <= 593)
        & (~((csrf.max(axis=2) < 75) & (yy_cs < 640)))
    )
    cs_socks = cs_rgba.copy()
    cs_socks[:, :, 3] = np.round(
        cs_socks[:, :, 3].astype(np.float32) * ndimage.gaussian_filter(is_sock_cs.astype(np.float32), sigma=0.75)
    ).astype(np.uint8)
    socks_pl, sk_ox, sk_oy = place_to_master(cs_socks, src_cx=BPM_CX, src_top_y=BPM_TOP_Y, sx=BPM_SCALE * 1.035, sy=BPM_SCALE)

    # Complete barefoot sock toes & outer calf contour smoothly inside `body_alpha_master`
    ym_sk, xm_sk = np.mgrid[0 : socks_pl.shape[0], 0 : socks_pl.shape[1]]
    ym_sk_f = ym_sk + sk_oy
    xm_sk_f = xm_sk + sk_ox
    wy0, wx0 = max(0, sk_oy), max(0, sk_ox)
    wy1, wx1 = min(MASTER_H, sk_oy + socks_pl.shape[0]), min(MASTER_W, sk_ox + socks_pl.shape[1])
    foot_sil = np.zeros(socks_pl.shape[:2], dtype=bool)
    foot_sil[wy0 - sk_oy : wy1 - sk_oy, wx0 - sk_ox : wx1 - sk_ox] = body_alpha_master[wy0:wy1, wx0:wx1]
    # Replace lower foot region (`ym >= 4260`, where Mary-Jane strap/sole lived) with clean shaded ribbed knit sock!
    r0_foot = max(0, 4260 - sk_oy)
    if r0_foot < socks_pl.shape[0]:
        sub_sil = foot_sil[r0_foot:]
        ym_sub = (np.arange(r0_foot, socks_pl.shape[0], dtype=np.float32) + sk_oy)[:, None]
        xm_sub = (np.arange(socks_pl.shape[1], dtype=np.float32) + sk_ox)[None, :]
        sock_foot_zone = (ym_sub <= 4745.0) & sub_sil
        rib = 5.0 * (0.5 + 0.5 * np.sin((xm_sub - DST_CX) * 0.28))
        toe_shade = 16.0 * np.clip((ym_sub - 4580.0) / 155.0, 0.0, 1.0)
        edge_band = sub_sil & (~ndimage.binary_erosion(sub_sil, iterations=3))
        sub_pl = socks_pl[r0_foot:]
        r_arr = np.round(244.0 - rib - toe_shade).astype(np.uint8)
        g_arr = np.round(240.0 - rib - toe_shade * 1.05).astype(np.uint8)
        b_arr = np.round(245.0 - rib * 0.8 - toe_shade * 0.85).astype(np.uint8)
        sub_pl[sock_foot_zone, 0] = r_arr[sock_foot_zone]
        sub_pl[sock_foot_zone, 1] = g_arr[sock_foot_zone]
        sub_pl[sock_foot_zone, 2] = b_arr[sock_foot_zone]
        sub_pl[sock_foot_zone, 3] = 255
        sub_pl[edge_band, :3] = [118, 104, 114]
        sub_pl[edge_band, 3] = 255
        sub_pl[~sub_sil, 3] = 0
    # Clip socks strictly to `body_alpha_master` (dilated by 1px) so zero skin peeks and zero fringe overhangs!
    body_sock_clip = ndimage.binary_dilation(body_alpha_master, iterations=1)
    socks_pl[wy0 - sk_oy : wy1 - sk_oy, wx0 - sk_ox : wx1 - sk_ox, 3] = np.where(
        body_sock_clip[wy0:wy1, wx0:wx1],
        socks_pl[wy0 - sk_oy : wy1 - sk_oy, wx0 - sk_ox : wx1 - sk_ox, 3],
        0,
    )

    white_kneehighs = {
        "legL": cut_master_poly(socks_pl, sk_ox, sk_oy, [(DST_CX, bpmy(566)), (bpmx(602), bpmy(566)), (bpmx(602), 4755), (DST_CX, 4755)], feather=1.0),
        "legR": cut_master_poly(socks_pl, sk_ox, sk_oy, [(bpmx(393), bpmy(566)), (DST_CX, bpmy(566)), (DST_CX, 4755), (bpmx(393), 4755)], feather=1.0),
    }

    cs_shoes = cs_rgba.copy()
    shoe_keep = ndimage.gaussian_filter(ndimage.binary_dilation(is_maryjane, iterations=1).astype(np.float32), sigma=0.75)
    cs_shoes[:, :, 3] = np.round(cs_shoes[:, :, 3].astype(np.float32) * shoe_keep).astype(np.uint8)
    shoes_pl, sh_ox, sh_oy = place_to_master(cs_shoes, src_cx=BPM_CX, src_top_y=BPM_TOP_Y, sx=BPM_SCALE)
    strap_heels = {
        "footL": cut_master_poly(shoes_pl, sh_ox, sh_oy, [(DST_CX, bpmy(935)), (bpmx(585), bpmy(935)), (bpmx(585), bpmy(1063)), (DST_CX, bpmy(1063))], feather=1.0),
        "footR": cut_master_poly(shoes_pl, sh_ox, sh_oy, [(bpmx(410), bpmy(935)), (DST_CX, bpmy(935)), (DST_CX, bpmy(1063)), (bpmx(410), bpmy(1063))], feather=1.0),
    }

    # --- Plate 3: Crimson Evening (`outfit_crimson_evening.png`) ---
    ce_rgba = extract_clean_studio_plate(pdir / "outfit_crimson_evening.png", min_bg_area=20)
    yy_ce, xx_ce = np.mgrid[0 : ce_rgba.shape[0], 0 : ce_rgba.shape[1]]
    cerf = ce_rgba[:, :, :3].astype(np.float32)
    is_skin_ce = (cerf[:, :, 0] > 205) & (cerf[:, :, 1] > 165) & ((cerf[:, :, 0] - cerf[:, :, 1]) > 14) & ((cerf[:, :, 0] - cerf[:, :, 2]) < 48)
    ce_no_skin = ce_rgba.copy()
    ce_no_skin[is_skin_ce, 3] = 0
    y_waist_curve = 413.0 - 27.0 * np.clip(np.abs(xx_ce - BPM_CX) / 70.0, 0.0, 1.2)

    cam_rgba = ce_no_skin.copy()
    cam_w = np.clip((y_waist_curve + 2.5 - yy_ce) / 2.5, 0.0, 1.0)
    # Clip cleanly to `bsl_fg_src` so zero off-shoulder ribbon stubs float outside the shoulders!
    cam_rgba[:, :, 3] = np.round(cam_rgba[:, :, 3].astype(np.float32) * cam_w * bsl_fg_src.astype(np.float32)).astype(np.uint8)
    cam_pl, cm_ox, cm_oy = place_to_master(cam_rgba, src_cx=BPM_CX, src_top_y=BPM_TOP_Y, sx=BPM_SCALE)
    silk_camisole = {
        "torso": cut_master_poly(
            cam_pl, cm_ox, cm_oy,
            [(bpmx(424), bpmy(176)), (bpmx(571), bpmy(176)), (bpmx(572), bpmy(418)), (bpmx(423), bpmy(418))],
            feather=1.2,
        ),
    }

    psk_rgba = ce_no_skin.copy()
    psk_w = np.clip((yy_ce - (y_waist_curve - 1.5)) / 2.5, 0.0, 1.0) * (yy_ce <= 617).astype(np.float32)
    # Exclude flanking black hair outside skirt contour (`R < 55` outside `x=402..593`)
    psk_hair = (cerf.max(axis=2) < 58) & ((xx_ce < 404) | (xx_ce > 591))
    psk_rgba[psk_hair, 3] = 0
    psk_rgba[:, :, 3] = np.round(psk_rgba[:, :, 3].astype(np.float32) * psk_w).astype(np.uint8)
    psk_pl, ps_ox, ps_oy = place_to_master(psk_rgba, src_cx=BPM_CX, src_top_y=BPM_TOP_Y, sx=BPM_SCALE * 1.045, sy=BPM_SCALE)
    crimson_pencil_skirt = {
        "pelvis": cut_master_poly(
            psk_pl, ps_ox, ps_oy,
            [(bpmx(390), bpmy(378)), (bpmx(605), bpmy(378)), (bpmx(605), bpmy(618)), (bpmx(390), bpmy(618))],
            feather=1.0,
        ),
    }

    ce_stk = ce_no_skin.copy()
    ce_stk[yy_ce < 620, 3] = 0
    ce_pl, ce_ox, ce_oy = place_to_master(ce_stk, src_cx=BPM_CX, src_top_y=BPM_TOP_Y, sx=BPM_SCALE * 1.038, sy=BPM_SCALE)
    cy0, cx0 = max(0, ce_oy), max(0, ce_ox)
    cy1, cx1 = min(MASTER_H, ce_oy + ce_pl.shape[0]), min(MASTER_W, ce_ox + ce_pl.shape[1])
    body_stk_clip = ndimage.binary_dilation(body_alpha_master, iterations=1)
    ce_pl[cy0 - ce_oy : cy1 - ce_oy, cx0 - cx0 + (cx1 - cx0) : None, 3] if False else None
    ce_pl[cy0 - ce_oy : cy1 - ce_oy, cx0 - ce_ox : cx1 - ce_ox, 3] = np.where(
        body_stk_clip[cy0:cy1, cx0:cx1],
        ce_pl[cy0 - ce_oy : cy1 - ce_oy, cx0 - ce_ox : cx1 - ce_ox, 3],
        0,
    )
    crimson_thighhighs = {
        "legL": cut_master_poly(ce_pl, ce_ox, ce_oy, [(DST_CX, bpmy(620)), (bpmx(602), bpmy(620)), (bpmx(602), bpmy(1062)), (DST_CX, bpmy(1062))], feather=1.0),
        "legR": cut_master_poly(ce_pl, ce_ox, ce_oy, [(bpmx(393), bpmy(620)), (DST_CX, bpmy(620)), (DST_CX, bpmy(1062)), (bpmx(393), bpmy(1062))], feather=1.0),
    }

    # --- Plate 4: Cozy Hoodie & Lounge Shorts (`outfit_cozy_hoodie.png`) ---
    # CRITICAL FIX: Segment `lounge_shorts` strictly by heather-grey cotton fabric (`min > 96`, `chroma < 22`)
    # so ZERO dark charcoal sleeve/hair side blocks (`image-19..21`) or crotch dark strips remain!
    ch_rgba = extract_clean_studio_plate(
        pdir / "outfit_cozy_hoodie.png", white_min=250, chroma_max=5, min_bg_area=60
    )
    yy_ch, xx_ch = np.mgrid[0 : ch_rgba.shape[0], 0 : ch_rgba.shape[1]]
    chrf = ch_rgba[:, :, :3].astype(np.float32)
    ch_min = chrf.min(axis=2)
    ch_max = chrf.max(axis=2)

    # Curved inner-thigh shorts hem (`y = 507` at center, strictly BELOW panties bottom `y = 500` so ZERO crotch gap!)
    sh_dx = np.abs(xx_ch - BPM_CX)
    sh_inner_arch_y = 507.0 + 16.0 * np.clip((sh_dx - 4.0) / 24.0, 0.0, 1.0) ** 1.35
    is_grey_shorts_core = (
        (ch_rgba[:, :, 3] > 60)
        & (yy_ch >= 370)
        & (yy_ch <= sh_inner_arch_y)
        & (xx_ch >= 404)
        & (xx_ch <= 591)
        & (ch_min >= 92)
        & (ch_max <= 220)
        & ((ch_max - ch_min) <= 22)
    )
    lbl_sh, _ = ndimage.label(ndimage.binary_closing(is_grey_shorts_core, iterations=2))
    sh_labels = {int(lbl_sh[450, 445]), int(lbl_sh[450, 550])} - {0}
    shorts_clean_mask = np.isin(lbl_sh, list(sh_labels))
    # Seal center crotch inseam (`y = 468..507, |dx| <= 26`) so panties NEVER peek through the crotch!
    crotch_seal_zone = (yy_ch >= 468) & (yy_ch <= sh_inner_arch_y) & (sh_dx <= 26.0) & bsl_fg_src
    shorts_sealed = shorts_clean_mask | crotch_seal_zone
    # Include clean dark outline ONLY where not bright white background (`ch_min <= 222`)!
    shorts_with_outline = (
        ndimage.binary_dilation(shorts_sealed, iterations=2)
        & (ch_rgba[:, :, 3] > 40)
        & (ch_min <= 222)
        & bsl_fg_src
        & (yy_ch <= (sh_inner_arch_y + 1.5))
    ) | crotch_seal_zone
    # Keep strictly the single main connected shorts component so zero stray edge dashes survive!
    lbl_sw, num_sw = ndimage.label(shorts_with_outline)
    if num_sw > 1:
        main_sw = int(lbl_sw[450, int(BPM_CX)])
        if main_sw > 0:
            shorts_with_outline = lbl_sw == main_sw
    lsh_rgba = ch_rgba.copy()
    need_crotch_fill = crotch_seal_zone & (~shorts_clean_mask)
    seam_shade = np.where(sh_dx <= 1.2, 128.0, 168.0 - 16.0 * np.clip((yy_ch - 486.0) / 20.0, 0.0, 1.0))
    hem_line = crotch_seal_zone & (yy_ch >= (sh_inner_arch_y - 1.8))
    lsh_rgba[need_crotch_fill, 0] = np.round(seam_shade[need_crotch_fill]).astype(np.uint8)
    lsh_rgba[need_crotch_fill, 1] = np.round(seam_shade[need_crotch_fill]).astype(np.uint8)
    lsh_rgba[need_crotch_fill, 2] = np.round(seam_shade[need_crotch_fill] + 4.0).astype(np.uint8)
    lsh_rgba[need_crotch_fill, 3] = 255
    lsh_rgba[hem_line, :3] = [74, 72, 78]
    lsh_rgba[:, :, 3] = np.round(
        np.where(shorts_with_outline, 255.0, 0.0)
        * ndimage.gaussian_filter(shorts_with_outline.astype(np.float32), sigma=0.65)
    ).astype(np.uint8)
    lsh_pl, ls_ox, ls_oy = place_to_master(lsh_rgba, src_cx=BPM_CX, src_top_y=BPM_TOP_Y, sx=BPM_SCALE * 1.045, sy=BPM_SCALE)
    lounge_shorts = {
        "pelvis": cut_master_poly(
            lsh_pl, ls_ox, ls_oy,
            [(bpmx(394), bpmy(368)), (bpmx(601), bpmy(368)), (bpmx(601), bpmy(525)), (bpmx(394), bpmy(525))],
            feather=0.9,
        ),
    }

    # Cropped Hoodie (`torso` + `armL` + `armR`), excluding skin neck/hands and grey shorts!
    is_skin_ch = (chrf[:, :, 0] > 205) & (chrf[:, :, 1] > 165) & ((chrf[:, :, 0] - chrf[:, :, 1]) > 14)
    hood_keep = (
        (ch_rgba[:, :, 3] > 40)
        & (~is_skin_ch)
        & (~shorts_with_outline)
        & (
            ((yy_ch >= 150) & (yy_ch <= 346) & (xx_ch >= 390) & (xx_ch <= 605))
            | ((yy_ch >= 190) & (yy_ch <= 488) & ((xx_ch <= 434) | (xx_ch >= 561)))
        )
    )
    hood_rgba = ch_rgba.copy()
    hood_rgba[:, :, 3] = np.round(
        hood_rgba[:, :, 3].astype(np.float32) * ndimage.gaussian_filter(hood_keep.astype(np.float32), sigma=0.75)
    ).astype(np.uint8)
    hood_pl, hd_ox, hd_oy = place_to_master(hood_rgba, src_cx=BPM_CX, src_top_y=BPM_TOP_Y, sx=BPM_SCALE)
    cropped_hoodie = {
        "torso": cut_master_poly(
            hood_pl, hd_ox, hd_oy,
            [(bpmx(394), bpmy(148)), (bpmx(601), bpmy(148)), (bpmx(568), bpmy(348)), (bpmx(427), bpmy(348))],
            feather=2.4,
        ),
        "armL": cut_master_poly(
            hood_pl, hd_ox, hd_oy,
            [(bpmx(538), bpmy(156)), (bpmx(682), bpmy(156)), (bpmx(682), bpmy(490)), (bpmx(574), bpmy(490))],
            feather=2.4,
        ),
        "armR": cut_master_poly(
            hood_pl, hd_ox, hd_oy,
            [(bpmx(313), bpmy(156)), (bpmx(457), bpmy(156)), (bpmx(421), bpmy(490)), (bpmx(313), bpmy(490))],
            feather=1.6,
        ),
    }

    # --- Plate 5: Clean Gothic Lower (`lower_gothic_clean.png`) ---
    lg_rgba = extract_clean_studio_plate(pdir / "lower_gothic_clean.png", min_bg_area=18)
    lgrf = lg_rgba[:, :, :3].astype(np.float32)
    yy_lg, _ = np.mgrid[0 : lg_rgba.shape[0], 0 : lg_rgba.shape[1]]
    lg_skin = (
        (yy_lg >= 355)
        & (yy_lg <= 495)
        & (lgrf[:, :, 0] > 182)
        & (lgrf[:, :, 1] > 132)
        & ((lgrf[:, :, 0] - lgrf[:, :, 1]) > 14)
    )
    # Calibrate `lower_gothic_clean.png` to `body_sculpted_lingerie.png` waist (ym=1745) & toes (ym=4735)
    lg_sx, lg_sy = 3.24, 3.54
    lg_dst_top = 1745.0 - 208.0 * lg_sy

    def lgx(x: float) -> float:
        return DST_CX + (x - 497.5) * lg_sx

    def lgy(y: float) -> float:
        return lg_dst_top + y * lg_sy

    sk_only = lg_rgba.copy()
    sk_only[lg_skin | (yy_lg > 392), 3] = 0
    sk_g_pl, skg_ox, skg_oy = place_to_master(
        sk_only, src_cx=497.5, src_top_y=0.0, sx=lg_sx, sy=lg_sy, dst_top_y=lg_dst_top
    )
    pleated_miniskirt = {
        "pelvis": cut_master_poly(
            sk_g_pl, skg_ox, skg_oy,
            [(lgx(342), lgy(202)), (lgx(654), lgy(202)), (lgx(654), lgy(394)), (lgx(342), lgy(394))],
            feather=1.1,
        ),
    }

    stk_only = lg_rgba.copy()
    # Start strictly at the sheer thigh-high stocking lace cuff (`yy_lg >= 452`) so zero skirt pleats remain!
    stk_keep = (~lg_skin) & (yy_lg >= 452) & (yy_lg <= 858)
    stk_only[:, :, 3] = np.round(
        stk_only[:, :, 3].astype(np.float32) * ndimage.gaussian_filter(stk_keep.astype(np.float32), sigma=0.75)
    ).astype(np.uint8)
    stk_sx = 3.78
    stk_pl, stk_ox, stk_oy = place_to_master(
        stk_only, src_cx=497.5, src_top_y=0.0, sx=stk_sx, sy=lg_sy, dst_top_y=lg_dst_top
    )
    sy0, sx0 = max(0, stk_oy), max(0, stk_ox)
    sy1, sx1 = min(MASTER_H, stk_oy + stk_pl.shape[0]), min(MASTER_W, stk_ox + stk_ox + (sx1 - sx0)) if False else min(MASTER_W, stk_ox + stk_pl.shape[1])
    body_stk_exact = ndimage.binary_dilation(body_alpha_master, iterations=1)
    # Fill any tiny uncovered outer/inner calf edge below the garter hem (`ym >= 2495..4120`) with matching sheer dark nylon!
    ym_stk_grid = np.arange(sy0, sy1)[:, None]
    need_nylon_fill = (
        body_stk_exact[sy0:sy1, sx0:sx1]
        & (ym_stk_grid >= 2665)
        & (ym_stk_grid <= 4120)
        & (stk_pl[sy0 - stk_oy : sy1 - stk_oy, sx0 - stk_ox : sx1 - stk_ox, 3] < 90)
    )
    stk_win = stk_pl[sy0 - stk_oy : sy1 - stk_oy, sx0 - stk_ox : sx1 - stk_ox]
    stk_win[need_nylon_fill, 0] = 44
    stk_win[need_nylon_fill, 1] = 33
    stk_win[need_nylon_fill, 2] = 36
    stk_win[need_nylon_fill, 3] = 192
    stk_win[:, :, 3] = np.where(body_stk_exact[sy0:sy1, sx0:sx1], stk_win[:, :, 3], 0)
    sheer_stockings_garter = {
        "legL": cut_master_poly(
            stk_pl, stk_ox, stk_oy,
            [(DST_CX, lgy(450)), (DST_CX + 168 * stk_sx, lgy(450)), (DST_CX + 168 * stk_sx, lgy(860)), (DST_CX, lgy(860))],
            feather=1.0,
        ),
        "legR": cut_master_poly(
            stk_pl, stk_ox, stk_oy,
            [(DST_CX - 168 * stk_sx, lgy(450)), (DST_CX, lgy(450)), (DST_CX, lgy(860)), (DST_CX - 168 * stk_sx, lgy(860))],
            feather=1.0,
        ),
    }

    bt_only = lg_rgba.copy()
    bt_only[yy_lg < 842, 3] = 0
    bt_sx = 3.68
    bt_pl, bt_ox, bt_oy = place_to_master(
        bt_only, src_cx=497.5, src_top_y=0.0, sx=bt_sx, sy=lg_sy, dst_top_y=lg_dst_top
    )
    gothic_boots = {
        "footL": cut_master_poly(bt_pl, bt_ox, bt_oy, [(DST_CX, lgy(840)), (DST_CX + 115 * bt_sx, lgy(840)), (DST_CX + 115 * bt_sx, lgy(1062)), (DST_CX, lgy(1062))], feather=1.0),
        "footR": cut_master_poly(bt_pl, bt_ox, bt_oy, [(DST_CX - 115 * bt_sx, lgy(840)), (DST_CX, lgy(840)), (DST_CX, lgy(1062)), (DST_CX - 115 * bt_sx, lgy(1062))], feather=1.0),
    }

    # --- Plate 6: Leather Biker Jacket (`jacket_isolated.png`, 992x1064) ---
    # CRITICAL FIX: Strip the entire navy-blue back lining (`B - R >= 5.5` + bottom back hem bridge)
    # so `biker_jacket` is 100% OPEN in front (`lapelL`, `lapelR`, `armL`, `armR`) — NEVER covering her stomach or white shirt!
    jkt_rgba = extract_clean_studio_plate(pdir / "jacket_isolated.png", min_bg_area=18)
    jrf = jkt_rgba[:, :, :3].astype(np.float32)
    yy_j, xx_j = np.mgrid[0 : jkt_rgba.shape[0], 0 : jkt_rgba.shape[1]]
    is_navy_back = (jkt_rgba[:, :, 3] > 20) & (
        ((jrf[:, :, 2] - jrf[:, :, 0]) >= 5.0)
        | ((xx_j >= 385) & (xx_j <= 628) & ((yy_j <= 360) | (yy_j >= 565)))
        | ((xx_j >= 404) & (xx_j <= 610))
    )
    is_navy_dil = ndimage.binary_dilation(is_navy_back, iterations=2)
    jkt_front = jkt_rgba.copy()
    jkt_front[:, :, 3] = np.round(
        jkt_front[:, :, 3].astype(np.float32)
        * (1.0 - ndimage.gaussian_filter(is_navy_dil.astype(np.float32), sigma=1.1))
    ).astype(np.uint8)

    # Place jacket (`src_cx=506.5`, off-shoulder top at `ym=1195`, cuffs at wrists `ym=2260`)
    j_sx, j_sy = 1.96, 1.56
    j_dst_top = 1195.0 - 295.0 * j_sy
    j_pl, j_ox, j_oy = place_to_master(jkt_front, src_cx=506.5, src_top_y=0.0, sx=j_sx, sy=j_sy, dst_top_y=j_dst_top)

    def jx(x: float) -> float:
        return DST_CX + (x - 506.5) * j_sx

    def jy(y: float) -> float:
        return j_dst_top + y * j_sy

    biker_jacket = {
        "lapelL": cut_master_poly(
            j_pl, j_ox, j_oy,
            [(DST_CX + 40, jy(275)), (jx(765), jy(275)), (jx(690), jy(705)), (DST_CX + 40, jy(705))],
            feather=1.4,
        ),
        "lapelR": cut_master_poly(
            j_pl, j_ox, j_oy,
            [(jx(248), jy(275)), (DST_CX - 40, jy(275)), (DST_CX - 40, jy(705)), (jx(323), jy(705))],
            feather=1.4,
        ),
        "armL": cut_master_poly(
            j_pl, j_ox, j_oy,
            [(jx(665), jy(355)), (jx(895), jy(355)), (jx(895), jy(935)), (jx(690), jy(935))],
            feather=1.6,
        ),
        "armR": cut_master_poly(
            j_pl, j_ox, j_oy,
            [(jx(118), jy(355)), (jx(348), jy(355)), (jx(323), jy(935)), (jx(118), jy(935))],
            feather=1.6,
        ),
    }

    # --- Plate 7: Oversized Slouchy Cardigan (`cardigan_isolated.png`, 848x1264) ---
    cd_rgba = extract_clean_studio_plate(pdir / "cardigan_isolated.png", min_bg_area=18)
    yy_cd, xx_cd = np.mgrid[0 : cd_rgba.shape[0], 0 : cd_rgba.shape[1]]
    # Clear back-hem bridge (`x = 360..490, y >= 945` and back neck collar `x = 360..490, y <= 380`) so center stays 100% open!
    cd_bridge = (xx_cd >= 362) & (xx_cd <= 488) & ((yy_cd >= 940) | (yy_cd <= 385))
    cd_rgba[:, :, 3] = np.round(
        cd_rgba[:, :, 3].astype(np.float32) * (1.0 - ndimage.gaussian_filter(cd_bridge.astype(np.float32), sigma=2.0))
    ).astype(np.uint8)
    cd_sx, cd_sy = 1.94, 1.44
    cd_dst_top = 1105.0 - 250.0 * cd_sy
    cd_pl, cd_ox, cd_oy = place_to_master(cd_rgba, src_cx=425.0, src_top_y=0.0, sx=cd_sx, sy=cd_sy, dst_top_y=cd_dst_top)

    def cdx(x: float) -> float:
        return DST_CX + (x - 425.0) * cd_sx

    def cdy(y: float) -> float:
        return cd_dst_top + y * cd_sy

    oversized_cardigan = {
        "lapelL": cut_master_poly(
            cd_pl, cd_ox, cd_oy,
            [(DST_CX, cdy(245)), (cdx(598), cdy(245)), (cdx(646), cdy(1185)), (DST_CX, cdy(1185))],
            feather=2.0,
        ),
        "lapelR": cut_master_poly(
            cd_pl, cd_ox, cd_oy,
            [(cdx(252), cdy(245)), (DST_CX, cdy(245)), (DST_CX, cdy(1185)), (cdx(204), cdy(1185))],
            feather=2.0,
        ),
        "armL": cut_master_poly(
            cd_pl, cd_ox, cd_oy,
            [(cdx(580), cdy(275)), (cdx(808), cdy(275)), (cdx(808), cdy(1025)), (cdx(630), cdy(1025))],
            feather=2.0,
        ),
        "armR": cut_master_poly(
            cd_pl, cd_ox, cd_oy,
            [(cdx(42), cdy(275)), (cdx(270), cdy(275)), (cdx(220), cdy(1025)), (cdx(42), cdy(1025))],
            feather=2.0,
        ),
    }

    # --- Plate 8: Short Bob (`hair_short_bob.png`, 843x1264) & Open-Forehead Curtain Hairline ---
    bob_front_rgba = extract_clean_studio_plate(
        pdir / "hair_short_bob.png", min_bg_area=18, extra_bg_seeds=[(425, 480)]
    )
    # Build matching dark crimson-plum back-bob silhouette behind face & neck so zero gaps appear on head turn!
    bob_back_rgba = bob_front_rgba.copy()
    yy_b, xx_b = np.mgrid[0 : bob_back_rgba.shape[0], 0 : bob_back_rgba.shape[1]]
    # Fill interior hollow face window (`y = 260..815, |x - 424| < 210`) with rich inner plum-crimson shadow!
    inner_dome = (
        (((xx_b - 424.0) / 235.0) ** 2 + ((yy_b - 515.0) / 335.0) ** 2) <= 1.0
    ) & (yy_b >= 180) & (yy_b <= 835)
    need_fill = inner_dome & (bob_back_rgba[:, :, 3] < 235)
    grad_t = np.clip((yy_b - 450.0) / 360.0, 0.0, 1.0)
    bob_back_rgba[need_fill, 0] = np.round(34.0 + 34.0 * grad_t[need_fill]).astype(np.uint8)
    bob_back_rgba[need_fill, 1] = np.round(11.0 + 6.0 * grad_t[need_fill]).astype(np.uint8)
    bob_back_rgba[need_fill, 2] = np.round(19.0 + 11.0 * grad_t[need_fill]).astype(np.uint8)
    bob_back_rgba[need_fill, 3] = 255

    bf_pl, bf_ox, bf_oy = place_to_master(bob_front_rgba, src_cx=425.0, src_top_y=54.0, sx=HC_SCALE)
    bb_pl, bb_ox, bb_oy = place_to_master(bob_back_rgba, src_cx=425.0, src_top_y=54.0, sx=HC_SCALE)
    short_bob_parts = {
        "bobBack": cut_master_poly(bb_pl, bb_ox, bb_oy, [(1120, 225), (1880, 225), (1880, 1035), (1120, 1035)], feather=1.0),
        "bobFront": cut_master_poly(bf_pl, bf_ox, bf_oy, [(1120, 225), (1880, 225), (1880, 1035), (1120, 1035)], feather=1.0),
    }

    # Smooth rounded center-parted curtain arch (`open_forehead` -> `hairlineFront`)
    hl_rgba = bob_front_rgba.copy()
    dx_abs = np.abs(xx_b - 425.0)
    dx_norm = dx_abs / 148.0
    # Smooth quadratic-cosine dome (NO sharp pointy triangle peak in center!)
    curtain_arch_y = 314.0 + 182.0 * np.clip(dx_norm ** 2.1, 0.0, 1.45)
    outer_temple_mask = np.clip((188.0 - dx_abs) / 24.0, 0.0, 1.0)
    hl_keep = np.clip((curtain_arch_y - yy_b) / 5.5, 0.0, 1.0) * outer_temple_mask
    hl_rgba[:, :, 3] = np.round(hl_rgba[:, :, 3].astype(np.float32) * hl_keep).astype(np.uint8)
    hl_pl, hl_ox, hl_oy = place_to_master(hl_rgba, src_cx=425.0, src_top_y=54.0, sx=HC_SCALE)
    open_forehead_parts = {
        "hairlineFront": cut_master_poly(hl_pl, hl_ox, hl_oy, [(1240, 225), (1760, 225), (1760, 740), (1240, 740)], feather=1.4),
    }

    items: dict[str, dict[str, dict[str, tuple[int, int, Image.Image]]]] = {
        "underwear": lingerie_sets,
        "top": {
            "burgundy_offshoulder": burgundy_offshoulder,
            "white_shirt_tied": white_shirt_tied,
            "silk_camisole": silk_camisole,
            "cropped_hoodie": cropped_hoodie,
        },
        "bottom": {
            "pleated_miniskirt": pleated_miniskirt,
            "denim_shorts": denim_shorts,
            "crimson_pencil_skirt": crimson_pencil_skirt,
            "lounge_shorts": lounge_shorts,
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
        "hairStyle": {
            "short_bob": short_bob_parts,
            "open_forehead": open_forehead_parts,
        },
    }
    _WARDROBE_CACHE = {"pdir": str(pdir), "items": items}
    return items


# ==============================================================================
# 3. COMPATIBILITY HELPERS FOR `tools/build_ai_fullbody_psd.py` & WEB BUNDLE
# ==============================================================================

def _render_top(item_id: str) -> dict[str, tuple[int, int, Image.Image]]:
    return build_all_wardrobe_items()["top"][item_id]


def _render_bottom(item_id: str) -> dict[str, tuple[int, int, Image.Image]]:
    b = build_all_wardrobe_items()["bottom"][item_id]["pelvis"]
    return {"skirt": b, "shorts": b, "pelvis": b}


def _render_outerwear(item_id: str) -> dict[str, tuple[int, int, Image.Image]]:
    raw = build_all_wardrobe_items()["outerwear"][item_id]
    # Merge lapelL + lapelR into `torso` ONLY for static PSD `09_Outfit` compatibility!
    lx, ly, lim = raw["lapelL"]
    rx, ry, rim = raw["lapelR"]
    x0 = min(lx, rx)
    y0 = min(ly, ry)
    x1 = max(lx + lim.width, rx + rim.width)
    y1 = max(ly + lim.height, ry + rim.height)
    merged = Image.new("RGBA", (max(4, x1 - x0), max(4, y1 - y0)), (0, 0, 0, 0))
    merged.alpha_composite(lim, (lx - x0, ly - y0))
    merged.alpha_composite(rim, (rx - x0, ry - y0))
    return {
        "torso": (x0, y0, merged),
        "lapelL": raw["lapelL"],
        "lapelR": raw["lapelR"],
        "armL": raw["armL"],
        "armR": raw["armR"],
        "upperArmL": raw["armL"],
        "forearmL": raw["armL"],
        "upperArmR": raw["armR"],
        "forearmR": raw["armR"],
    }


def _render_legwear(item_id: str) -> dict[str, tuple[int, int, Image.Image]]:
    raw = build_all_wardrobe_items()["legwear"][item_id]
    return {"legL": raw["legL"], "legR": raw["legR"], "leg_l": raw["legL"], "leg_r": raw["legR"]}


def _render_footwear(item_id: str) -> dict[str, tuple[int, int, Image.Image]]:
    raw = build_all_wardrobe_items()["footwear"][item_id]
    return {"footL": raw["footL"], "footR": raw["footR"], "foot_l": raw["footL"], "foot_r": raw["footR"]}


def export_wardrobe_web_bundle(
    assets_dir: Path,
    bust_sub: tuple[int, int, Image.Image],
    scale: float = 0.5,
) -> dict[str, Any]:
    """Export HiDPI PNG textures + unified seamless limb meshes + `manifest.json`."""
    wdir = assets_dir / "wardrobe"
    wdir.mkdir(parents=True, exist_ok=True)
    # Clean stale files from older builds so no unused duplicates remain!
    for old_f in wdir.glob("*.png"):
        old_f.unlink()

    build_all_body_layers()
    assert _BODY_CACHE is not None
    seamless_meshes = _BODY_CACHE["seamless_meshes"]

    def save_part(fname: str, part: tuple[int, int, Image.Image]) -> dict[str, Any]:
        px, py, pim = part
        tw = max(2, int(round(pim.width * scale)))
        th = max(2, int(round(pim.height * scale)))
        scaled = resize_premult(pim, tw, th)
        scaled.save(wdir / fname, format="PNG", optimize=True)
        return {
            "file": f"wardrobe/{fname}",
            "x": round(px * scale, 2),
            "y": round(py * scale, 2),
            "w": round(pim.width * scale, 2),
            "h": round(pim.height * scale, 2),
            "texW": tw,
            "texH": th,
        }

    manifest_items: dict[str, dict[str, dict[str, Any]]] = {}
    all_items = build_all_wardrobe_items()
    for slot_id, slot_dict in all_items.items():
        manifest_items[slot_id] = {}
        for item_id, parts in slot_dict.items():
            manifest_items[slot_id][item_id] = {}
            for part_key, part_tup in parts.items():
                fname = f"{slot_id}_{item_id}_{part_key}.png"
                manifest_items[slot_id][item_id][part_key] = save_part(fname, part_tup)

    seamless_meta = {
        mesh_key: save_part(f"seamless_body_{mesh_key}.png", mesh_tup)
        for mesh_key, mesh_tup in seamless_meshes.items()
    }
    bust_meta = save_part("body_bust.png", bust_sub)

    # Export clean 4K Anime Multi-Angle Turnaround Views (`3/4`, `Side`, `Back`, `Top`, `Bottom` + `Anatomy`)
    tdir = assets_dir / "turnaround"
    tdir.mkdir(parents=True, exist_ok=True)
    for old_tf in tdir.glob("*.png"):
        old_tf.unlink()

    turnaround_sources = {
        "three_quarter": ("turnaround_three_quarter.png", 2245.0, 122.0),
        "side": ("turnaround_side.png", 2245.0, 122.0),
        "back": ("turnaround_back.png", 2245.0, 122.0),
        "top": ("turnaround_top.png", 2140.0, 165.0),
        "bottom": ("turnaround_bottom.png", 2270.0, 118.0),
        "anatomy_three_quarter": ("anatomy_three_quarter.png", 2245.0, 122.0),
        "anatomy_side": ("anatomy_side.png", 2245.0, 122.0),
        "anatomy_back": ("anatomy_back.png", 2245.0, 122.0),
    }
    plates_dir = Path(__file__).resolve().parents[1] / "artwork/source/plates"
    turnaround_meta: dict[str, dict[str, Any]] = {}
    for view_key, (src_fname, target_logical_h, target_top_y) in turnaround_sources.items():
        src_path = plates_dir / src_fname
        if not src_path.exists():
            continue
        rgba = extract_clean_studio_plate(src_path, min_bg_area=14)
        tr_rgb = rgba[:, :, :3].astype(np.float32)
        tr_min = tr_rgb.min(axis=2)
        tr_max = tr_rgb.max(axis=2)
        tr_chroma = tr_max - tr_min
        yy_tr = np.arange(rgba.shape[0])[:, None]

        # 1) On clothed long-hair turnarounds ONLY (never `anatomy_*`), clear true enclosed neutral-white
        # studio pockets (`area >= 24 px`) trapped between dark hair locks, NEVER touching 1..6px skin highlights!
        if not view_key.startswith("anatomy_"):
            cand_white = (
                (rgba[:, :, 3] > 0)
                & (yy_tr > int(rgba.shape[0] * 0.14))
                & (tr_min >= 245.0)
                & (tr_chroma <= 6.5)
            )
            lbl_w, num_w = ndimage.label(cand_white)
            if num_w > 0:
                cnt_w = np.bincount(lbl_w.ravel())
                cnt_w[0] = 0
                trapped_hair_white = cnt_w[lbl_w] >= 24
                if np.any(trapped_hair_white):
                    soft_clear = 1.0 - np.clip(
                        ndimage.gaussian_filter(
                            ndimage.binary_dilation(trapped_hair_white, iterations=1).astype(np.float32), sigma=0.85
                        )
                        * 1.4,
                        0.0,
                        1.0,
                    )
                    rgba[:, :, 3] = np.round(rgba[:, :, 3].astype(np.float32) * soft_clear).astype(np.uint8)
                    rim_z = (
                        ndimage.binary_dilation(trapped_hair_white, iterations=2)
                        & (~trapped_hair_white)
                        & (tr_min > 170.0)
                    )
                    rgba[rim_z, :3] = (rgba[rim_z, :3].astype(np.float32) * 0.30).astype(np.uint8)

        # 2) Defringe neutral white/gray anti-aliased studio halo within 3px of transparent silhouette boundary!
        # Warm skin has `R - B >= 16`, crimson hair/glow has `R - G >= 18`, whereas studio halo has `chroma <= 13`!
        near_bg = ndimage.binary_dilation(rgba[:, :, 3] < 24, iterations=3) & (rgba[:, :, 3] > 0)
        neutral_halo_rim = near_bg & (tr_min >= 188.0) & (tr_chroma <= 13.5)
        if np.any(neutral_halo_rim):
            halo_fade = 1.0 - np.clip(
                ndimage.gaussian_filter(neutral_halo_rim.astype(np.float32), sigma=0.7) * 1.65,
                0.0,
                1.0,
            )
            rgba[:, :, 3] = np.round(rgba[:, :, 3].astype(np.float32) * halo_fade).astype(np.uint8)
            rgba[neutral_halo_rim, :3] = [28, 18, 28]
        ys_fg, xs_fg = np.where(rgba[:, :, 3] > 20)
        if ys_fg.size == 0:
            continue
        y0, y1 = int(ys_fg.min()), int(ys_fg.max()) + 1
        x0, x1 = int(xs_fg.min()), int(xs_fg.max()) + 1
        cropped = Image.fromarray(rgba[y0:y1, x0:x1], "RGBA")
        # Scale to sharp HiDPI (up to 1650px tall PNG for instant loading + razor-sharp 4K anime lineart)
        logical_s = target_logical_h / max(1.0, float(cropped.height))
        logical_w = cropped.width * logical_s
        logical_x = 750.0 - logical_w * 0.5
        tex_h = min(1680, max(900, int(round(target_logical_h * 0.72))))
        tex_w = max(2, int(round(cropped.width * (tex_h / max(1.0, float(cropped.height))))))
        out_im = resize_premult(cropped, tex_w, tex_h)
        out_fname = f"{view_key}.png"
        out_im.save(tdir / out_fname, format="PNG", optimize=True)
        turnaround_meta[view_key] = {
            "file": f"turnaround/{out_fname}",
            "x": round(logical_x, 2),
            "y": round(target_top_y, 2),
            "w": round(logical_w, 2),
            "h": round(target_logical_h, 2),
            "texW": tex_w,
            "texH": tex_h,
        }
        del rgba, cropped, out_im
        import gc; gc.collect()

    manifest = {
        "schemaVersion": 3,
        "logicalScale": scale,
        "softBodyBust": bust_meta,
        "seamlessBody": seamless_meta,
        "turnaroundViews": turnaround_meta,
        "skeletonPivots": {
            "neck": [750.0, 465.0],
            "clavicleL": [796.0, 496.0],
            "clavicleR": [704.0, 496.0],
            "shoulderL": [882.0, 518.0],
            "elbowL": [964.0, 774.0],
            "forearmTwistL": [1001.0, 884.0],
            "wristL": [1038.0, 995.0],
            "shoulderR": [618.0, 518.0],
            "elbowR": [536.0, 774.0],
            "forearmTwistR": [499.0, 884.0],
            "wristR": [462.0, 995.0],
            "bustL": [802.0, 622.0],
            "bustR": [698.0, 622.0],
            "waist": [750.0, 755.0],
            "hipCenter": [750.0, 935.0],
            "hipL": [826.0, 965.0],
            "kneeL": [812.0, 1540.0],
            "ankleL": [798.0, 2060.0],
            "hipR": [674.0, 965.0],
            "kneeR": [688.0, 1540.0],
            "ankleR": [702.0, 2060.0],
        },
        "items": manifest_items,
    }
    (wdir / "manifest.json").write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return manifest


export_modular_wardrobe_bundle = export_wardrobe_web_bundle

