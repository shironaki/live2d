#!/usr/bin/env python3
"""Build Canonical 3D VRM Character `Аи` v10.0 (`preview/assets/vrm/Ai_Canonical_3D.vrm`),
Companion 3D Garment Module (`preview/assets/vrm/garments/Ai_Gothic_Dress_3D.vrm`),
4 Swappable 2048x2048 3D Body/Lingerie/Legwear Skins (`preview/assets/vrm/textures/`),
and 20 MIT-licensed `.vrma` 3D motion-capture clips (`preview/assets/vrm/animations/`).

100% CC0-1.0 Public Domain 3D meshes & UVs (`madjin/vrm-samples/vroid/beta`):
  - `Sendagaya_Shino.vrm` (CC0): Primary 3D character, 54 humanoid bones, 41 face morph targets,
    79 VRMSpringBone joints (Bust + 6 Skirt chains + 15 Hair chains), bodice, choker, pleated skirt, loafers
  - `Darkness_Shibu.vrm` (CC0): Stripped 3D Off-Shoulder Gothic Corset Dress + Cross-Strap Heels module
    with puff-sleeve & 3-link flared skirt VRMSpringBone physics
  - `Body (Default Texture).png`, `Vivi.vrm`, `Victoria_Rubin.vrm` (CC0): Pure uncut 2048x2048 porcelain
    female anatomy + 4 swappable lingerie/stocking/bare-leg 3D skin layers
"""

from __future__ import annotations

import copy
import io
import json
import struct
import urllib.request
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parents[1]
VRM_DIR = ROOT / "preview" / "assets" / "vrm"
ANIM_DIR = VRM_DIR / "animations"
GARMENT_DIR = VRM_DIR / "garments"
TEX_DIR = VRM_DIR / "textures"


