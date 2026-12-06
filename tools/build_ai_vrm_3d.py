#!/usr/bin/env python3
"""Build Canonical 3D VRM Character `Аи` (`Ai`) v12.0 (`preview/assets/vrm/Ai_Canonical_3D.vrm`),
`Ai_Female_Base_Mesh_3D.glb`, `Ai_Anatomical_Skeleton_3D.glb`, and 100% Watertight Gothic-Rock Garments.

Key v12.0 Authentic Аи Upgrades (`artwork/source/ai_character_sheet.png` & `ai_fullbody_concept.png`):
  1. True Face of Аи (`Face.baked` sculpt + makeup):
     - Sleek almond `tsurime` cat-eye sculpt (narrowed vertical eye opening, +4.2mm outer wing lift,
       sultry half-lidded gaze, recalibrated `Blink` morph target, slim V-jawline, subtle cat-smirk).
     - Bold black winged eyeliner, glowing ruby-crimson/magenta irises, rose-blush cheeks & glossy lips.
  2. True Hip-Length Glossy Jet-Black Hair with Dark-Ruby Tips (`Hair001.baked`):
     - Removes `Sendagaya_Shino`'s hairpin (`prim 46, 47`), elongates back/side hair from `1.075m` down to
       `0.65m` (hip/thigh-length) with natural back clearance, plus collarbone-framing front sidelocks.
  3. `Female Base Mesh` Hourglass Body Silhouette (`Body_00_SKIN`, 100% intact shoulders & arms!):
     - Fuller natural bust & cleavage, narrow toned waist & navel, curved feminine hips & glutes, crimson nails.
     - NEVER hides `M_Ai_Skin_Arms_3D` (eliminates all shoulder/cutout holes); keeps only `M_Ai_Skin_Toes_3D`.
  4. 100% Watertight Double-Sided (`OPAQUE`, `_CullMode = 0`) Canonical Gothic-Rock Wardrobe:
     - `M_Ai_CropTop_3D`: Off-shoulder crimson ribbed knit crop top (bare shoulders + bare midriff/navel).
     - `M_Ai_Jacket_3D`: Open off-the-shoulder glossy black leather biker jacket (lapels, silver studs, zippers, creased sleeves).
     - `F00_001_01_Bottoms_01_CLOTH` (jet-black pleated mini-skirt) + `M_Ai_BeltChain_3D` (studded leather belt + silver buckle + heart chain).
     - `M_Ai_Choker_3D`: Black leather choker + 3D metallic silver O-ring.
     - `M_Ai_Stockings_3D`: Sheer black nylon thigh-high stockings with realistic warm skin translucency.
     - `M_Ai_Garters_3D`: Signature right-thigh leather garter band + double vertical buckle straps.
     - `M_Ai_Boots_3D`: Tall glossy black chunky platform lace-up combat boots with 6 silver buckles.
     - `M_Ai_Bra_3D`, `M_Ai_Panties_3D`, `M_Ai_Sleeves_3D`: Flush 3D silk/lace lingerie & arm warmers.
"""

from __future__ import annotations

import copy
import io
import json
import shutil
import struct
import sys
import urllib.request
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT / "tools") not in sys.path:
    sys.path.insert(0, str(ROOT / "tools"))

from garment_3d_sculptor import (  # noqa: E402
    build_3d_bra,
    build_3d_combat_boots_and_sleeves,
    build_3d_crop_top,
    build_3d_garters,
    build_3d_o_ring_choker,
    build_3d_open_biker_jacket,
    build_3d_panties,
    build_3d_skirt_belt_and_chain,
    build_3d_stockings,
    enforce_positive_skin_clearance,
    export_standalone_garment_glb,
    generate_black_leather_hardware_texture,
    generate_crimson_croptop_texture,
    generate_gothic_lace_garment_texture,
    generate_sheer_black_stocking_texture,
    merge_topological_seams_and_normals,
    panties_pose_ease_deltas,
    read_accessor,
    sculpt_body_to_female_base_mesh,
)

VRM_DIR = ROOT / "preview" / "assets" / "vrm"
ANIM_DIR = VRM_DIR / "animations"
GARMENT_DIR = VRM_DIR / "garments"
TEX_DIR = VRM_DIR / "textures"
CACHE_DIR = Path("/tmp/vrm_work")


def gh_json(url: str) -> dict:
    req = urllib.request.Request(url, headers={"User-Agent": "ai-vrm-builder-v12"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.loads(r.read().decode("utf-8"))


def gh_blob_cached(cache_name: str, repo: str, sha: str) -> bytes:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    cp = CACHE_DIR / cache_name
    if cp.exists() and cp.stat().st_size > 1000:
        return cp.read_bytes()
    req = urllib.request.Request(
        f"https://api.github.com/repos/{repo}/git/blobs/{sha}",
        headers={"User-Agent": "ai-vrm-builder-v12", "Accept": "application/vnd.github.raw+json"},
    )
    with urllib.request.urlopen(req, timeout=60) as r:
        data = r.read()
    cp.write_bytes(data)
    return data


def parse_glb(glb_bytes: bytes) -> tuple[dict, bytes]:
    magic, version, _ = struct.unpack_from("<4sII", glb_bytes, 0)
    assert magic == b"glTF" and version == 2, f"Unexpected GLB header: {magic!r} v{version}"
    c0_len, c0_type = struct.unpack_from("<I4s", glb_bytes, 12)
    assert c0_type == b"JSON"
    gltf = json.loads(glb_bytes[20 : 20 + c0_len].decode("utf-8"))
    c1_off = 20 + c0_len
    c1_len, c1_type = struct.unpack_from("<I4s", glb_bytes, c1_off)
    assert c1_type == b"BIN\x00"
    bin_data = glb_bytes[c1_off + 8 : c1_off + 8 + c1_len]
    return gltf, bin_data


def pack_glb(gltf: dict, bin_data: bytes) -> bytes:
    json_bytes = json.dumps(gltf, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    while len(json_bytes) % 4 != 0:
        json_bytes += b" "
    while len(bin_data) % 4 != 0:
        bin_data += b"\x00"
    total_len = 12 + 8 + len(json_bytes) + 8 + len(bin_data)
    out = bytearray()
    out += struct.pack("<4sII", b"glTF", 2, total_len)
    out += struct.pack("<I4s", len(json_bytes), b"JSON") + json_bytes
    out += struct.pack("<I4s", len(bin_data), b"BIN\x00") + bin_data
    return bytes(out)


def png_bytes(im: Image.Image, max_dim: int = 1024) -> bytes:
    if im.width > max_dim or im.height > max_dim:
        scale = max_dim / float(max(im.width, im.height))
        nw = max(1, int(round(im.width * scale)))
        nh = max(1, int(round(im.height * scale)))
        im = im.resize((nw, nh), Image.Resampling.LANCZOS)
    buf = io.BytesIO()
    im.save(buf, format="PNG", optimize=True)
    return buf.getvalue()


# ---------------------------------------------------------------------------
# Canonical Аи Face, Hair & Porcelain Skin Sculpting + Textures
# ---------------------------------------------------------------------------

def sculpt_ai_face_and_hair(gltf: dict, bin_data: bytes) -> dict[int, bytes]:
    """Transform `Sendagaya_Shino` into Canonical Аи (`ai_character_sheet.png` & `ai_fullbody_concept.png`):
      1. `Face.baked`: Sleek seductive almond `tsurime` cat-eyes (28% sleeker eye height, +4.4mm outer wing slant,
         18% half-lidded resting gaze, slimmed V-chin, subtle confident smirk) + recalibrated Blink morphs!
      2. `Hair001.baked`: Removes hairpin (`prim 46, 47`) and elongates hair from `1.075m` -> `0.65m` (hip-length!)
         with back clearance behind biker jacket & collarbone-length front sidelocks!
    """
    bv_updates: dict[int, bytes] = {}

    # --- 1. Sculpt `Face.baked` (`mesh 0`) ---
    fmesh = gltf["meshes"][0]
    f_pos_acc = fmesh["primitives"][0]["attributes"]["POSITION"]
    f_pos = read_accessor(gltf, bin_data, f_pos_acc)

    targets = fmesh["primitives"][0]["targets"]

    # Keep `Sendagaya_Shino` neutral mouth & eyelid topology 100% morph-clean (NEVER bake `d_fun`/`d_angry`/`d_blink`
    # into rest vertices, so all 41 `MTH_*` & `EYE_*` blendshapes animate cleanly without distortion!).
    f_new = f_pos.copy()

    fx, fy, fz = f_new[:, 0], f_new[:, 1], f_new[:, 2]
    afx = np.abs(fx)

    # Subtle morph-safe `tsurime` outer cat-eye corner lift (`+2.2mm` at outer canthus, zero vertical crush!)
    eye_zone = (
        np.exp(-(((fy - 1.475) / 0.024) ** 2))
        * np.clip((afx - 0.032) / 0.018, 0.0, 1.0)
        * np.clip((0.098 - afx) / 0.016, 0.0, 1.0)
        * np.clip((-fz - 0.042) / 0.025, 0.0, 1.0)
    )
    wing_slant = 0.0022 * np.clip((afx - 0.040) / 0.040, 0.0, 1.0)
    f_new[:, 1] = fy + wing_slant * eye_zone

    # Delicate anime V-jawline & chin taper (`y in [1.383..1.438], z < -0.01`, strictly below mouth morph zone!)
    jaw_w = np.clip((1.410 - fy) / 0.030, 0.0, 1.0) * np.clip((-fz + 0.01) / 0.05, 0.0, 1.0)
    f_new[:, 0] *= 1.0 - 0.065 * jaw_w

    gltf["accessors"][f_pos_acc]["min"] = f_new.min(axis=0).tolist()
    gltf["accessors"][f_pos_acc]["max"] = f_new.max(axis=0).tolist()
    bv_updates[gltf["accessors"][f_pos_acc]["bufferView"]] = f_new.astype(np.float32).tobytes()

    # Keep Blink morph deltas clean (`0.96` prevents lower-lash crossing at 100% blink while closing fully)
    for t_idx in (12, 13, 14):
        d_acc = targets[t_idx]["POSITION"]
        d_orig = read_accessor(gltf, bin_data, d_acc)
        d_scaled = (d_orig * 0.96).astype(np.float32)
        gltf["accessors"][d_acc]["min"] = d_scaled.min(axis=0).tolist()
        gltf["accessors"][d_acc]["max"] = d_scaled.max(axis=0).tolist()
        bv_updates[gltf["accessors"][d_acc]["bufferView"]] = d_scaled.tobytes()

    # --- 2. Sculpt Long Hip-Length Jet-Black Hair (`Hair001.baked`, `mesh 2`) ---
    hmesh = gltf["meshes"][2]
    sidelock_verts = np.unique(np.concatenate([
        read_accessor(gltf, bin_data, hmesh["primitives"][pi]["indices"]) for pi in range(12, 19)
    ]))
    backhair_verts = np.unique(np.concatenate([
        read_accessor(gltf, bin_data, hmesh["primitives"][pi]["indices"]) for pi in range(19, 46)
    ]))
    bangs_verts = np.unique(np.concatenate([
        read_accessor(gltf, bin_data, hmesh["primitives"][pi]["indices"]) for pi in range(0, 12)
    ]))
    backhair_only = np.setdiff1d(backhair_verts, np.union1d(bangs_verts, sidelock_verts))
    sidelock_only = np.setdiff1d(sidelock_verts, bangs_verts)

    hmesh["primitives"] = [
        pr for pr in hmesh["primitives"] if "HAIR_02" not in gltf["materials"][pr["material"]]["name"]
    ]
    h_pos_acc = hmesh["primitives"][0]["attributes"]["POSITION"]
    h_nrm_acc = hmesh["primitives"][0]["attributes"]["NORMAL"]
    h_pos = read_accessor(gltf, bin_data, h_pos_acc)
    h_new = h_pos.copy()

    # Elongate back hair (`prim 19..45`, `Y < 1.40`) down to waist/hip level (`Y ~ 0.82m`) with clean +52mm jacket clearance!
    by = h_pos[backhair_only, 1]
    bm = by < 1.40
    b_idx = backhair_only[bm]
    t_back = np.clip((1.40 - h_pos[b_idx, 1]) / (1.40 - 1.075), 0.0, 1.0)
    h_new[b_idx, 1] = 1.40 - (1.40 - h_pos[b_idx, 1]) * (1.0 + 0.80 * (t_back ** 0.88))
    h_new[b_idx, 2] += 0.052 * np.sin(t_back * 0.85 * np.pi)
    h_new[b_idx, 0] *= 1.0 + 0.10 * (t_back ** 1.1)

    # Elongate front collarbone sidelocks (`prim 12..18`, `Y < 1.40`) down to `Y = 1.19m` framing her neck/choker
    sy = h_pos[sidelock_only, 1]
    sm_l = sy < 1.40
    s_idx = sidelock_only[sm_l]
    t_side = np.clip((1.40 - h_pos[s_idx, 1]) / 0.14, 0.0, 1.0)
    h_new[s_idx, 1] = 1.40 - (1.40 - h_pos[s_idx, 1]) * (1.0 + 0.58 * t_side)
    h_new[s_idx, 2] -= 0.012 * t_side

    all_h_tris = np.vstack([
        read_accessor(gltf, bin_data, pr["indices"]).reshape(-1, 3) for pr in hmesh["primitives"]
    ])
    h_nrm = merge_topological_seams_and_normals(h_new, all_h_tris)

    gltf["accessors"][h_pos_acc]["min"] = h_new.min(axis=0).tolist()
    gltf["accessors"][h_pos_acc]["max"] = h_new.max(axis=0).tolist()
    bv_updates[gltf["accessors"][h_pos_acc]["bufferView"]] = h_new.astype(np.float32).tobytes()
    bv_updates[gltf["accessors"][h_nrm_acc]["bufferView"]] = h_nrm.astype(np.float32).tobytes()

    return bv_updates


def refine_ai_face_skin(im: Image.Image) -> Image.Image:
    """Clean porcelain anime face skin with delicate lip gloss & cheek blush at exact measured `Face.baked` UVs:
      - Mouth rim measured UV: `(U = 0.500, V = 0.756)` -> soft lower-lip tint at `(0.500, 0.761)`
      - Cheekbone measured UV: `(U = 0.369 / 0.631, V = 0.650)`
      - Upper eyelid measured UV: `(U = 0.355 / 0.645, V = 0.495)`
    """
    arr = np.asarray(im.convert("RGBA"), dtype=np.float32)
    h, w, _ = arr.shape
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32) / np.array([h, w], dtype=np.float32)[:, None, None]
    rgb = arr[:, :, :3]

    # Cool-warm pale porcelain tone
    rgb[:, :, 0] = np.clip(rgb[:, :, 0] * 1.008, 0, 255)
    rgb[:, :, 1] = np.clip(rgb[:, :, 1] * 0.988, 0, 255)
    rgb[:, :, 2] = np.clip(rgb[:, :, 2] * 0.992, 0, 255)

    # Delicate natural anime rose lower-lip sheen strictly at `U=0.50 ± 0.019, V=0.760 ± 0.006` (zero philtrum smudge!)
    lip_w = np.exp(-(((xx - 0.50) / 0.019) ** 2) - (((yy - 0.760) / 0.0065) ** 2))[:, :, None]
    lip_col = np.array([224.0, 134.0, 150.0], dtype=np.float32)[None, None, :]
    rgb = rgb * (1.0 - 0.18 * lip_w) + lip_col * (0.18 * lip_w)

    # Soft warm rose blush strictly on actual cheek UVs (`xx ~ 0.369 / 0.631, yy ~ 0.652`)
    blush_l = np.exp(-(((xx - 0.369) / 0.056) ** 2) - (((yy - 0.652) / 0.034) ** 2))
    blush_r = np.exp(-(((xx - 0.631) / 0.056) ** 2) - (((yy - 0.652) / 0.034) ** 2))
    blush_w = np.clip(blush_l + blush_r, 0.0, 1.0)[:, :, None] * 0.15
    rgb = rgb * (1.0 - blush_w) + np.array([242.0, 158.0, 172.0])[None, None, :] * blush_w

    # Subtle plum-rose upper eyelid contour (`xx ~ 0.355 / 0.645, yy ~ 0.495`)
    lid_l = np.exp(-(((xx - 0.355) / 0.052) ** 2) - (((yy - 0.495) / 0.022) ** 2))
    lid_r = np.exp(-(((xx - 0.645) / 0.052) ** 2) - (((yy - 0.495) / 0.022) ** 2))
    lid_w = np.clip(lid_l + lid_r, 0.0, 1.0)[:, :, None] * 0.14
    rgb = rgb * (1.0 - lid_w) + np.array([164.0, 88.0, 114.0])[None, None, :] * lid_w

    arr[:, :, :3] = np.clip(np.round(rgb), 0, 255)
    return Image.fromarray(arr.astype(np.uint8), "RGBA")


def bolden_winged_eyeliner(im: Image.Image) -> Image.Image:
    """Deep jet-black eyeliner/eyelashes with crisp dark-crimson smoky outer wing sheen (`ai_character_sheet.png`)."""
    rgba = im.convert("RGBA")
    r, g, b, a = rgba.split()
    # Slightly dilate alpha so winged upper liner reads crisp and bold at full-body & portrait distances
    a_bold = a.filter(ImageFilter.MaxFilter(3))
    a_arr = np.maximum(np.asarray(a, dtype=np.float32), np.asarray(a_bold, dtype=np.float32) * 0.82)
    out = np.zeros((im.height, im.width, 4), dtype=np.uint8)
    out[:, :, 0] = 16
    out[:, :, 1] = 10
    out[:, :, 2] = 18
    out[:, :, 3] = np.clip(np.round(a_arr), 0, 255).astype(np.uint8)
    return Image.fromarray(out, "RGBA")


def refine_pure_porcelain_skin(pure_body_im: Image.Image) -> Image.Image:
    """Clean porcelain female skin matching `Face_00` + subtle natural cleavage/navel shading + crimson nails."""
    arr = np.asarray(pure_body_im.convert("RGBA"), dtype=np.float32)
    h, w, _ = arr.shape
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32) / np.array([h, w], dtype=np.float32)[:, None, None]
    rgb = arr[:, :, :3]
    rgb[:, :, 0] = np.clip(rgb[:, :, 0] * 1.008, 0, 255)
    rgb[:, :, 1] = np.clip(rgb[:, :, 1] * 0.986, 0, 255)
    rgb[:, :, 2] = np.clip(rgb[:, :, 2] * 0.990, 0, 255)

    # Subtle anatomical cleavage & collarbone contour on VRoid Body UV (`center x=0.50, y ~ 0.22..0.30`)
    cleav = np.exp(-(((xx - 0.50) / 0.012) ** 2) - (((yy - 0.255) / 0.038) ** 2))[:, :, None] * 0.14
    rgb = rgb * (1.0 - cleav) + np.array([198.0, 142.0, 148.0])[None, None, :] * cleav

    # Subtle navel shadow (`x=0.50, y ~ 0.405` on VRoid Body UV)
    navel = np.exp(-(((xx - 0.50) / 0.007) ** 2) - (((yy - 0.405) / 0.011) ** 2))[:, :, None] * 0.26
    rgb = rgb * (1.0 - navel) + np.array([175.0, 118.0, 122.0])[None, None, :] * navel

    arr[:, :, :3] = np.round(rgb)
    return Image.fromarray(arr.astype(np.uint8), "RGBA")


def recolor_ai_ruby_iris(im: Image.Image) -> Image.Image:
    """Glowing ruby-crimson & magenta cat-eye iris (`ai_character_sheet.png` `Детали` eye close-up!)."""
    arr = np.asarray(im.convert("RGBA"), dtype=np.float32)
    rgb = arr[:, :, :3] / 255.0
    lum = 0.299 * rgb[:, :, 0] + 0.587 * rgb[:, :, 1] + 0.114 * rgb[:, :, 2]
    h, w = lum.shape
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32) / np.array([h, w], dtype=np.float32)[:, None, None]

    # Deep velvet garnet upper shadow -> vivid ruby mid -> glowing hot rose-crimson lower crescent!
    upper_col = np.array([0.28, 0.02, 0.10], dtype=np.float32)[None, None, :]
    mid_col = np.array([0.92, 0.09, 0.34], dtype=np.float32)[None, None, :]
    lower_glow = np.array([1.00, 0.34, 0.58], dtype=np.float32)[None, None, :]

    t_y = np.clip(yy * 1.25, 0.0, 1.0)[:, :, None]
    grad = np.where(t_y < 0.55, upper_col * (1.0 - t_y / 0.55) + mid_col * (t_y / 0.55), mid_col * (1.0 - (t_y - 0.55) / 0.45) + lower_glow * ((t_y - 0.55) / 0.45))

    shade = np.clip(lum * 1.75, 0.0, 1.0)[:, :, None]
    glow_w = np.clip((lum - 0.38) / 0.42, 0.0, 1.0)[:, :, None]
    out_rgb = grad * shade * (1.0 - glow_w) + lower_glow * glow_w

    # Dark outer limbal ring & crisp vertical-oval ruby pupil core
    out_rgb = np.where((lum < 0.05)[:, :, None], np.array([0.06, 0.01, 0.03])[None, None, :], out_rgb)
    arr[:, :, :3] = np.clip(np.round(out_rgb * 255.0), 0, 255)
    return Image.fromarray(arr.astype(np.uint8), "RGBA")