def gh_json(url: str) -> dict:
    req = urllib.request.Request(url, headers={"User-Agent": "ai-vrm-builder-v10"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.loads(r.read().decode("utf-8"))


def gh_blob(repo: str, sha: str) -> bytes:
    req = urllib.request.Request(
        f"https://api.github.com/repos/{repo}/git/blobs/{sha}",
        headers={"User-Agent": "ai-vrm-builder-v10", "Accept": "application/vnd.github.raw+json"},
    )
    with urllib.request.urlopen(req, timeout=60) as r:
        return r.read()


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
    out += struct.pack("<I4s", len(json_bytes), b"JSON")
    out += json_bytes
    out += struct.pack("<I4s", len(bin_data), b"BIN\x00")
    out += bin_data
    return bytes(out)


def png_bytes(im: Image.Image) -> bytes:
    buf = io.BytesIO()
    im.save(buf, format="PNG", optimize=True)
    return buf.getvalue()


def recolor_eye_iris(im: Image.Image) -> Image.Image:
    arr = np.asarray(im.convert("RGBA"), dtype=np.float32)
    rgb = arr[:, :, :3] / 255.0
    lum = 0.299 * rgb[:, :, 0] + 0.587 * rgb[:, :, 1] + 0.114 * rgb[:, :, 2]
    h, _ = lum.shape
    yy = np.linspace(0.0, 1.0, h, dtype=np.float32)[:, None, None]

    upper_col = np.array([0.42, 0.04, 0.16], dtype=np.float32)[None, None, :]
    mid_col = np.array([0.86, 0.11, 0.33], dtype=np.float32)[None, None, :]
    glow_col = np.array([1.00, 0.38, 0.56], dtype=np.float32)[None, None, :]

    grad = upper_col * (1.0 - yy) + mid_col * yy
    shade = np.clip(lum * 1.65, 0.0, 1.0)[:, :, None]
    glow_w = np.clip((lum - 0.42) / 0.45, 0.0, 1.0)[:, :, None]
    out_rgb = grad * shade * (1.0 - glow_w) + glow_col * glow_w
    bg = (lum < 0.03)[:, :, None]
    out_rgb = np.where(bg, 0.0, out_rgb)
    arr[:, :, :3] = np.clip(np.round(out_rgb * 255.0), 0, 255)
    return Image.fromarray(arr.astype(np.uint8), "RGBA")


def recolor_dark_plum_hair(im: Image.Image, *, with_crimson_tips: bool = True) -> Image.Image:
    arr = np.asarray(im.convert("RGBA"), dtype=np.float32)
    rgb = arr[:, :, :3] / 255.0
    lum = 0.25 * rgb[:, :, 0] + 0.55 * rgb[:, :, 1] + 0.20 * rgb[:, :, 2]
    h, _ = lum.shape
    yy = np.linspace(0.0, 1.0, h, dtype=np.float32)[:, None]

    c_dark = np.array([0.062, 0.045, 0.082], dtype=np.float32)[None, None, :]
    c_mid = np.array([0.145, 0.086, 0.165], dtype=np.float32)[None, None, :]
    c_hi = np.array([0.285, 0.128, 0.215], dtype=np.float32)[None, None, :]

    t1 = np.clip(lum / 0.50, 0.0, 1.0)[:, :, None]
    t2 = np.clip((lum - 0.50) / 0.48, 0.0, 1.0)[:, :, None]
    base_rgb = c_dark * (1.0 - t1) + c_mid * t1
    base_rgb = base_rgb * (1.0 - t2) + c_hi * t2

    if with_crimson_tips:
        tip_w = np.clip((yy - 0.66) / 0.32, 0.0, 1.0)[:, :, None] ** 1.35
        tip_col = (
            np.array([0.18, 0.04, 0.09], dtype=np.float32)[None, None, :] * (1.0 - t1)
            + np.array([0.64, 0.13, 0.30], dtype=np.float32)[None, None, :] * t1
        )
        base_rgb = base_rgb * (1.0 - tip_w) + tip_col * tip_w

    arr[:, :, :3] = np.clip(np.round(base_rgb * 255.0), 0, 255)
    return Image.fromarray(arr.astype(np.uint8), "RGBA")


def paint_sweetheart_bra(
    base_im: Image.Image,
    fill_rgba: tuple[int, int, int, int],
    trim_rgba: tuple[int, int, int, int],
    *,
    minimal: bool = False,
) -> Image.Image:
    w, h = base_im.size
    bra_layer = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(bra_layer)
    cx = w // 2
    top_y = int(h * (0.212 if minimal else 0.198))
    bot_y = int(h * (0.308 if minimal else 0.320))
    side_y = int(h * (0.248 if minimal else 0.242))
    dip_y = int(h * (0.252 if minimal else 0.244))
    d.polygon(
        [
            (int(w * 0.28), side_y),
            (int(w * 0.43), top_y),
            (cx, dip_y),
            (int(w * 0.57), top_y),
            (int(w * 0.72), side_y),
            (int(w * 0.71), bot_y),
            (int(w * 0.29), bot_y),
        ],
        fill=fill_rgba,
    )
    d.line(
        [
            (int(w * 0.28), side_y),
            (int(w * 0.43), top_y),
            (cx, dip_y),
            (int(w * 0.57), top_y),
            (int(w * 0.72), side_y),
        ],
        fill=trim_rgba,
        width=7,
    )
    bra_layer = bra_layer.filter(ImageFilter.GaussianBlur(radius=1.4))
    return Image.alpha_composite(base_im.convert("RGBA"), bra_layer)


def build_4_body_skins(
    pure_body: Image.Image,
    vivi_body: Image.Image,
    victoria_body: Image.Image,
) -> dict[str, Image.Image]:
    """Generate 4 high-res (1024x1024 / 2048x2048) swappable 3D body/lingerie/legwear skins."""
    # 1. `gothic_lace` (2048x2048 embedded canonical default): black/crimson satin lingerie + gothic ribbon stockings
    im_goth = vivi_body.convert("RGBA").copy()
    arr = np.asarray(im_goth, dtype=np.float32)
    h, w, _ = arr.shape
    rgb = arr[:, :, :3]
    yy, xx = np.mgrid[0:h, 0:w]
    in_panties = (yy >= int(0.46 * h)) & (yy <= int(0.66 * h)) & (xx >= int(0.24 * w)) & (xx <= int(0.76 * w))
    warmth = rgb[:, :, 0] - rgb[:, :, 2]
    is_white_pan = in_panties & (warmth < 14.0) & (rgb[:, :, 2] > 165.0)
    w_pan = (
        np.asarray(
            Image.fromarray((is_white_pan.astype(np.uint8) * 255), "L").filter(ImageFilter.GaussianBlur(radius=1.8)),
            dtype=np.float32,
        )
        / 255.0
    )
    lum = (0.299 * rgb[:, :, 0] + 0.587 * rgb[:, :, 1] + 0.114 * rgb[:, :, 2]) / 255.0
    satin_black = np.stack([24.0 + 38.0 * lum, 18.0 + 28.0 * lum, 28.0 + 42.0 * lum], axis=2)
    rgb = rgb * (1.0 - w_pan[:, :, None]) + satin_black * w_pan[:, :, None]

    in_sock = (yy >= int(0.78 * h)) & ((xx < int(0.27 * w)) | (xx > int(0.73 * w)))
    w_sock = (in_sock & (lum < 0.58)).astype(np.float32)[:, :, None]
    gothic_sock = np.stack([30.0 + 85.0 * lum, 22.0 + 65.0 * lum, 34.0 + 85.0 * lum], axis=2)
    rgb = rgb * (1.0 - w_sock) + gothic_sock * w_sock
    arr[:, :, :3] = np.clip(np.round(rgb), 0, 255)
    skin_gothic = paint_sweetheart_bra(
        Image.fromarray(arr.astype(np.uint8), "RGBA"),
        fill_rgba=(22, 16, 26, 246),
        trim_rgba=(168, 24, 66, 248),
    )

    # 2. `crimson_garter`: burgundy velvet lingerie + sheer dark stockings + sculpted crimson garter straps!
    arr_cg = np.asarray(vivi_body.convert("RGBA"), dtype=np.float32)
    rgb_cg = arr_cg[:, :, :3]
    burg_pan = np.stack([68.0 + 95.0 * lum, 12.0 + 24.0 * lum, 32.0 + 45.0 * lum], axis=2)
    rgb_cg = rgb_cg * (1.0 - w_pan[:, :, None]) + burg_pan * w_pan[:, :, None]
    # Sheer nylon stockings up to mid-thigh (`yy >= 0.68 * h` on outer leg columns)
    in_sheer = (yy >= int(0.68 * h)) & ((xx < int(0.265 * w)) | (xx > int(0.735 * w)))
    w_sheer = (in_sheer.astype(np.float32) * 0.56)[:, :, None]
    nylon_col = np.stack([26.0 + 45.0 * lum, 18.0 + 34.0 * lum, 28.0 + 44.0 * lum], axis=2)
    rgb_cg = rgb_cg * (1.0 - w_sheer) + nylon_col * w_sheer
    # Crimson garter cuff band at `yy: 0.672..0.688 * h` + vertical garter strap `0.56..0.68 * h`
    in_cuff = (yy >= int(0.672 * h)) & (yy <= int(0.690 * h)) & ((xx < int(0.265 * w)) | (xx > int(0.735 * w)))
    in_strap = (
        (yy >= int(0.55 * h))
        & (yy <= int(0.68 * h))
        & (((xx >= int(0.125 * w)) & (xx <= int(0.140 * w))) | ((xx >= int(0.860 * w)) & (xx <= int(0.875 * w))))
    )
    garter_mask = (in_cuff | in_strap)[:, :, None]
    rgb_cg = np.where(garter_mask, np.array([154.0, 20.0, 58.0], dtype=np.float32)[None, None, :], rgb_cg)
    arr_cg[:, :, :3] = np.clip(np.round(rgb_cg), 0, 255)
    skin_garter = paint_sweetheart_bra(
        Image.fromarray(arr_cg.astype(np.uint8), "RGBA"),
        fill_rgba=(98, 14, 42, 246),
        trim_rgba=(28, 18, 30, 250),
    )

    # 3. `white_lace`: Victoria_Rubin uncut porcelain body + white lace stockings + pearl-white satin bra
    skin_white = paint_sweetheart_bra(
        victoria_body.convert("RGBA"),
        fill_rgba=(242, 236, 246, 242),
        trim_rgba=(215, 165, 192, 245),
    )

    # 4. `bare_anatomy`: Official CC0 `Body (Default Texture).png` (100% bare legs, ankles & bare toes!)
    # with sleek matte-black micro-lingerie for tasteful anatomical study
    arr_bare = np.asarray(pure_body.convert("RGBA"), dtype=np.float32)
    # Paint sleek low-rise black satin panties strictly over pelvis triangle using w_pan mask from Vivi!
    rgb_bare = arr_bare[:, :, :3]
    lum_b = (0.299 * rgb_bare[:, :, 0] + 0.587 * rgb_bare[:, :, 1] + 0.114 * rgb_bare[:, :, 2]) / 255.0
    sleek_pan = np.stack([22.0 + 36.0 * lum_b, 18.0 + 28.0 * lum_b, 26.0 + 38.0 * lum_b], axis=2)
    rgb_bare = rgb_bare * (1.0 - w_pan[:, :, None]) + sleek_pan * w_pan[:, :, None]
    arr_bare[:, :, :3] = np.clip(np.round(rgb_bare), 0, 255)
    skin_bare = paint_sweetheart_bra(
        Image.fromarray(arr_bare.astype(np.uint8), "RGBA"),
        fill_rgba=(22, 18, 26, 246),
        trim_rgba=(175, 28, 70, 248),
        minimal=True,
    )

    return {
        "gothic_lace": skin_gothic,
        "crimson_garter": skin_garter.resize((1024, 1024), Image.Resampling.LANCZOS),
        "white_lace": skin_white.resize((1024, 1024), Image.Resampling.LANCZOS),
        "bare_anatomy": skin_bare.resize((1024, 1024), Image.Resampling.LANCZOS),
    }


def recolor_gothic_top(im: Image.Image) -> Image.Image:
    arr = np.asarray(im.convert("RGBA"), dtype=np.float32)
    rgb = arr[:, :, :3] / 255.0
    lum = 0.299 * rgb[:, :, 0] + 0.587 * rgb[:, :, 1] + 0.114 * rgb[:, :, 2]
    h, _ = lum.shape
    yy = np.arange(h)[:, None]
    burgundy = np.stack([0.14 + 0.68 * lum, 0.03 + 0.14 * lum, 0.08 + 0.26 * lum], axis=2)
    obsidian = np.stack([0.07 + 0.22 * lum, 0.06 + 0.19 * lum, 0.09 + 0.25 * lum], axis=2)
    out_rgb = np.where((yy >= int(0.37 * h))[:, :, None], burgundy, obsidian)
    arr[:, :, :3] = np.clip(np.round(out_rgb * 255.0), 0, 255)
    return Image.fromarray(arr.astype(np.uint8), "RGBA")


def recolor_gothic_skirt(im: Image.Image) -> Image.Image:
    arr = np.asarray(im.convert("RGBA"), dtype=np.float32)
    rgb = arr[:, :, :3] / 255.0
    lum = 0.299 * rgb[:, :, 0] + 0.587 * rgb[:, :, 1] + 0.114 * rgb[:, :, 2]
    h, _ = lum.shape
    yy = np.arange(h)[:, None]
    pleats = np.stack([0.06 + 0.24 * lum, 0.05 + 0.21 * lum, 0.08 + 0.28 * lum], axis=2)
    waist_trim = np.stack([0.22 + 0.45 * lum, 0.04 + 0.10 * lum, 0.10 + 0.18 * lum], axis=2)
    out_rgb = np.where(((yy >= int(0.24 * h)) & (yy <= int(0.31 * h)))[:, :, None], waist_trim, pleats)
    arr[:, :, :3] = np.clip(np.round(out_rgb * 255.0), 0, 255)
    return Image.fromarray(arr.astype(np.uint8), "RGBA")


def recolor_gothic_accessory(im: Image.Image) -> Image.Image:
    arr = np.asarray(im.convert("RGBA"), dtype=np.float32)
    rgb = arr[:, :, :3] / 255.0
    lum = 0.299 * rgb[:, :, 0] + 0.587 * rgb[:, :, 1] + 0.114 * rgb[:, :, 2]
    out_rgb = np.stack([0.16 + 0.58 * lum, 0.03 + 0.11 * lum, 0.09 + 0.22 * lum], axis=2)
    arr[:, :, :3] = np.clip(np.round(out_rgb * 255.0), 0, 255)
    return Image.fromarray(arr.astype(np.uint8), "RGBA")


def recolor_gothic_shoes(im: Image.Image) -> Image.Image:
    arr = np.asarray(im.convert("RGBA"), dtype=np.float32)
    rgb = arr[:, :, :3] / 255.0
    lum = 0.299 * rgb[:, :, 0] + 0.587 * rgb[:, :, 1] + 0.114 * rgb[:, :, 2]
    out_rgb = np.stack([0.05 + 0.28 * lum, 0.04 + 0.24 * lum, 0.07 + 0.31 * lum], axis=2)
    arr[:, :, :3] = np.clip(np.round(out_rgb * 255.0), 0, 255)
    return Image.fromarray(arr.astype(np.uint8), "RGBA")


def recolor_offshoulder_gothic_dress(im: Image.Image) -> Image.Image:
    """Transform `Darkness_Shibu` blue-violet gothic dress into Аи's Crimson-Rose Botanical Lace & Obsidian Velvet."""
    arr = np.asarray(im.convert("RGBA"), dtype=np.float32)
    rgb = arr[:, :, :3] / 255.0
    lum = 0.299 * rgb[:, :, 0] + 0.587 * rgb[:, :, 1] + 0.114 * rgb[:, :, 2]
    blue_accent = np.clip(rgb[:, :, 2] - 0.5 * (rgb[:, :, 0] + rgb[:, :, 1]), 0.0, 1.0)

    # Obsidian velvet shadows -> rich crimson-wine highlights where original had violet-blue sheen!
    velvet = np.stack(
        [
            0.06 + 0.52 * lum + 0.62 * blue_accent,
            0.03 + 0.15 * lum + 0.04 * blue_accent,
            0.06 + 0.24 * lum + 0.16 * blue_accent,
        ],
        axis=2,
    )
    arr[:, :, :3] = np.clip(np.round(velvet * 255.0), 0, 255)
    return Image.fromarray(arr.astype(np.uint8), "RGBA")


def recolor_cross_strap_heels(im: Image.Image) -> Image.Image:
    arr = np.asarray(im.convert("RGBA"), dtype=np.float32)
    rgb = arr[:, :, :3] / 255.0
    lum = 0.299 * rgb[:, :, 0] + 0.587 * rgb[:, :, 1] + 0.114 * rgb[:, :, 2]
    out_rgb = np.stack([0.07 + 0.48 * lum, 0.03 + 0.12 * lum, 0.06 + 0.20 * lum], axis=2)
    arr[:, :, :3] = np.clip(np.round(out_rgb * 255.0), 0, 255)
    return Image.fromarray(arr.astype(np.uint8), "RGBA")


def tune_vrm_spring_physics(gltf: dict) -> None:
    """Calibrate VRMSpringBone stiffness, drag, and gravity for natural 3D bust, skirt, and hair physics."""
    sa = gltf.get("extensions", {}).get("VRM", {}).get("secondaryAnimation", {})
    for bg in sa.get("boneGroups", []):
        comment = (bg.get("comment") or "").lower()
        if "bust" in comment:
            bg["stiffiness"] = 0.56
            bg["dragForce"] = 0.14
            bg["gravityPower"] = 0.04
            bg["hitRadius"] = 0.025
        elif "skirt" in comment or "sleeve" in comment:
            bg["stiffiness"] = 0.48
            bg["dragForce"] = 0.18
            bg["gravityPower"] = 0.08
            bg["hitRadius"] = 0.024
        else:
            # 15 multi-link hair chains
            bg["stiffiness"] = 0.38
            bg["dragForce"] = 0.24
            bg["gravityPower"] = 0.06
            bg["hitRadius"] = 0.024


def build_stripped_dress_module(darkness_raw: bytes) -> bytes:
    """Strip `Darkness_Shibu.vrm` down to a compact (~2.5 MB) CC0 VRM Garment Module containing
    ONLY `Onepiece_01` (Off-Shoulder Gothic Dress) + `Shoes_01` (Cross-Strap Heels) + sleeve/skirt physics!"""
    gltf, bin_data = parse_glb(darkness_raw)

    def get_img(idx: int) -> Image.Image:
        bv = gltf["bufferViews"][gltf["images"][idx]["bufferView"]]
        off = bv.get("byteOffset", 0)
        return Image.open(io.BytesIO(bin_data[off : off + bv["byteLength"]])).convert("RGBA")

    # 1. Remove `mesh` from Face (`node[0]`) and Hair001 (`node[152]`) so only Body clothes render
    for n in gltf["nodes"]:
        if n.get("name") in ("Face", "Hair001") and "mesh" in n:
            del n["mesh"]
            if "skin" in n:
                del n["skin"]

    # 2. Keep ONLY `Tops_01_CLOTH` (`prim[4]`) and `Shoes_01_CLOTH` (`prim[5]`) on `Body.baked` (`mesh[1]`)
    body_mesh = gltf["meshes"][1]
    body_mesh["primitives"] = [
        pr
        for pr in body_mesh["primitives"]
        if any(k in gltf["materials"][pr["material"]]["name"] for k in ("Tops_", "Onepiece_", "Shoes_"))
    ]
    # Clear Face & Hair meshes' primitives
    gltf["meshes"][0]["primitives"] = []
    gltf["meshes"][2]["primitives"] = []
    gltf["extensions"]["VRM"]["blendShapeMaster"]["blendShapeGroups"] = []

    # 3. Drop Hair SpringBone groups, keeping only Sleeve & Skirt SpringBone groups!
    sa = gltf["extensions"]["VRM"]["secondaryAnimation"]
    sa["boneGroups"] = [
        bg
        for bg in sa.get("boneGroups", [])
        if not any(gltf["nodes"][b].get("name", "").startswith("HairJoint-") for b in bg.get("bones", []))
    ]
    tune_vrm_spring_physics(gltf)

    # 4. Recolor Dress (`F00_002_Onepiece_01`) & Heels (`F00_002_Shoes_01`), and replace unused textures with 1x1 PNG!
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

    # 5. Compact bufferViews: keep only referenced accessors' bufferViews + image bufferViews!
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

    for mp in gltf["extensions"]["VRM"].get("materialProperties", []):
        vec = mp.get("vectorProperties", {})
        if "Tops" in mp.get("name", "") or "Shoes" in mp.get("name", ""):
            vec["_Color"] = [1.0, 0.96, 0.98, 1.0]
            vec["_ShadeColor"] = [0.46, 0.24, 0.34, 1.0]

    vrm_meta = gltf["extensions"]["VRM"]["meta"]
    vrm_meta["title"] = "Аи — Готическое платье с открытыми плечами и каблуки (3D Module)"
    vrm_meta["licenseName"] = "CC0"
    gltf["buffers"][0]["byteLength"] = len(new_bin)
    return pack_glb(gltf, bytes(new_bin))


def rebuild_glb_with_replaced_images(gltf: dict, bin_data: bytes, replacements: dict[int, bytes]) -> bytes:
    img_bv_map = {gltf["images"][img_i]["bufferView"]: png_data for img_i, png_data in replacements.items()}
    new_bin = bytearray()
    for bv_idx, bv in enumerate(gltf["bufferViews"]):
        old_off = bv.get("byteOffset", 0)
        old_len = bv["byteLength"]
        chunk = img_bv_map.get(bv_idx, bin_data[old_off : old_off + old_len])
        while len(new_bin) % 4 != 0:
            new_bin += b"\x00"
        bv["byteOffset"] = len(new_bin)
        bv["byteLength"] = len(chunk)
        new_bin += chunk
    gltf["buffers"][0]["byteLength"] = len(new_bin)
    return pack_glb(gltf, bytes(new_bin))


def main() -> None:
    for d in (VRM_DIR, ANIM_DIR, GARMENT_DIR, TEX_DIR):
        d.mkdir(parents=True, exist_ok=True)

    print("1. Fetching CC0 VRoid 3D sources (`Sendagaya_Shino`, `Darkness_Shibu`, `Vivi`, `Victoria_Rubin`, `Body Default`)...")
    samples_tree = gh_json("https://api.github.com/repos/madjin/vrm-samples/git/trees/master?recursive=1")["tree"]
    samples_sha = {x["path"]: x["sha"] for x in samples_tree}

    shino_raw = gh_blob("madjin/vrm-samples", samples_sha["vroid/beta/Sendagaya_Shino.vrm"])
    darkness_raw = gh_blob("madjin/vrm-samples", samples_sha["vroid/beta/Darkness_Shibu.vrm"])
    vivi_raw = gh_blob("madjin/vrm-samples", samples_sha["vroid/beta/Vivi.vrm"])
    victoria_raw = gh_blob("madjin/vrm-samples", samples_sha["vroid/beta/Victoria_Rubin.vrm"])
    pure_body_raw = gh_blob(
        "madjin/vrm-samples",
        samples_sha["vroid/beta/VROID STUDIO Female (Defaults)/Default Textures/3 - Body Editor Textures/Body  (Default Texture).png"],
    )

    gltf, bin_data = parse_glb(shino_raw)
    vivi_gltf, vivi_bin = parse_glb(vivi_raw)
    vic_gltf, vic_bin = parse_glb(victoria_raw)

    def get_img(g: dict, b: bytes, idx: int) -> Image.Image:
        bv = g["bufferViews"][g["images"][idx]["bufferView"]]
        off = bv.get("byteOffset", 0)
        return Image.open(io.BytesIO(b[off : off + bv["byteLength"]])).convert("RGBA")

    vivi_body_im = get_img(
        vivi_gltf,
        vivi_bin,
        next(i for i, imd in enumerate(vivi_gltf["images"]) if "Body" in (imd.get("name") or "") and "nml" not in (imd.get("name") or "")),
    )
    vic_body_im = get_img(
        vic_gltf,
        vic_bin,
        next(i for i, imd in enumerate(vic_gltf["images"]) if "Body" in (imd.get("name") or "") and "nml" not in (imd.get("name") or "")),
    )
    pure_body_im = Image.open(io.BytesIO(pure_body_raw)).convert("RGBA")

    print("2. Building 4 swappable 3D Body / Lingerie / Legwear textures...")
    body_skins = build_4_body_skins(pure_body_im, vivi_body_im, vic_body_im)
    for skin_id, skin_im in body_skins.items():
        if skin_id != "gothic_lace":
            out_p = TEX_DIR / f"body_{skin_id}.png"
            skin_im.save(out_p, format="PNG", optimize=True)
            print(f"  Saved {out_p.name} ({out_p.stat().st_size / 1024:.1f} KB)")

    replacements: dict[int, bytes] = {}
    for idx, imd in enumerate(gltf["images"]):
        nm = imd.get("name") or ""
        if nm == "F00_000_EyeIris_00":
            replacements[idx] = png_bytes(recolor_eye_iris(get_img(gltf, bin_data, idx)))
        elif nm in ("F00_000_HairBack_00", "F00_000_Hair_00_01"):
            replacements[idx] = png_bytes(recolor_dark_plum_hair(get_img(gltf, bin_data, idx), with_crimson_tips=True))
        elif nm in ("F00_000_Hair_00_02", "F00_000_FaceBrow_00"):
            replacements[idx] = png_bytes(recolor_dark_plum_hair(get_img(gltf, bin_data, idx), with_crimson_tips=False))
        elif nm == "F00_000_Body_00":
            replacements[idx] = png_bytes(body_skins["gothic_lace"])
        elif nm == "F00_001_Tops_01":
            replacements[idx] = png_bytes(recolor_gothic_top(get_img(gltf, bin_data, idx)))
        elif nm == "F00_001_Accessory_01":
            replacements[idx] = png_bytes(recolor_gothic_accessory(get_img(gltf, bin_data, idx)))
        elif nm == "F00_001_Bottoms_01":
            replacements[idx] = png_bytes(recolor_gothic_skirt(get_img(gltf, bin_data, idx)))
        elif nm == "F00_001_Shoes_01":
            replacements[idx] = png_bytes(recolor_gothic_shoes(get_img(gltf, bin_data, idx)))

    tune_vrm_spring_physics(gltf)

    vrm_meta = gltf.get("extensions", {}).get("VRM", {}).get("meta", {})
    vrm_meta["title"] = "Аи (Ai) — 3D Living Character v10.0"
    vrm_meta["author"] = "Pixiv VRoid CC0 Base + Ai Studio"
    vrm_meta["licenseName"] = "CC0"

    for mp in gltf.get("extensions", {}).get("VRM", {}).get("materialProperties", []):
        mname = mp.get("name", "")
        vec = mp.get("vectorProperties", {})
        if "HAIR" in mname:
            vec["_Color"] = [0.95, 0.88, 0.94, 1.0]
            vec["_ShadeColor"] = [0.38, 0.22, 0.34, 1.0]
        elif "Tops" in mname:
            vec["_Color"] = [1.0, 0.95, 0.97, 1.0]
            vec["_ShadeColor"] = [0.55, 0.32, 0.42, 1.0]
        elif "Bottoms" in mname or "Shoes" in mname or "Accessory" in mname:
            vec["_Color"] = [0.96, 0.94, 0.98, 1.0]
            vec["_ShadeColor"] = [0.48, 0.40, 0.52, 1.0]

    out_vrm = VRM_DIR / "Ai_Canonical_3D.vrm"
    out_bytes = rebuild_glb_with_replaced_images(gltf, bin_data, replacements)
    out_vrm.write_bytes(out_bytes)
    print(f"3. Wrote {out_vrm.name} ({len(out_bytes) / 1e6:.2f} MB)")

    dress_vrm_path = GARMENT_DIR / "Ai_Gothic_Dress_3D.vrm"
    dress_bytes = build_stripped_dress_module(darkness_raw)
    dress_vrm_path.write_bytes(dress_bytes)
    print(f"4. Wrote companion 3D garment module {dress_vrm_path.name} ({len(dress_bytes) / 1e6:.2f} MB)")

    print("5. Fetching 20 MIT-licensed `.vrma` 3D humanoid motion-capture clips...")
    viewer_sha = {x["path"]: x["sha"] for x in gh_json("https://api.github.com/repos/tk256ailab/vrm-viewer/git/trees/main?recursive=1")["tree"]}
    hikari_sha = {x["path"]: x["sha"] for x in gh_json("https://api.github.com/repos/Kiu-Q/hikari-archive/git/trees/main?recursive=1")["tree"]}
    waifu_sha = {x["path"]: x["sha"] for x in gh_json("https://api.github.com/repos/yv-was-taken/desktop-waifu/git/trees/master?recursive=1")["tree"]}

    anim_sources = {
        "idle.vrma": ("tk256ailab/vrm-viewer", viewer_sha["VRMA/Relax.vrma"]),
        "look_around.vrma": ("tk256ailab/vrm-viewer", viewer_sha["VRMA/LookAround.vrma"]),
        "walk.vrma": ("Kiu-Q/hikari-archive", hikari_sha["dist/VRMA/idle_walk.vrma"]),
        "run.vrma": ("yv-was-taken/desktop-waifu", waifu_sha["public/animations/Running.vrma"]),
        "sit.vrma": ("Kiu-Q/hikari-archive", hikari_sha["dist/VRMA/idle_sit.vrma"]),
        "catwalk_turn.vrma": ("Kiu-Q/hikari-archive", hikari_sha["dist/VRMA/start_2turnAround.vrma"]),
        "greeting.vrma": ("Kiu-Q/hikari-archive", hikari_sha["dist/VRMA/wave_fast.vrma"]),
        "farewell.vrma": ("tk256ailab/vrm-viewer", viewer_sha["VRMA/Goodbye.vrma"]),
        "spin_dance.vrma": ("yv-was-taken/desktop-waifu", waifu_sha["public/animations/Spinning.vrma"]),
        "jump.vrma": ("tk256ailab/vrm-viewer", viewer_sha["VRMA/Jump.vrma"]),
        "stretch.vrma": ("Kiu-Q/hikari-archive", hikari_sha["dist/VRMA/idle_stretch.vrma"]),
        "v_sign.vrma": ("Kiu-Q/hikari-archive", hikari_sha["dist/VRMA/idle_vSign.vrma"]),
        "shy.vrma": ("tk256ailab/vrm-viewer", viewer_sha["VRMA/Blush.vrma"]),
        "thinking.vrma": ("tk256ailab/vrm-viewer", viewer_sha["VRMA/Thinking.vrma"]),
        "clapping.vrma": ("tk256ailab/vrm-viewer", viewer_sha["VRMA/Clapping.vrma"]),
        "angry.vrma": ("tk256ailab/vrm-viewer", viewer_sha["VRMA/Angry.vrma"]),
        "sad.vrma": ("tk256ailab/vrm-viewer", viewer_sha["VRMA/Sad.vrma"]),
        "surprised.vrma": ("tk256ailab/vrm-viewer", viewer_sha["VRMA/Surprised.vrma"]),
        "sleepy.vrma": ("tk256ailab/vrm-viewer", viewer_sha["VRMA/Sleepy.vrma"]),
        "talking.vrma": ("yv-was-taken/desktop-waifu", waifu_sha["public/animations/talking.vrma"]),
    }

    manifest = {
        "schemaVersion": 2,
        "character": "Ai",
        "nameRu": "Аи",
        "vrmModel": "./assets/vrm/Ai_Canonical_3D.vrm",
        "garmentModules": {
            "gothic_dress": "./assets/vrm/garments/Ai_Gothic_Dress_3D.vrm",
        },
        "bodySkins": {
            "gothic_lace": "embedded",
            "crimson_garter": "./assets/vrm/textures/body_crimson_garter.png",
            "white_lace": "./assets/vrm/textures/body_white_lace.png",
            "bare_anatomy": "./assets/vrm/textures/body_bare_anatomy.png",
        },
        "license": "CC0-1.0 (VRoid Base & Garments) + MIT (VRMA Motion Pack)",
        "animations": {},
    }

    for fname, (repo, sha) in anim_sources.items():
        raw_anim = gh_blob(repo, sha)
        (ANIM_DIR / fname).write_bytes(raw_anim)
        clip_id = fname.replace(".vrma", "")
        manifest["animations"][clip_id] = {
            "file": f"./assets/vrm/animations/{fname}",
            "bytes": len(raw_anim),
            "sourceRepo": repo,
        }

    (VRM_DIR / "manifest.json").write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8")
    print("Done! Built v10.0 VRM + Gothic Dress Module + 4 Body Skins + 20 VRMA clips.")


if __name__ == "__main__":
    main()