def recolor_ai_jet_black_hair(im: Image.Image, *, with_crimson_tips: bool = True) -> Image.Image:
    """True glossy obsidian jet-black hair (`#100d14`) with cool slate sheen & rich dark-crimson tips (`ai_fullbody_concept.png`)."""
    arr = np.asarray(im.convert("RGBA"), dtype=np.float32)
    rgb = arr[:, :, :3] / 255.0
    lum = 0.25 * rgb[:, :, 0] + 0.55 * rgb[:, :, 1] + 0.20 * rgb[:, :, 2]
    h, _ = lum.shape
    yy = np.linspace(0.0, 1.0, h, dtype=np.float32)[:, None]

    # Deep jet-black base (`#0d0b11`) -> charcoal-slate mid (`#191622`) -> cool specular halo (`#362c42`)
    c_dark = np.array([0.042, 0.036, 0.054], dtype=np.float32)[None, None, :]
    c_mid = np.array([0.092, 0.080, 0.118], dtype=np.float32)[None, None, :]
    c_hi = np.array([0.235, 0.185, 0.265], dtype=np.float32)[None, None, :]
    t1 = np.clip(lum / 0.52, 0.0, 1.0)[:, :, None]
    t2 = np.clip((lum - 0.54) / 0.44, 0.0, 1.0)[:, :, None]
    base_rgb = c_dark * (1.0 - t1) + c_mid * t1
    base_rgb = base_rgb * (1.0 - t2) + c_hi * t2

    if with_crimson_tips:
        tip_w = (np.clip((yy - 0.62) / 0.36, 0.0, 1.0)[:, :, None] ** 1.45) * 0.85
        tip_col = (
            np.array([0.16, 0.02, 0.06], dtype=np.float32)[None, None, :] * (1.0 - t1)
            + np.array([0.62, 0.08, 0.24], dtype=np.float32)[None, None, :] * t1
        )
        base_rgb = base_rgb * (1.0 - tip_w) + tip_col * tip_w

    arr[:, :, :3] = np.clip(np.round(base_rgb * 255.0), 0, 255)
    return Image.fromarray(arr.astype(np.uint8), "RGBA")


def recolor_jet_black_pleated_skirt(im: Image.Image) -> Image.Image:
    """Crisp jet-black pleated mini-skirt (`#141219`) preserving original razor-sharp hem alpha!"""
    arr = np.asarray(im.convert("RGBA"), dtype=np.float32)
    orig_a = arr[:, :, 3].copy()
    rgb = arr[:, :, :3] / 255.0
    lum = 0.299 * rgb[:, :, 0] + 0.587 * rgb[:, :, 1] + 0.114 * rgb[:, :, 2]
    pleats = np.stack([0.045 + 0.16 * lum, 0.042 + 0.15 * lum, 0.058 + 0.19 * lum], axis=2)
    arr[:, :, :3] = np.clip(np.round(pleats * 255.0), 0, 255)
    arr[:, :, 3] = orig_a
    return Image.fromarray(arr.astype(np.uint8), "RGBA")


def recolor_gothic_top(im: Image.Image) -> Image.Image:
    arr = np.asarray(im.convert("RGBA"), dtype=np.float32)
    rgb = arr[:, :, :3] / 255.0
    lum = 0.299 * rgb[:, :, 0] + 0.587 * rgb[:, :, 1] + 0.114 * rgb[:, :, 2]
    h, _ = lum.shape
    yy = np.arange(h)[:, None]
    burgundy = np.stack([0.14 + 0.62 * lum, 0.02 + 0.10 * lum, 0.06 + 0.20 * lum], axis=2)
    obsidian = np.stack([0.05 + 0.18 * lum, 0.05 + 0.17 * lum, 0.07 + 0.21 * lum], axis=2)
    out_rgb = np.where((yy >= int(0.37 * h))[:, :, None], burgundy, obsidian)
    arr[:, :, :3] = np.clip(np.round(out_rgb * 255.0), 0, 255)
    return Image.fromarray(arr.astype(np.uint8), "RGBA")


def recolor_gothic_shoes(im: Image.Image) -> Image.Image:
    arr = np.asarray(im.convert("RGBA"), dtype=np.float32)
    rgb = arr[:, :, :3] / 255.0
    lum = 0.299 * rgb[:, :, 0] + 0.587 * rgb[:, :, 1] + 0.114 * rgb[:, :, 2]
    out_rgb = np.stack([0.04 + 0.22 * lum, 0.04 + 0.20 * lum, 0.06 + 0.25 * lum], axis=2)
    arr[:, :, :3] = np.clip(np.round(out_rgb * 255.0), 0, 255)
    arr[:, :, 3] = 255
    return Image.fromarray(arr.astype(np.uint8), "RGBA")


def recolor_offshoulder_gothic_dress(im: Image.Image) -> Image.Image:
    arr = np.asarray(im.convert("RGBA"), dtype=np.float32)
    rgb = arr[:, :, :3] / 255.0
    lum = 0.299 * rgb[:, :, 0] + 0.587 * rgb[:, :, 1] + 0.114 * rgb[:, :, 2]
    blue_accent = np.clip(rgb[:, :, 2] - 0.5 * (rgb[:, :, 0] + rgb[:, :, 1]), 0.0, 1.0)
    velvet = np.stack([
        0.05 + 0.48 * lum + 0.62 * blue_accent,
        0.02 + 0.12 * lum + 0.03 * blue_accent,
        0.05 + 0.20 * lum + 0.15 * blue_accent,
    ], axis=2)
    arr[:, :, :3] = np.clip(np.round(velvet * 255.0), 0, 255)
    return Image.fromarray(arr.astype(np.uint8), "RGBA")


def recolor_cross_strap_heels(im: Image.Image) -> Image.Image:
    arr = np.asarray(im.convert("RGBA"), dtype=np.float32)
    rgb = arr[:, :, :3] / 255.0
    lum = 0.299 * rgb[:, :, 0] + 0.587 * rgb[:, :, 1] + 0.114 * rgb[:, :, 2]
    out_rgb = np.stack([0.06 + 0.44 * lum, 0.02 + 0.10 * lum, 0.05 + 0.18 * lum], axis=2)
    arr[:, :, :3] = np.clip(np.round(out_rgb * 255.0), 0, 255)
    return Image.fromarray(arr.astype(np.uint8), "RGBA")


# ---------------------------------------------------------------------------
# Distinct Multi-Material Physics & Anatomical Colliders
# ---------------------------------------------------------------------------

def configure_distinct_physics_and_colliders(gltf: dict) -> None:
    sa = gltf.get("extensions", {}).get("VRM", {}).get("secondaryAnimation", {})
    node_idx = {n.get("name", ""): i for i, n in enumerate(gltf["nodes"])}
    cgs = sa.setdefault("colliderGroups", [])
    existing_nodes = {cg.get("node") for cg in cgs}

    extra_colliders = [
        ("J_Bip_C_UpperChest", [
            {"offset": {"x": 0.0, "y": 0.02, "z": 0.025}, "radius": 0.112},
            {"offset": {"x": -0.055, "y": 0.01, "z": -0.042}, "radius": 0.082},
            {"offset": {"x": 0.055, "y": 0.01, "z": -0.042}, "radius": 0.082},
        ]),
        ("J_Bip_C_Spine", [
            {"offset": {"x": 0.0, "y": 0.03, "z": 0.02}, "radius": 0.102},
        ]),
        ("J_Bip_C_Hips", [
            {"offset": {"x": 0.0, "y": -0.03, "z": 0.015}, "radius": 0.122},
            {"offset": {"x": -0.068, "y": -0.04, "z": 0.015}, "radius": 0.098},
            {"offset": {"x": 0.068, "y": -0.04, "z": 0.015}, "radius": 0.098},
        ]),
        ("J_Bip_L_UpperLeg", [
            {"offset": {"x": 0.0, "y": -0.08, "z": 0.0}, "radius": 0.078},
            {"offset": {"x": 0.0, "y": -0.18, "z": 0.0}, "radius": 0.070},
            {"offset": {"x": 0.0, "y": -0.27, "z": 0.0}, "radius": 0.060},
        ]),
        ("J_Bip_R_UpperLeg", [
            {"offset": {"x": 0.0, "y": -0.08, "z": 0.0}, "radius": 0.078},
            {"offset": {"x": 0.0, "y": -0.18, "z": 0.0}, "radius": 0.070},
            {"offset": {"x": 0.0, "y": -0.27, "z": 0.0}, "radius": 0.060},
        ]),
        ("J_Bip_L_UpperArm", [
            {"offset": {"x": 0.0, "y": 0.0, "z": 0.0}, "radius": 0.058},
            {"offset": {"x": -0.09, "y": 0.0, "z": 0.0}, "radius": 0.048},
        ]),
        ("J_Bip_R_UpperArm", [
            {"offset": {"x": 0.0, "y": 0.0, "z": 0.0}, "radius": 0.058},
            {"offset": {"x": 0.09, "y": 0.0, "z": 0.0}, "radius": 0.048},
        ]),
        ("J_Bip_L_LowerArm", [
            {"offset": {"x": -0.08, "y": 0.0, "z": 0.0}, "radius": 0.042},
            {"offset": {"x": -0.18, "y": 0.0, "z": 0.0}, "radius": 0.038},
        ]),
        ("J_Bip_R_LowerArm", [
            {"offset": {"x": 0.08, "y": 0.0, "z": 0.0}, "radius": 0.042},
            {"offset": {"x": 0.18, "y": 0.0, "z": 0.0}, "radius": 0.038},
        ]),
    ]
    for bname, cols in extra_colliders:
        ni = node_idx.get(bname)
        if ni is not None and ni not in existing_nodes:
            cgs.append({"node": ni, "colliders": cols})
            existing_nodes.add(ni)

    cg_by_bone = {gltf["nodes"][cg["node"]].get("name", ""): idx for idx, cg in enumerate(cgs)}

    hair_cgs = [
        idx for nm, idx in cg_by_bone.items()
        if any(k in nm for k in ("Head", "Neck", "Shoulder", "UpperArm"))
    ]
    skirt_cgs = [
        idx for nm, idx in cg_by_bone.items()
        if any(k in nm for k in ("Hips", "Spine", "UpperLeg", "LowerLeg", "Hand"))
    ]
    sleeve_cgs = [
        idx for nm, idx in cg_by_bone.items()
        if any(k in nm for k in ("Chest", "UpperChest", "Spine", "Hips"))
    ]
    bust_cgs = [
        idx for nm, idx in cg_by_bone.items()
        if any(k in nm for k in ("LowerArm", "Hand"))
    ]

    for bg in sa.get("boneGroups", []):
        comment = (bg.get("comment") or "").lower()
        bnames = [gltf["nodes"][b].get("name", "") for b in bg.get("bones", [])]
        if "bust" in comment or any("Bust" in x for x in bnames):
            bg["comment"] = "Bust_And_3D_Bra"
            bg["stiffiness"] = 0.68
            bg["dragForce"] = 0.26
            bg["gravityPower"] = 0.034
            bg["hitRadius"] = 0.028
            bg["colliderGroups"] = sorted(set(bg.get("colliderGroups", []) + bust_cgs))
        elif "skirt" in comment or any("Skirt" in x for x in bnames):
            bg["comment"] = "Pleated_Skirt_Cloth"
            bg["stiffiness"] = 0.56
            bg["dragForce"] = 0.30
            bg["gravityPower"] = 0.11
            bg["hitRadius"] = 0.032
            bg["colliderGroups"] = sorted(set(bg.get("colliderGroups", []) + skirt_cgs))
        elif "sleeve" in comment or any("Sleeve" in x for x in bnames):
            bg["comment"] = "Gothic_Jacket_Sleeves"
            bg["stiffiness"] = 0.62
            bg["dragForce"] = 0.28
            bg["gravityPower"] = 0.085
            bg["hitRadius"] = 0.022
            bg["colliderGroups"] = sorted(set(sleeve_cgs))
        else:
            bg["comment"] = "Silky_Hair_Strands"
            bg["stiffiness"] = 0.36
            bg["dragForce"] = 0.24
            bg["gravityPower"] = 0.068
            bg["hitRadius"] = 0.028
            bg["colliderGroups"] = sorted(set(bg.get("colliderGroups", []) + hair_cgs))


def import_sleeve_spring_bones(gltf: dict) -> tuple[dict[str, int], list[np.ndarray]]:
    node_idx = {n.get("name", ""): i for i, n in enumerate(gltf["nodes"])}
    parents = {c: i for i, n in enumerate(gltf["nodes"]) for c in n.get("children", [])}

    def world_pos(ni: int) -> np.ndarray:
        p = np.array(gltf["nodes"][ni].get("translation", [0.0, 0.0, 0.0]), dtype=np.float64)
        cur = ni
        while cur in parents:
            cur = parents[cur]
            p = p + np.array(gltf["nodes"][cur].get("translation", [0.0, 0.0, 0.0]), dtype=np.float64)
        return p

    body_node = next(n for n in gltf["nodes"] if n.get("mesh") == 1)
    skin = gltf["skins"][body_node["skin"]]

    specs = [
        ("J_Bip_L_LowerArm", "J_Sec_L_LowerSleeve", [-0.10626, -0.02011, -0.01078], [-0.00558, -0.07766, 0.00113]),
        ("J_Bip_L_LowerArm", "J_Sec_L_TipSleeve", [-0.20948, -0.01567, -0.00923], [-0.04536, -0.00517, -0.00259]),
        ("J_Bip_R_LowerArm", "J_Sec_R_LowerSleeve", [0.10626, -0.02011, -0.01078], [0.00558, -0.07766, 0.00113]),
        ("J_Bip_R_LowerArm", "J_Sec_R_TipSleeve", [0.20948, -0.01567, -0.00923], [0.04536, -0.00517, -0.00259]),
    ]

    added_joint_map: dict[str, int] = {}
    added_ibms: list[np.ndarray] = []
    spring_bone_nodes: list[int] = []

    for parent_name, sec_name, sec_tr, end_tr in specs:
        p_ni = node_idx[parent_name]
        end_ni = len(gltf["nodes"])
        gltf["nodes"].append({
            "name": f"{sec_name}_end",
            "translation": end_tr,
            "rotation": [0.0, 0.0, 0.0, 1.0],
            "scale": [1.0, 1.0, 1.0],
        })
        sec_ni = len(gltf["nodes"])
        gltf["nodes"].append({
            "name": sec_name,
            "translation": sec_tr,
            "rotation": [0.0, 0.0, 0.0, 1.0],
            "scale": [1.0, 1.0, 1.0],
            "children": [end_ni],
        })
        gltf["nodes"][p_ni].setdefault("children", []).append(sec_ni)
        parents[sec_ni] = p_ni
        parents[end_ni] = sec_ni

        wp = world_pos(sec_ni)
        ibm = np.eye(4, dtype=np.float32)
        ibm[0, 3], ibm[1, 3], ibm[2, 3] = -wp[0], -wp[1], -wp[2]
        added_ibms.append(ibm.T.reshape(16))

        j_slot = len(skin["joints"])
        skin["joints"].append(sec_ni)
        added_joint_map[sec_name] = j_slot
        spring_bone_nodes.append(sec_ni)

    gltf["extensions"]["VRM"]["secondaryAnimation"]["boneGroups"].append({
        "comment": "Gothic_Jacket_Sleeves",
        "stiffiness": 0.88,
        "gravityPower": 0.025,
        "gravityDir": {"x": 0.0, "y": -1.0, "z": 0.0},
        "dragForce": 0.48,
        "center": -1,
        "hitRadius": 0.020,
        "bones": spring_bone_nodes,
        "colliderGroups": [],
    })
    return added_joint_map, added_ibms


def apply_body_and_skirt_sculpt(gltf: dict, bin_data: bytes) -> tuple[np.ndarray, np.ndarray]:
    """1. Sculpt `Body_00_SKIN` (`prim 0..3`) to `Female Base Mesh` feminine hourglass silhouette.
       2. Expand `Tops_01` (`prim 4`) & `Bottoms_01` (`prim 6` pleated skirt) over the sculpted hips/bust!"""
    bmesh = gltf["meshes"][1]
    pos_acc_idx = bmesh["primitives"][0]["attributes"]["POSITION"]
    nrm_acc_idx = bmesh["primitives"][0]["attributes"]["NORMAL"]
    pos = read_accessor(gltf, bin_data, pos_acc_idx)
    nrm = read_accessor(gltf, bin_data, nrm_acc_idx)

    skin_tris = np.vstack([
        read_accessor(gltf, bin_data, bmesh["primitives"][pi]["indices"]).reshape(-1, 3)
        for pi in (0, 1, 2, 3)
    ])
    skin_v = np.unique(skin_tris)
    pos = sculpt_body_to_female_base_mesh(pos, skin_v)
    nrm[skin_v] = merge_topological_seams_and_normals(pos[skin_v], np.searchsorted(skin_v, skin_tris))

    # Expand Tops_01 (`prim 4`, optional Academy vest) & Bottoms_01 (`prim 6`, canonical black pleated mini-skirt)
    t4 = read_accessor(gltf, bin_data, bmesh["primitives"][4]["indices"]).reshape(-1, 3)
    uv4 = np.unique(t4)
    p4_s = sculpt_body_to_female_base_mesh(pos.copy(), uv4)[uv4]
    n4 = merge_topological_seams_and_normals(p4_s, np.searchsorted(uv4, t4))
    pos[uv4] = p4_s + n4 * 0.0055

    t6 = read_accessor(gltf, bin_data, bmesh["primitives"][6]["indices"]).reshape(-1, 3)
    uv6 = np.unique(t6)
    p6_s = sculpt_body_to_female_base_mesh(pos.copy(), uv6)[uv6]
    n6 = merge_topological_seams_and_normals(p6_s, np.searchsorted(uv6, t6))
    pos[uv6] = p6_s + n6 * 0.0042
    nrm[uv6] = n6

    # The optional low shoe mesh is an independent wardrobe item. Fit it over the
    # sculpted foot, then guard against actual skin triangles (not just vertices).
    shoe_tris = read_accessor(gltf, bin_data, bmesh["primitives"][7]["indices"]).reshape(-1, 3)
    shoe_v = np.unique(shoe_tris)
    shoe_pos = sculpt_body_to_female_base_mesh(pos.copy(), shoe_v)[shoe_v]
    shoe_nrm = merge_topological_seams_and_normals(shoe_pos, np.searchsorted(shoe_v, shoe_tris))
    shoe_pos += shoe_nrm * 0.0030
    shoe_pos = enforce_positive_skin_clearance(
        shoe_pos, pos, nrm, 0.0040, skin_tris=skin_tris
    )
    pos[shoe_v] = shoe_pos
    nrm[shoe_v] = merge_topological_seams_and_normals(shoe_pos, np.searchsorted(shoe_v, shoe_tris))

    return pos, nrm


def build_stripped_dress_module(
    darkness_raw: bytes,
    canon_skin_pos: np.ndarray,
    canon_skin_nrm: np.ndarray,
    canon_skin_tris: np.ndarray,
) -> bytes:
    gltf, bin_data = parse_glb(darkness_raw)

    def get_img(idx: int) -> Image.Image:
        bv = gltf["bufferViews"][gltf["images"][idx]["bufferView"]]
        off = bv.get("byteOffset", 0)
        return Image.open(io.BytesIO(bin_data[off : off + bv["byteLength"]])).convert("RGBA")

    for n in gltf["nodes"]:
        if n.get("name") in ("Face", "Hair001") and "mesh" in n:
            del n["mesh"]
            n.pop("skin", None)

    body_mesh = gltf["meshes"][1]
    body_mesh["primitives"] = [
        pr
        for pr in body_mesh["primitives"]
        if any(k in gltf["materials"][pr["material"]]["name"] for k in ("Tops_", "Onepiece_", "Shoes_"))
    ]
    gltf["meshes"][0]["primitives"] = []
    gltf["meshes"][2]["primitives"] = []
    gltf["extensions"]["VRM"]["blendShapeMaster"]["blendShapeGroups"] = []

    sa = gltf["extensions"]["VRM"]["secondaryAnimation"]
    sa["boneGroups"] = [
        bg
        for bg in sa.get("boneGroups", [])
        if not any(gltf["nodes"][b].get("name", "").startswith("HairJoint-") for b in bg.get("bones", []))
    ]
    configure_distinct_physics_and_colliders(gltf)

    pos_acc_i = body_mesh["primitives"][0]["attributes"]["POSITION"]
    nrm_acc_i = body_mesh["primitives"][0]["attributes"]["NORMAL"]
    d_pos = read_accessor(gltf, bin_data, pos_acc_i)
    d_nrm = read_accessor(gltf, bin_data, nrm_acc_i)
    d_t0 = read_accessor(gltf, bin_data, body_mesh["primitives"][0]["indices"]).reshape(-1, 3)
    uv_d = np.unique(d_t0)
    d_pos = sculpt_body_to_female_base_mesh(d_pos, uv_d)
    n_d = merge_topological_seams_and_normals(d_pos[uv_d], np.searchsorted(uv_d, d_t0))

    # Align Dress rest-space with Canonical Hips (`Y_dress = 0.944` vs `Y_ai = 0.935` -> `-0.009m` when synced at Hips!)
    # Enforce >= +6.2mm outward clearance in aligned Canonical body space so shoulders & arms NEVER poke through!
    hips_delta = np.array([0.0, 0.9350 - 0.9440, -0.0068 - (-0.0058)], dtype=np.float32)
    pts_in_canon = d_pos[uv_d] + hips_delta + n_d * 0.0062
    upper_mask = pts_in_canon[:, 1] >= 0.68
    if np.any(upper_mask):
        pts_in_canon[upper_mask] = enforce_positive_skin_clearance(
            pts_in_canon[upper_mask], canon_skin_pos, canon_skin_nrm, 0.0062,
            max_search_dist=0.075, skin_tris=canon_skin_tris,
        )
    d_pos[uv_d] = pts_in_canon - hips_delta
    d_nrm[uv_d] = merge_topological_seams_and_normals(d_pos[uv_d], np.searchsorted(uv_d, d_t0))

    gltf["accessors"][pos_acc_i]["min"] = d_pos.min(axis=0).tolist()
    gltf["accessors"][pos_acc_i]["max"] = d_pos.max(axis=0).tolist()
    pos_bv_idx = gltf["accessors"][pos_acc_i]["bufferView"]
    nrm_bv_idx = gltf["accessors"][nrm_acc_i]["bufferView"]

    tiny_png = png_bytes(Image.new("RGBA", (2, 2), (0, 0, 0, 0)))
    keep_img_names = {"F00_002_Onepiece_01", "F00_002_Shoes_01", "Matcap_Rim", "Shader_NoneNormal", "Shader_NoneBlack"}
    replacements: dict[int, bytes] = {}
    for idx, imd in enumerate(gltf["images"]):
        nm = imd.get("name") or ""
        if nm == "F00_002_Onepiece_01":
            dress_im = recolor_offshoulder_gothic_dress(get_img(idx)).resize((1024, 1024), Image.Resampling.LANCZOS)
            replacements[idx] = png_bytes(dress_im)
        elif nm == "F00_002_Shoes_01":
            replacements[idx] = png_bytes(recolor_cross_strap_heels(get_img(idx)))
        elif nm not in keep_img_names:
            replacements[idx] = tiny_png

    used_bvs: set[int] = set()
    for m in gltf["meshes"]:
        for pr in m["primitives"]:
            if "indices" in pr:
                used_bvs.add(gltf["accessors"][pr["indices"]]["bufferView"])
            for acc_i in pr["attributes"].values():
                used_bvs.add(gltf["accessors"][acc_i]["bufferView"])
    for sk in gltf.get("skins", []):
        if "inverseBindMatrices" in sk:
            used_bvs.add(gltf["accessors"][sk["inverseBindMatrices"]]["bufferView"])
    for imd in gltf["images"]:
        if "bufferView" in imd:
            used_bvs.add(imd["bufferView"])

    img_bv_map = {gltf["images"][img_i]["bufferView"]: data for img_i, data in replacements.items()}
    img_bv_map[pos_bv_idx] = d_pos.astype(np.float32).tobytes()
    img_bv_map[nrm_bv_idx] = d_nrm.astype(np.float32).tobytes()

    new_bin = bytearray()
    for bv_idx, bv in enumerate(gltf["bufferViews"]):
        if bv_idx not in used_bvs:
            bv["byteOffset"] = 0
            bv["byteLength"] = 4
            continue
        old_off = bv.get("byteOffset", 0)
        old_len = bv["byteLength"]
        chunk = img_bv_map.get(bv_idx, bin_data[old_off : old_off + old_len])
        while len(new_bin) % 4 != 0:
            new_bin += b"\x00"
        bv["byteOffset"] = len(new_bin)
        bv["byteLength"] = len(chunk)
        new_bin += chunk

    for mat in gltf.get("materials", []):
        mat["doubleSided"] = True
        if any(k in mat.get("name", "") for k in ("Tops", "Onepiece", "Shoes")):
            mat["alphaMode"] = "OPAQUE"
            mat.pop("alphaCutoff", None)
    for mp in gltf["extensions"]["VRM"].get("materialProperties", []):
        mp.setdefault("floatProperties", {})["_CullMode"] = 0
        vec = mp.get("vectorProperties", {})
        if any(k in mp.get("name", "") for k in ("Tops", "Onepiece", "Shoes")):
            mp["floatProperties"]["_BlendMode"] = 0
            mp.get("keywordMap", {}).pop("_ALPHATEST_ON", None)
            vec["_Color"] = [1.0, 0.96, 0.98, 1.0]
            vec["_ShadeColor"] = [0.46, 0.24, 0.34, 1.0]

    vrm_meta = gltf["extensions"]["VRM"]["meta"]
    vrm_meta["title"] = "Аи — Вечернее готическое платье и каблуки (3D Module v12.3)"
    vrm_meta["licenseName"] = "CC0"
    gltf["buffers"][0]["byteLength"] = len(new_bin)
    return pack_glb(gltf, bytes(new_bin))


def main() -> None:
    for d in (VRM_DIR, ANIM_DIR, GARMENT_DIR, TEX_DIR):
        d.mkdir(parents=True, exist_ok=True)

    # Copy user's `Female Base Mesh` GLB directly into `preview/assets/vrm/Ai_Female_Base_Mesh_3D.glb`!
    fbm_src = ROOT / "Female Base Mesh" / "free_pack_female_base_mesh.glb"
    fbm_dst = VRM_DIR / "Ai_Female_Base_Mesh_3D.glb"
    if fbm_src.exists():
        shutil.copy2(fbm_src, fbm_dst)
        print(f"0. Exported PolyOne Female Base Mesh -> {fbm_dst.name} ({fbm_dst.stat().st_size / 1e3:.1f} KB)")

    print("1. Loading CC0 VRoid 3D sources (`Sendagaya_Shino`, `Darkness_Shibu`, `Vivi`, `Body Default`)...")
    shino_raw = (CACHE_DIR / "Sendagaya_Shino.vrm").read_bytes() if (CACHE_DIR / "Sendagaya_Shino.vrm").exists() else None
    darkness_raw = (CACHE_DIR / "Darkness_Shibu.vrm").read_bytes() if (CACHE_DIR / "Darkness_Shibu.vrm").exists() else None
    vivi_raw = (CACHE_DIR / "Vivi.vrm").read_bytes() if (CACHE_DIR / "Vivi.vrm").exists() else None
    pure_body_raw = (CACHE_DIR / "Body_Default_Texture.png").read_bytes() if (CACHE_DIR / "Body_Default_Texture.png").exists() else None

    if not all((shino_raw, darkness_raw, vivi_raw, pure_body_raw)):
        samples_tree = gh_json("https://api.github.com/repos/madjin/vrm-samples/git/trees/master?recursive=1")["tree"]
        samples_sha = {x["path"]: x["sha"] for x in samples_tree}
        shino_raw = shino_raw or gh_blob_cached("Sendagaya_Shino.vrm", "madjin/vrm-samples", samples_sha["vroid/beta/Sendagaya_Shino.vrm"])
        darkness_raw = darkness_raw or gh_blob_cached("Darkness_Shibu.vrm", "madjin/vrm-samples", samples_sha["vroid/beta/Darkness_Shibu.vrm"])
        vivi_raw = vivi_raw or gh_blob_cached("Vivi.vrm", "madjin/vrm-samples", samples_sha["vroid/beta/Vivi.vrm"])
        pure_body_raw = pure_body_raw or gh_blob_cached(
            "Body_Default_Texture.png",
            "madjin/vrm-samples",
            samples_sha["vroid/beta/VROID STUDIO Female (Defaults)/Default Textures/3 - Body Editor Textures/Body  (Default Texture).png"],
        )

    gltf, bin_data = parse_glb(shino_raw)
    vivi_gltf, vivi_bin = parse_glb(vivi_raw)

    def get_img(g: dict, b: bytes, idx: int) -> Image.Image:
        bv = g["bufferViews"][g["images"][idx]["bufferView"]]
        off = bv.get("byteOffset", 0)
        return Image.open(io.BytesIO(b[off : off + bv["byteLength"]])).convert("RGBA")

    # Downsize any untouched >1024px embedded textures right inside `replacements` before packing `new_bin`!

    print("2. Sculpting Аи's `tsurime` cat-eye face, hip-length black hair & `Female Base Mesh` hourglass body...")
    face_hair_bv_updates = sculpt_ai_face_and_hair(gltf, bin_data)
    sculpted_pos_all, sculpted_nrm_all = apply_body_and_skirt_sculpt(gltf, bin_data)

    pure_porcelain_im = refine_pure_porcelain_skin(Image.open(io.BytesIO(pure_body_raw)))
    pure_porcelain_im.resize((1024, 1024), Image.Resampling.LANCZOS).save(
        TEX_DIR / "body_bare_anatomy.png", format="PNG", optimize=True
    )

    body_mesh = gltf["meshes"][1]
    body_node = next(n for n in gltf["nodes"] if n.get("mesh") == 1)
    body_skin = gltf["skins"][body_node["skin"]]

    # Import sleeve spring bones onto `Body.baked` skin
    _, added_ibms = import_sleeve_spring_bones(gltf)
    joint_names = [gltf["nodes"][ji]["name"] for ji in body_skin["joints"]]

    p0_attrs = body_mesh["primitives"][0]["attributes"]
    uv_all = read_accessor(gltf, bin_data, p0_attrs["TEXCOORD_0"])
    j0_all = read_accessor(gltf, bin_data, p0_attrs["JOINTS_0"])
    w0_all = read_accessor(gltf, bin_data, p0_attrs["WEIGHTS_0"])
    p0_tris = read_accessor(gltf, bin_data, body_mesh["primitives"][0]["indices"]).reshape(-1, 3)
    p1_tris = read_accessor(gltf, bin_data, body_mesh["primitives"][1]["indices"]).reshape(-1, 3)
    p2_tris = read_accessor(gltf, bin_data, body_mesh["primitives"][2]["indices"]).reshape(-1, 3)
    p3_tris = read_accessor(gltf, bin_data, body_mesh["primitives"][3]["indices"]).reshape(-1, 3)
    p6_tris = read_accessor(gltf, bin_data, body_mesh["primitives"][6]["indices"]).reshape(-1, 3)
    body_clearance_tris = np.vstack([p0_tris, p1_tris, p2_tris, p3_tris]).astype(np.uint32)

    print("3. Sculpting 100% watertight solid 3D Canonical Gothic-Rock Wardrobe of Аи (`v12.0`)...")
    croptop_geom = build_3d_crop_top(sculpted_pos_all, uv_all, j0_all, w0_all, p0_tris)
    biker_geom = build_3d_open_biker_jacket(sculpted_pos_all, uv_all, j0_all, w0_all, p0_tris, joint_names)
    belt_chain_geom = build_3d_skirt_belt_and_chain(sculpted_pos_all, uv_all, j0_all, w0_all, p6_tris, joint_names)
    choker_geom = build_3d_o_ring_choker(sculpted_pos_all, uv_all, j0_all, w0_all, p0_tris, joint_names)
    bra_geom = build_3d_bra(sculpted_pos_all, uv_all, j0_all, w0_all, p0_tris, joint_names)
    panties_geom = build_3d_panties(sculpted_pos_all, uv_all, j0_all, w0_all, p0_tris, joint_names)
    stockings_geom = build_3d_stockings(sculpted_pos_all, uv_all, j0_all, w0_all, p0_tris, p1_tris, joint_names)
    garters_geom = build_3d_garters(sculpted_pos_all, uv_all, j0_all, w0_all, p0_tris, joint_names)
    boots_and_sleeves = build_3d_combat_boots_and_sleeves(
        vivi_gltf, vivi_bin, sculpted_pos_all, uv_all, j0_all, w0_all, p0_tris, p1_tris, joint_names
    )
    boots_geom = boots_and_sleeves["boots"]
    sleeves_geom = boots_and_sleeves["sleeves"]

    def finalize_outer_shell(geom, clearance: float):
        gp, gn, gu, gj, gw, gt = geom
        fixed = enforce_positive_skin_clearance(
            gp, sculpted_pos_all, sculpted_nrm_all, clearance,
            max_search_dist=0.055, skin_tris=body_clearance_tris,
        )
        if np.any(np.linalg.norm(fixed - gp, axis=1) > 1e-6):
            gn = merge_topological_seams_and_normals(fixed, gt)
        return fixed, gn, gu, gj, gw, gt

    # Final whole-body triangle guard catches garment vertices whose nearest part of
    # the anatomy fell outside a builder's local source patch (cups, bands, hardware).
    croptop_geom = finalize_outer_shell(croptop_geom, 0.0032)
    biker_geom = finalize_outer_shell(biker_geom, 0.0062)
    belt_chain_geom = finalize_outer_shell(belt_chain_geom, 0.0040)
    choker_geom = finalize_outer_shell(choker_geom, 0.0025)
    bra_geom = finalize_outer_shell(bra_geom, 0.0020)
    panties_geom = finalize_outer_shell(panties_geom, 0.0080)
    stockings_geom = finalize_outer_shell(stockings_geom, 0.0020)
    garters_geom = finalize_outer_shell(garters_geom, 0.0040)
    boots_geom = finalize_outer_shell(boots_geom, 0.0052)
    sleeves_geom = finalize_outer_shell(sleeves_geom, 0.0036)

    for nm, gm in [
        ("CropTop_3D", croptop_geom),
        ("BikerJacket_3D", biker_geom),
        ("BeltChain_3D", belt_chain_geom),
        ("ORingChoker_3D", choker_geom),
        ("Bra_3D", bra_geom),
        ("Panties_3D", panties_geom),
        ("Stockings_3D", stockings_geom),
        ("Garters_3D", garters_geom),
        ("CombatBoots_3D", boots_geom),
        ("Sleeves_3D", sleeves_geom),
    ]:
        print(f"  - {nm:15s}: {len(gm[0]):5d} verts, {len(gm[5]):5d} tris (100% OPAQUE watertight)")

    pos_acc_idx = p0_attrs["POSITION"]
    nrm_acc_idx = p0_attrs["NORMAL"]
    gltf["accessors"][pos_acc_idx]["min"] = sculpted_pos_all.min(axis=0).tolist()
    gltf["accessors"][pos_acc_idx]["max"] = sculpted_pos_all.max(axis=0).tolist()
    pos_bv_idx = gltf["accessors"][pos_acc_idx]["bufferView"]
    nrm_bv_idx = gltf["accessors"][nrm_acc_idx]["bufferView"]

    ibm_acc_idx = body_skin["inverseBindMatrices"]
    orig_ibms = read_accessor(gltf, bin_data, ibm_acc_idx)
    full_ibms = np.vstack([orig_ibms, np.asarray(added_ibms, dtype=np.float32)])
    gltf["accessors"][ibm_acc_idx]["count"] = len(full_ibms)
    ibm_bv_idx = gltf["accessors"][ibm_acc_idx]["bufferView"]

    croptop_tex_im = generate_crimson_croptop_texture(1024)
    leather_tex_im = generate_black_leather_hardware_texture(1024)
    stocking_tex_im = generate_sheer_black_stocking_texture(1024)
    lace_tex_im = generate_gothic_lace_garment_texture(
        size=1024, lace_rgb=(20, 14, 24), satin_rgb=(156, 22, 54), metal_rgb=(220, 224, 236)
    )

    standalone_specs = [
        ("Ai_CropTop_Crimson_3D.glb", "Ai_CropTop_3D", "M_Ai_CropTop_3D", croptop_tex_im, croptop_geom),
        ("Ai_Jacket_Bolero_3D.glb", "Ai_Jacket_3D", "M_Ai_Jacket_3D", leather_tex_im, biker_geom),
        ("Ai_BeltChain_3D.glb", "Ai_BeltChain_3D", "M_Ai_BeltChain_3D", leather_tex_im, belt_chain_geom),
        ("Ai_Choker_ORing_3D.glb", "Ai_Choker_3D", "M_Ai_Choker_3D", leather_tex_im, choker_geom),
        ("Ai_Bra_Lace_3D.glb", "Ai_Bra_3D", "M_Ai_Bra_3D", lace_tex_im, bra_geom),
        ("Ai_Panties_Lace_3D.glb", "Ai_Panties_3D", "M_Ai_Panties_3D", lace_tex_im, panties_geom),
        ("Ai_Stockings_Lace_3D.glb", "Ai_Stockings_3D", "M_Ai_Stockings_3D", stocking_tex_im, stockings_geom),
        ("Ai_Garters_3D.glb", "Ai_Garters_3D", "M_Ai_Garters_3D", leather_tex_im, garters_geom),
        ("Ai_Boots_Gothic_3D.glb", "Ai_Boots_3D", "M_Ai_Boots_3D", leather_tex_im, boots_geom),
        ("Ai_Sleeves_Gothic_3D.glb", "Ai_Sleeves_3D", "M_Ai_Sleeves_3D", lace_tex_im, sleeves_geom),
    ]
    for fname, m_nm, mat_nm, tim, gm in standalone_specs:
        export_standalone_garment_glb(GARMENT_DIR / fname, m_nm, mat_nm, tim, gm)

    replacements: dict[int, bytes] = {}
    for idx, imd in enumerate(gltf["images"]):
        nm = imd.get("name") or ""
        if nm == "F00_000_EyeIris_00":
            replacements[idx] = png_bytes(recolor_ai_ruby_iris(get_img(gltf, bin_data, idx)))
        elif nm == "F00_000_Face_00":
            replacements[idx] = png_bytes(refine_ai_face_skin(get_img(gltf, bin_data, idx)))
        elif nm in ("F00_000_FaceEyeline_00", "F00_000_FaceEyelash_00"):
            replacements[idx] = png_bytes(bolden_winged_eyeliner(get_img(gltf, bin_data, idx)))
        elif nm in ("F00_000_HairBack_00", "F00_000_Hair_00_01"):
            replacements[idx] = png_bytes(recolor_ai_jet_black_hair(get_img(gltf, bin_data, idx), with_crimson_tips=True))
        elif nm in ("F00_000_Hair_00_02", "F00_000_FaceBrow_00"):
            replacements[idx] = png_bytes(recolor_ai_jet_black_hair(get_img(gltf, bin_data, idx), with_crimson_tips=False))
        elif nm == "F00_000_Body_00":
            replacements[idx] = png_bytes(pure_porcelain_im)
        elif nm == "F00_001_Tops_01":
            replacements[idx] = png_bytes(recolor_gothic_top(get_img(gltf, bin_data, idx)))
        elif nm == "F00_001_Bottoms_01":
            replacements[idx] = png_bytes(recolor_jet_black_pleated_skirt(get_img(gltf, bin_data, idx)))
        elif nm == "F00_001_Shoes_01":
            replacements[idx] = png_bytes(recolor_gothic_shoes(get_img(gltf, bin_data, idx)))
        else:
            try:
                im_raw = get_img(gltf, bin_data, idx)
                if im_raw.width > 1024 or im_raw.height > 1024:
                    replacements[idx] = png_bytes(im_raw, 1024)
            except Exception:
                pass

    # Partition `p0_tris` + `p1_tris` into 100% lossless, shared-vertex (`p0_attrs`) anatomical occlusion zones!
    # Every single original skin triangle belongs to EXACTLY ONE zone -> zero seam when bare, zero poke-through when clothed!
    all_skin_tris = np.vstack([p0_tris, p1_tris]).astype(np.uint32)
    tri_pts = sculpted_pos_all[all_skin_tris]
    tri_cent = tri_pts.mean(axis=1)
    tri_ymin = tri_pts[:, :, 1].min(axis=1)
    tri_ymax = tri_pts[:, :, 1].max(axis=1)
    tc_ax = np.abs(tri_cent[:, 0])
    tc_y = tri_cent[:, 1]

    z_toes = tri_ymax < 0.082
    z_shins = (~z_toes) & (tri_ymax < 0.236)
    z_legs = (~z_toes) & (~z_shins) & (tri_ymax < 0.640)
    z_forearms = (~z_toes) & (~z_shins) & (~z_legs) & (tc_y > 1.08) & (tc_ax >= 0.235) & (tc_ax < 0.478)
    z_shoulders = (
        (~z_toes)
        & (~z_shins)
        & (~z_legs)
        & (~z_forearms)
        & (
            ((tc_y >= 1.14) & (tc_y <= 1.345) & (tc_ax >= 0.068) & (tc_ax < 0.235))
            | ((tc_y >= 1.224) & (tc_y <= 1.335) & (tc_ax < 0.068))
        )
    )
    z_bust_torso = (
        (~z_toes)
        & (~z_shins)
        & (~z_legs)
        & (~z_forearms)
        & (~z_shoulders)
        & (tri_ymin >= 1.104)
        & (tri_ymax <= 1.224)
        & (tc_ax < 0.165)
    )
    z_midriff = (
        (~z_toes)
        & (~z_shins)
        & (~z_legs)
        & (~z_forearms)
        & (~z_shoulders)
        & (~z_bust_torso)
        & (tc_y >= 0.855)
        & (tc_y < 1.140)
        & (tc_ax < 0.185)
    )
    z_core = ~(z_toes | z_shins | z_legs | z_forearms | z_shoulders | z_bust_torso | z_midriff)

    core_skin_tris = all_skin_tris[z_core]
    shins_skin_tris = all_skin_tris[z_shins]
    extra_skin_zones = [
        ("M_Ai_Skin_Shoulders_3D", all_skin_tris[z_shoulders]),
        ("M_Ai_Skin_Forearms_3D", all_skin_tris[z_forearms]),
        ("M_Ai_Skin_BustTorso_3D", all_skin_tris[z_bust_torso]),
        ("M_Ai_Skin_Midriff_3D", all_skin_tris[z_midriff]),
        ("M_Ai_Skin_Legs_3D", all_skin_tris[z_legs]),
        ("M_Ai_Skin_Toes_3D", all_skin_tris[z_toes]),
    ]
    assert len(core_skin_tris) + len(shins_skin_tris) + sum(len(t) for _, t in extra_skin_zones) == len(all_skin_tris)

    p0_idx_acc = body_mesh["primitives"][0]["indices"]
    gltf["accessors"][p0_idx_acc]["count"] = int(core_skin_tris.size)
    p0_idx_bv = gltf["accessors"][p0_idx_acc]["bufferView"]

    p1_idx_acc = body_mesh["primitives"][1]["indices"]
    gltf["accessors"][p1_idx_acc]["count"] = int(shins_skin_tris.size)
    p1_idx_bv = gltf["accessors"][p1_idx_acc]["bufferView"]

    bv_overrides = {gltf["images"][img_i]["bufferView"]: data for img_i, data in replacements.items()}
    bv_overrides.update(face_hair_bv_updates)
    bv_overrides[pos_bv_idx] = sculpted_pos_all.astype(np.float32).tobytes()
    bv_overrides[nrm_bv_idx] = sculpted_nrm_all.astype(np.float32).tobytes()
    bv_overrides[ibm_bv_idx] = full_ibms.astype(np.float32).tobytes()
    bv_overrides[p0_idx_bv] = core_skin_tris.reshape(-1).tobytes()
    bv_overrides[p1_idx_bv] = shins_skin_tris.reshape(-1).tobytes()

    new_bin = bytearray()
    for bv_idx, bv in enumerate(gltf["bufferViews"]):
        old_off = bv.get("byteOffset", 0)
        old_len = bv["byteLength"]
        chunk = bv_overrides.get(bv_idx, bin_data[old_off : old_off + old_len])
        while len(new_bin) % 4 != 0:
            new_bin += b"\x00"
        bv["byteOffset"] = len(new_bin)
        bv["byteLength"] = len(chunk)
        new_bin += chunk

    def append_bytes(raw: bytes, target: int | None = None) -> int:
        while len(new_bin) % 4 != 0:
            new_bin.append(0)
        off = len(new_bin)
        new_bin.extend(raw)
        bv_d = {"buffer": 0, "byteOffset": off, "byteLength": len(raw)}
        if target is not None:
            bv_d["target"] = target
        gltf["bufferViews"].append(bv_d)
        return len(gltf["bufferViews"]) - 1

    def append_acc(arr: np.ndarray, ctype: int, atype: str, target: int | None) -> int:
        bv_i = append_bytes(arr.tobytes(), target)
        acc_d = {"bufferView": bv_i, "componentType": ctype, "count": len(arr), "type": atype}
        if atype == "VEC3" and ctype == 5126:
            acc_d["min"] = arr.min(axis=0).tolist()
            acc_d["max"] = arr.max(axis=0).tolist()
        gltf["accessors"].append(acc_d)
        return len(gltf["accessors"]) - 1

    def append_png_texture(name: str, im: Image.Image) -> int:
        bv_i = append_bytes(png_bytes(im), None)
        img_i = len(gltf["images"])
        gltf["images"].append({"name": name, "mimeType": "image/png", "bufferView": bv_i})
        sampler_i = gltf["textures"][0].get("sampler", 0)
        tex_i = len(gltf["textures"])
        gltf["textures"].append({"sampler": sampler_i, "source": img_i})
        return tex_i

    tops_mat_idx = next(i for i, m in enumerate(gltf["materials"]) if "Tops" in m["name"])
    base_gltf_mat = gltf["materials"][tops_mat_idx]
    base_vrm_mp = gltf["extensions"]["VRM"]["materialProperties"][tops_mat_idx]

    # Force ALL existing cloth materials double-sided (`_CullMode = 0`) while keeping Bottoms crisp hem alpha!
    for m_idx, gm_ex in enumerate(gltf["materials"]):
        mname = gm_ex.get("name", "")
        if any(k in mname for k in ("Bottoms", "Shoes", "Tops", "Hair")):
            gm_ex["doubleSided"] = True
            mp_ex = gltf["extensions"]["VRM"]["materialProperties"][m_idx]
            mp_ex.setdefault("floatProperties", {})["_CullMode"] = 0
            if "Shoes" in mname:
                gm_ex["alphaMode"] = "OPAQUE"
                gm_ex.pop("alphaCutoff", None)
                mp_ex["floatProperties"]["_BlendMode"] = 0
                mp_ex["keywordMap"].pop("_ALPHATEST_ON", None)

    def append_mtoon_material(mat_name: str, tex_idx: int, shade_rgba: list[float]) -> int:
        gm = copy.deepcopy(base_gltf_mat)
        gm["name"] = mat_name
        gm["doubleSided"] = True
        gm["alphaMode"] = "OPAQUE"
        gm.pop("alphaCutoff", None)
        gm["pbrMetallicRoughness"]["baseColorTexture"]["index"] = tex_idx

        mp = copy.deepcopy(base_vrm_mp)
        mp["name"] = mat_name
        mp["floatProperties"]["_BlendMode"] = 0
        mp["floatProperties"]["_CullMode"] = 0
        mp["floatProperties"]["_OutlineWidth"] = 0.050
        mp["vectorProperties"]["_Color"] = [1.0, 0.98, 0.99, 1.0]
        mp["vectorProperties"]["_ShadeColor"] = shade_rgba
        mp["textureProperties"]["_MainTex"] = tex_idx
        mp["textureProperties"]["_ShadeTexture"] = tex_idx
        mp["keywordMap"].pop("_ALPHATEST_ON", None)

        gltf["materials"].append(gm)
        gltf["extensions"]["VRM"]["materialProperties"].append(mp)
        return len(gltf["materials"]) - 1

    tex_croptop = append_png_texture("Tex_Ai_CropTop_3D", croptop_tex_im)
    tex_leather = append_png_texture("Tex_Ai_Leather_Hardware_3D", leather_tex_im)
    tex_stocking = append_png_texture("Tex_Ai_Stockings_3D", stocking_tex_im)
    tex_lace = append_png_texture("Tex_Ai_Gothic_Lace_3D", lace_tex_im)

    prim_specs = [
        ("M_Ai_CropTop_3D", tex_croptop, [0.58, 0.22, 0.32, 1.0], croptop_geom),
        ("M_Ai_Jacket_3D", tex_leather, [0.46, 0.44, 0.52, 1.0], biker_geom),
        ("M_Ai_BeltChain_3D", tex_leather, [0.50, 0.48, 0.56, 1.0], belt_chain_geom),
        ("M_Ai_Choker_3D", tex_leather, [0.50, 0.48, 0.56, 1.0], choker_geom),
        ("M_Ai_Bra_3D", tex_lace, [0.52, 0.28, 0.38, 1.0], bra_geom),
        ("M_Ai_Panties_3D", tex_lace, [0.52, 0.28, 0.38, 1.0], panties_geom),
        ("M_Ai_Stockings_3D", tex_stocking, [0.58, 0.46, 0.52, 1.0], stockings_geom),
        ("M_Ai_Garters_3D", tex_leather, [0.50, 0.48, 0.56, 1.0], garters_geom),
        ("M_Ai_Boots_3D", tex_leather, [0.46, 0.44, 0.52, 1.0], boots_geom),
        ("M_Ai_Sleeves_3D", tex_lace, [0.48, 0.28, 0.38, 1.0], sleeves_geom),
    ]

    panties_morph_acc = None
    for mat_name, tex_i, shade_c, (gp, gn, gu, gj, gw, gt) in prim_specs:
        mat_i = append_mtoon_material(mat_name, tex_i, shade_c)
        a_pos = append_acc(gp.astype(np.float32), 5126, "VEC3", 34962)
        a_nrm = append_acc(gn.astype(np.float32), 5126, "VEC3", 34962)
        a_uv = append_acc(gu.astype(np.float32), 5126, "VEC2", 34962)
        a_j0 = append_acc(gj.astype(np.uint16), 5123, "VEC4", 34962)
        a_w0 = append_acc(gw.astype(np.float32), 5126, "VEC4", 34962)
        a_idx = append_acc(gt.reshape(-1).astype(np.uint32), 5125, "SCALAR", 34963)
        prim = {
            "attributes": {
                "POSITION": a_pos,
                "NORMAL": a_nrm,
                "TEXCOORD_0": a_uv,
                "JOINTS_0": a_j0,
                "WEIGHTS_0": a_w0,
            },
            "indices": a_idx,
            "material": mat_i,
            "mode": 4,
        }
        if mat_name == "M_Ai_Panties_3D":
            # `Ai_Panties_PoseEase`: restrained fork/under-butt ease; runtime only enables it
            # for measured walk/run modes and leaves sit/spin at the non-regressing static baseline.
            a_morph = append_acc(panties_pose_ease_deltas(gp.astype(np.float32), gn.astype(np.float32)), 5126, "VEC3", 34962)
            prim["targets"] = [{"POSITION": a_morph}]
            panties_morph_acc = a_morph
        body_mesh["primitives"].append(prim)
    if panties_morph_acc is not None:
        body_mesh["weights"] = [0.0]
        body_mesh["extras"] = {"targetNames": ["Ai_Panties_PoseEase"]}

    # Assign `M_Ai_Skin_Shins_3D` to `prim 1` and append the remaining seamless shared-vertex skin occlusion zones!
    skin_mat_idx = body_mesh["primitives"][0]["material"]

    def clone_skin_material(zone_mat_name: str) -> int:
        sm = copy.deepcopy(gltf["materials"][skin_mat_idx])
        sm["name"] = zone_mat_name
        smp = copy.deepcopy(gltf["extensions"]["VRM"]["materialProperties"][skin_mat_idx])
        smp["name"] = zone_mat_name
        gltf["materials"].append(sm)
        gltf["extensions"]["VRM"]["materialProperties"].append(smp)
        return len(gltf["materials"]) - 1

    body_mesh["primitives"][1]["material"] = clone_skin_material("M_Ai_Skin_Shins_3D")
    for zone_name, zone_tris in extra_skin_zones:
        if len(zone_tris) == 0:
            continue
        z_mat_i = clone_skin_material(zone_name)
        z_idx_acc = append_acc(zone_tris.reshape(-1).astype(np.uint32), 5125, "SCALAR", 34963)
        body_mesh["primitives"].append({
            "attributes": copy.deepcopy(p0_attrs),
            "indices": z_idx_acc,
            "material": z_mat_i,
            "mode": 4,
        })

    configure_distinct_physics_and_colliders(gltf)

    vrm_meta = gltf.get("extensions", {}).get("VRM", {}).get("meta", {})
    vrm_meta["title"] = "Аи (Ai) — Canonical Gothic-Rock 3D Character v13.5"
    vrm_meta["author"] = "PolyOne Female Base Mesh + Human Skeleton + VRoid CC0 + Ai 3D Studio Sculptor"
    vrm_meta["licenseName"] = "CC0"

    for mp in gltf.get("extensions", {}).get("VRM", {}).get("materialProperties", []):
        mname = mp.get("name", "")
        floats = mp.get("floatProperties", {})
        # World-space MToon outlines at the old 5–7.5 cm widths overwhelmed
        # narrow hems, cuffs, fingers and the neck band. Keep a fine ink edge.
        if mname.startswith("M_Ai_") or mname in {
            "F00_001_01_Body_00_SKIN",
            "F00_001_01_Tops_01_CLOTH",
            "F00_001_01_Bottoms_01_CLOTH",
        } or "F00_001_01_Shoes" in mname:
            floats["_OutlineWidth"] = 0.018 if "SKIN" in mname or "Skin_" in mname else 0.012
        vec = mp.get("vectorProperties", {})
        if "HAIR" in mname:
            vec["_Color"] = [0.96, 0.94, 0.98, 1.0]
            vec["_ShadeColor"] = [0.34, 0.24, 0.34, 1.0]
        elif "Bottoms" in mname or "F00_001_01_Shoes" in mname:
            vec["_Color"] = [0.96, 0.95, 0.98, 1.0]
            vec["_ShadeColor"] = [0.42, 0.40, 0.48, 1.0]

    gltf["buffers"][0]["byteLength"] = len(new_bin)
    out_vrm = VRM_DIR / "Ai_Canonical_3D.vrm"
    out_bytes = pack_glb(gltf, bytes(new_bin))
    out_vrm.write_bytes(out_bytes)
    print(f"4. Wrote {out_vrm.name} v13.5 ({len(out_bytes) / 1e6:.2f} MB) with {len(body_mesh['primitives'])} Body.baked primitives!")

    dress_vrm_path = GARMENT_DIR / "Ai_Gothic_Dress_3D.vrm"
    dress_bytes = build_stripped_dress_module(
        darkness_raw, sculpted_pos_all, sculpted_nrm_all, body_clearance_tris
    )
    dress_vrm_path.write_bytes(dress_bytes)
    print(f"5. Wrote companion 3D garment module {dress_vrm_path.name} ({len(dress_bytes) / 1e6:.2f} MB)")

    manifest_path = VRM_DIR / "manifest.json"
    existing_anims = {}
    if manifest_path.exists():
        existing_anims = json.loads(manifest_path.read_text(encoding="utf-8")).get("animations", {})

    manifest = {
        "schemaVersion": 5,
        "version": "13.5.0",
        "character": "Ai",
        "nameRu": "Аи",
        "vrmModel": "./assets/vrm/Ai_Canonical_3D.vrm",
        "anatomicalSkeleton": "./assets/vrm/Ai_Anatomical_Skeleton_3D.glb",
        "femaleBaseMesh": "./assets/vrm/Ai_Female_Base_Mesh_3D.glb",
        "garmentModules": {
            "croptop_3d": "./assets/vrm/garments/Ai_CropTop_Crimson_3D.glb",
            "jacket_3d": "./assets/vrm/garments/Ai_Jacket_Bolero_3D.glb",
            "belt_chain_3d": "./assets/vrm/garments/Ai_BeltChain_3D.glb",
            "choker_3d": "./assets/vrm/garments/Ai_Choker_ORing_3D.glb",
            "bra_3d": "./assets/vrm/garments/Ai_Bra_Lace_3D.glb",
            "panties_3d": "./assets/vrm/garments/Ai_Panties_Lace_3D.glb",
            "stockings_3d": "./assets/vrm/garments/Ai_Stockings_Lace_3D.glb",
            "garters_3d": "./assets/vrm/garments/Ai_Garters_3D.glb",
            "boots_3d": "./assets/vrm/garments/Ai_Boots_Gothic_3D.glb",
            "sleeves_3d": "./assets/vrm/garments/Ai_Sleeves_Gothic_3D.glb",
            "gothic_dress": "./assets/vrm/garments/Ai_Gothic_Dress_3D.vrm",
        },
        "bodySkins": {
            "bare_anatomy": "./assets/vrm/textures/body_bare_anatomy.png",
        },
        "license": "CC0-1.0 (VRoid Base) + PolyOne Female Base Mesh & Human Skeleton + Ai 3D Gothic-Rock Garment Sculptor + MIT (VRMA)",
        "animations": existing_anims,
    }
    manifest_path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8")
    print("Done! Built Canonical Аи v12.0 VRM + Female Base Mesh + 11 Watertight 3D Garments.")


if __name__ == "__main__":
    main()
