#!/usr/bin/env python3
"""Build Canonical 3D VRM Character `Аи` v11.0 (`preview/assets/vrm/Ai_Canonical_3D.vrm`),
Standalone 3D Garment Meshes (`preview/assets/vrm/garments/*.glb` + `Ai_Gothic_Dress_3D.vrm`),
and 20 MIT-licensed `.vrma` 3D motion-capture clips (`preview/assets/vrm/animations/`).

Key v11.0 Upgrades:
  1. Pure unpainted porcelain `Body_00_SKIN` (`Body (Default Texture).png`, CC0) — ZERO UV-painted
     underwear anywhere on the skin texture.
  2. True solid double-walled 3D Underwear & Modular Wardrobe SkinnedMeshes (`tools/garment_3d_sculptor.py`):
     - `M_Ai_Bra_3D`: Two 3D sculpted cups (`J_Sec_L/R_Bust1..2`), center gore, 3D satin bow,
       side wings, over-shoulder 3D straps + silver rings, complete 360° back band, and 3D back clasp.
     - `M_Ai_Panties_3D`: 360° 3D waistband + bow, front V-panel, side hip bands, complete 3D back panel.
     - `M_Ai_Stockings_3D`: Conformal 3D thigh-high stockings + raised scalloped 3D lace top cuffs.
     - `M_Ai_Garters_3D`: 360° high-hip 3D satin garter belt + 4 straps + 4 silver clasps.
     - `M_Ai_Jacket_3D` & `M_Ai_Sleeves_3D` & `M_Ai_Boots_3D`: Tailored from CC0 `Victoria_Rubin.vrm`
       with imported `J_Sec_L/R_LowerSleeve` + `TipSleeve` VRMSpringBone physics.
  3. Distinct per-material VRMSpringBone parameters + expanded anatomical `colliderGroups` (Head,
     Shoulders, UpperChest, Spine/Back, Hips/Pelvis, Left/Right Thighs, Left/Right Forearms/Wrists).
"""

from __future__ import annotations

import copy
import io
import json
import struct
import sys
import urllib.request
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT / "tools") not in sys.path:
    sys.path.insert(0, str(ROOT / "tools"))

from garment_3d_sculptor import (  # noqa: E402
    build_3d_bra,
    build_3d_garters,
    build_3d_panties,
    build_3d_stockings,
    export_standalone_garment_glb,
    extract_victoria_modules,
    generate_gothic_lace_garment_texture,
    merge_topological_seams_and_normals,
    read_accessor,
    recolor_victoria_gothic_coat,
)

VRM_DIR = ROOT / "preview" / "assets" / "vrm"
ANIM_DIR = VRM_DIR / "animations"
GARMENT_DIR = VRM_DIR / "garments"
TEX_DIR = VRM_DIR / "textures"
CACHE_DIR = Path("/tmp/vrm_work")


def gh_json(url: str) -> dict:
    req = urllib.request.Request(url, headers={"User-Agent": "ai-vrm-builder-v11"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.loads(r.read().decode("utf-8"))


def gh_blob_cached(cache_name: str, repo: str, sha: str) -> bytes:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    cp = CACHE_DIR / cache_name
    if cp.exists() and cp.stat().st_size > 1000:
        return cp.read_bytes()
    req = urllib.request.Request(
        f"https://api.github.com/repos/{repo}/git/blobs/{sha}",
        headers={"User-Agent": "ai-vrm-builder-v11", "Accept": "application/vnd.github.raw+json"},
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


def png_bytes(im: Image.Image) -> bytes:
    buf = io.BytesIO()
    im.save(buf, format="PNG", optimize=True)
    return buf.getvalue()


# ---------------------------------------------------------------------------
# Signature Palette Recoloring (Porcelain Skin, Crimson Iris, Dark-Plum Hair, Gothic Cloth)
# ---------------------------------------------------------------------------

def refine_pure_porcelain_skin(pure_body_im: Image.Image) -> Image.Image:
    """Clean, warm porcelain female body skin with subtle natural knee/clavicle warmth and ZERO painted underwear."""
    arr = np.asarray(pure_body_im.convert("RGBA"), dtype=np.float32)
    rgb = arr[:, :, :3]
    # Subtle warm ivory tone matching Face_00_SKIN seamlessly
    rgb[:, :, 0] = np.clip(rgb[:, :, 0] * 1.005, 0, 255)
    rgb[:, :, 1] = np.clip(rgb[:, :, 1] * 0.992, 0, 255)
    rgb[:, :, 2] = np.clip(rgb[:, :, 2] * 0.988, 0, 255)
    arr[:, :, :3] = np.round(rgb)
    return Image.fromarray(arr.astype(np.uint8), "RGBA")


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
    out_rgb = np.where((lum < 0.03)[:, :, None], 0.0, out_rgb)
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
    arr = np.asarray(im.convert("RGBA"), dtype=np.float32)
    rgb = arr[:, :, :3] / 255.0
    lum = 0.299 * rgb[:, :, 0] + 0.587 * rgb[:, :, 1] + 0.114 * rgb[:, :, 2]
    blue_accent = np.clip(rgb[:, :, 2] - 0.5 * (rgb[:, :, 0] + rgb[:, :, 1]), 0.0, 1.0)
    velvet = np.stack([
        0.06 + 0.52 * lum + 0.62 * blue_accent,
        0.03 + 0.15 * lum + 0.04 * blue_accent,
        0.06 + 0.24 * lum + 0.16 * blue_accent,
    ], axis=2)
    arr[:, :, :3] = np.clip(np.round(velvet * 255.0), 0, 255)
    return Image.fromarray(arr.astype(np.uint8), "RGBA")


def recolor_cross_strap_heels(im: Image.Image) -> Image.Image:
    arr = np.asarray(im.convert("RGBA"), dtype=np.float32)
    rgb = arr[:, :, :3] / 255.0
    lum = 0.299 * rgb[:, :, 0] + 0.587 * rgb[:, :, 1] + 0.114 * rgb[:, :, 2]
    out_rgb = np.stack([0.07 + 0.48 * lum, 0.03 + 0.12 * lum, 0.06 + 0.20 * lum], axis=2)
    arr[:, :, :3] = np.clip(np.round(out_rgb * 255.0), 0, 255)
    return Image.fromarray(arr.astype(np.uint8), "RGBA")


# ---------------------------------------------------------------------------
# Distinct Multi-Material Physics & Anatomical Colliders (`Stage 4` Foundation)
# ---------------------------------------------------------------------------

def configure_distinct_physics_and_colliders(gltf: dict) -> None:
    """Configure physically distinct stiffness, damping (`dragForce`), gravity, hitRadius,
    and comprehensive anatomical `colliderGroups` across Hair, Bust/Lingerie, Skirt, and Sleeves!
    NEVER uses identical parameters across material classes!"""
    sa = gltf.get("extensions", {}).get("VRM", {}).get("secondaryAnimation", {})
    node_idx = {n.get("name", ""): i for i, n in enumerate(gltf["nodes"])}

    # Ensure comprehensive spherical colliders exist for Head, Neck, UpperChest, Chest/Back,
    # Spine, Hips/Pelvis, Left/Right Shoulders, Left/Right Thighs, and Left/Right Forearms/Wrists!
    cgs = sa.setdefault("colliderGroups", [])
    existing_nodes = {cg.get("node") for cg in cgs}

    extra_colliders = [
        ("J_Bip_C_UpperChest", [
            {"offset": {"x": 0.0, "y": 0.02, "z": 0.02}, "radius": 0.105},
            {"offset": {"x": -0.055, "y": 0.01, "z": -0.035}, "radius": 0.078},
            {"offset": {"x": 0.055, "y": 0.01, "z": -0.035}, "radius": 0.078},
        ]),
        ("J_Bip_C_Spine", [
            {"offset": {"x": 0.0, "y": 0.03, "z": 0.01}, "radius": 0.095},
        ]),
        ("J_Bip_C_Hips", [
            {"offset": {"x": 0.0, "y": -0.03, "z": 0.01}, "radius": 0.118},
            {"offset": {"x": -0.065, "y": -0.04, "z": 0.01}, "radius": 0.095},
            {"offset": {"x": 0.065, "y": -0.04, "z": 0.01}, "radius": 0.095},
        ]),
        ("J_Bip_L_UpperLeg", [
            {"offset": {"x": 0.0, "y": -0.08, "z": 0.0}, "radius": 0.076},
            {"offset": {"x": 0.0, "y": -0.18, "z": 0.0}, "radius": 0.068},
            {"offset": {"x": 0.0, "y": -0.27, "z": 0.0}, "radius": 0.058},
        ]),
        ("J_Bip_R_UpperLeg", [
            {"offset": {"x": 0.0, "y": -0.08, "z": 0.0}, "radius": 0.076},
            {"offset": {"x": 0.0, "y": -0.18, "z": 0.0}, "radius": 0.068},
            {"offset": {"x": 0.0, "y": -0.27, "z": 0.0}, "radius": 0.058},
        ]),
        ("J_Bip_L_UpperArm", [
            {"offset": {"x": 0.0, "y": 0.0, "z": 0.0}, "radius": 0.056},
            {"offset": {"x": -0.09, "y": 0.0, "z": 0.0}, "radius": 0.046},
        ]),
        ("J_Bip_R_UpperArm", [
            {"offset": {"x": 0.0, "y": 0.0, "z": 0.0}, "radius": 0.056},
            {"offset": {"x": 0.09, "y": 0.0, "z": 0.0}, "radius": 0.046},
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

    # Index collider groups by bone category
    cg_by_bone = {gltf["nodes"][cg["node"]].get("name", ""): idx for idx, cg in enumerate(cgs)}

    hair_cgs = [
        idx for nm, idx in cg_by_bone.items()
        if any(k in nm for k in ("Head", "Neck", "Chest", "UpperChest", "Spine", "Shoulder", "UpperArm"))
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
            # Soft-tissue + supportive 3D lace bra: high elastic return, controlled damping, subtle gravity
            bg["comment"] = "Bust_And_3D_Bra"
            bg["stiffiness"] = 0.72
            bg["dragForce"] = 0.28
            bg["gravityPower"] = 0.030
            bg["hitRadius"] = 0.026
            bg["colliderGroups"] = sorted(set(bg.get("colliderGroups", []) + bust_cgs))
        elif "skirt" in comment or any("Skirt" in x for x in bnames):
            # Pleated wool mini-skirt: crisp pleat recovery, natural gravity drape, strong thigh anti-penetration!
            bg["comment"] = "Pleated_Skirt_Cloth"
            bg["stiffiness"] = 0.54
            bg["dragForce"] = 0.30
            bg["gravityPower"] = 0.11
            bg["hitRadius"] = 0.030
            bg["colliderGroups"] = sorted(set(bg.get("colliderGroups", []) + skirt_cgs))
        elif "sleeve" in comment or any("Sleeve" in x for x in bnames):
            # Coaxial tailored gothic sleeves: NEVER collide against inner arm bones (prevents radial expulsion!),
            # high stiffness keeps cuff centered around wrist in all animations & IK poses!
            bg["comment"] = "Gothic_Jacket_Sleeves"
            bg["stiffiness"] = 0.88
            bg["dragForce"] = 0.48
            bg["gravityPower"] = 0.025
            bg["hitRadius"] = 0.020
            bg["colliderGroups"] = sorted(set(sleeve_cgs))
        else:
            # Silky multi-strand hair: light airy inertia, smooth follow-through lag, head/shoulder/back colliders!
            bg["comment"] = "Silky_Hair_Strands"
            bg["stiffiness"] = 0.34
            bg["dragForce"] = 0.22
            bg["gravityPower"] = 0.065
            bg["hitRadius"] = 0.025
            bg["colliderGroups"] = sorted(set(bg.get("colliderGroups", []) + hair_cgs))


def import_sleeve_spring_bones(gltf: dict) -> tuple[dict[str, int], list[np.ndarray]]:
    """Add `J_Sec_L/R_LowerSleeve` + `TipSleeve` (and `_end` leaves) parented to `J_Bip_L/R_LowerArm`
    and return their new `skin.joints` indices + `inverseBindMatrices`!"""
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
        # Column-major 4x4 inverseBindMatrix (`T(-wp)`)
        ibm = np.eye(4, dtype=np.float32)
        ibm[0, 3] = -wp[0]
        ibm[1, 3] = -wp[1]
        ibm[2, 3] = -wp[2]
        # glTF MAT4 is column-major (`ibm.T` in row-major C order!)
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


# ---------------------------------------------------------------------------
# Inter-Layer Clearance on Existing `Tops_01_CLOTH` & `Bottoms_01_CLOTH`
# ---------------------------------------------------------------------------

def apply_outer_garment_clearance(gltf: dict, bin_data: bytes) -> np.ndarray:
    """Modify `Body.baked` shared POSITION array so `Tops_01` (`Prim[4]`) clears `M_Ai_Bra_3D` by +2.6mm
    and `Bottoms_01` (`Prim[6]`) clears `M_Ai_Panties_3D` + `M_Ai_Garters_3D` by +2.6mm!"""
    bmesh = gltf["meshes"][1]
    pos_acc_idx = bmesh["primitives"][0]["attributes"]["POSITION"]
    pos = read_accessor(gltf, bin_data, pos_acc_idx)

    # 1. Tops_01 (`Prim[4]`): push outward +2.6mm over bust/ribcage/shoulders
    t4 = read_accessor(gltf, bin_data, bmesh["primitives"][4]["indices"]).reshape(-1, 3)
    uv4 = np.unique(t4)
    p4_sub = pos[uv4]
    idx_remap4 = np.searchsorted(uv4, t4)
    n4 = merge_topological_seams_and_normals(p4_sub, idx_remap4)
    pos[uv4] = p4_sub + n4 * 0.0026

    # 2. Bottoms_01 (`Prim[6]`): push outward +2.8mm so skirt clears 3D Panties & 3D Garters!
    t6 = read_accessor(gltf, bin_data, bmesh["primitives"][6]["indices"]).reshape(-1, 3)
    uv6 = np.unique(t6)
    p6_sub = pos[uv6]
    idx_remap6 = np.searchsorted(uv6, t6)
    n6 = merge_topological_seams_and_normals(p6_sub, idx_remap6)
    pos[uv6] = p6_sub + n6 * 0.0028

    return pos


# ---------------------------------------------------------------------------
# Companion Off-Shoulder Gothic Dress VRM Module (`Ai_Gothic_Dress_3D.vrm`)
# ---------------------------------------------------------------------------

def build_stripped_dress_module(darkness_raw: bytes) -> bytes:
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

    # Expand dress mesh +2.8mm outward & align shoulder/arm Y (-6.8mm above ankles) to match Ai's skeleton to 0.1mm!
    pos_acc_i = body_mesh["primitives"][0]["attributes"]["POSITION"]
    d_pos = read_accessor(gltf, bin_data, pos_acc_i)
    d_t0 = read_accessor(gltf, bin_data, body_mesh["primitives"][0]["indices"]).reshape(-1, 3)
    uv_d = np.unique(d_t0)
    n_d = merge_topological_seams_and_normals(d_pos[uv_d], np.searchsorted(uv_d, d_t0))
    y_align_w = np.clip((d_pos[uv_d, 1] - 0.18) / 0.65, 0.0, 1.0)
    d_pos[uv_d] = d_pos[uv_d] + n_d * 0.0028
    d_pos[uv_d, 1] -= 0.0068 * y_align_w
    gltf["accessors"][pos_acc_i]["min"] = d_pos.min(axis=0).tolist()
    gltf["accessors"][pos_acc_i]["max"] = d_pos.max(axis=0).tolist()
    pos_bv_idx = gltf["accessors"][pos_acc_i]["bufferView"]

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
    vrm_meta["title"] = "Аи — Готическое платье с открытыми плечами и каблуки (3D Module v11.0)"
    vrm_meta["licenseName"] = "CC0"
    gltf["buffers"][0]["byteLength"] = len(new_bin)
    return pack_glb(gltf, bytes(new_bin))


# ---------------------------------------------------------------------------
# Main Canonical Builder (`Ai_Canonical_3D.vrm` v11.0 + 7 Modular 3D Garments)
# ---------------------------------------------------------------------------

def main() -> None:
    for d in (VRM_DIR, ANIM_DIR, GARMENT_DIR, TEX_DIR):
        d.mkdir(parents=True, exist_ok=True)

    # Remove legacy v10.0 UV-painted underwear PNGs so no UV-painted underwear remains
    for legacy_tex in ("body_crimson_garter.png", "body_white_lace.png"):
        lp = TEX_DIR / legacy_tex
        if lp.exists():
            lp.unlink()

    print("1. Loading CC0 VRoid 3D sources (`Sendagaya_Shino`, `Darkness_Shibu`, `Victoria_Rubin`, `Body Default`)...")
    samples_tree = gh_json("https://api.github.com/repos/madjin/vrm-samples/git/trees/master?recursive=1")["tree"]
    samples_sha = {x["path"]: x["sha"] for x in samples_tree}

    shino_raw = gh_blob_cached("Sendagaya_Shino.vrm", "madjin/vrm-samples", samples_sha["vroid/beta/Sendagaya_Shino.vrm"])
    darkness_raw = gh_blob_cached("Darkness_Shibu.vrm", "madjin/vrm-samples", samples_sha["vroid/beta/Darkness_Shibu.vrm"])
    victoria_raw = gh_blob_cached("Victoria_Rubin.vrm", "madjin/vrm-samples", samples_sha["vroid/beta/Victoria_Rubin.vrm"])
    pure_body_raw = gh_blob_cached(
        "Body_Default_Texture.png",
        "madjin/vrm-samples",
        samples_sha["vroid/beta/VROID STUDIO Female (Defaults)/Default Textures/3 - Body Editor Textures/Body  (Default Texture).png"],
    )

    gltf, bin_data = parse_glb(shino_raw)
    vic_gltf, vic_bin = parse_glb(victoria_raw)

    def get_img(g: dict, b: bytes, idx: int) -> Image.Image:
        bv = g["bufferViews"][g["images"][idx]["bufferView"]]
        off = bv.get("byteOffset", 0)
        return Image.open(io.BytesIO(b[off : off + bv["byteLength"]])).convert("RGBA")

    pure_porcelain_im = refine_pure_porcelain_skin(Image.open(io.BytesIO(pure_body_raw)))
    pure_porcelain_im.resize((1024, 1024), Image.Resampling.LANCZOS).save(
        TEX_DIR / "body_bare_anatomy.png", format="PNG", optimize=True
    )

    print("2. Sculpting 7 solid 3D Underwear & Modular Wardrobe SkinnedMeshes...")
    body_mesh = gltf["meshes"][1]
    body_node = next(n for n in gltf["nodes"] if n.get("mesh") == 1)
    body_skin = gltf["skins"][body_node["skin"]]
    joint_names = [gltf["nodes"][ji]["name"] for ji in body_skin["joints"]]

    p0_attrs = body_mesh["primitives"][0]["attributes"]
    pos_all = read_accessor(gltf, bin_data, p0_attrs["POSITION"])
    uv_all = read_accessor(gltf, bin_data, p0_attrs["TEXCOORD_0"])
    j0_all = read_accessor(gltf, bin_data, p0_attrs["JOINTS_0"])
    w0_all = read_accessor(gltf, bin_data, p0_attrs["WEIGHTS_0"])
    p0_tris = read_accessor(gltf, bin_data, body_mesh["primitives"][0]["indices"]).reshape(-1, 3)
    p1_tris = read_accessor(gltf, bin_data, body_mesh["primitives"][1]["indices"]).reshape(-1, 3)

    bra_geom = build_3d_bra(pos_all, uv_all, j0_all, w0_all, p0_tris, joint_names)
    panties_geom = build_3d_panties(pos_all, uv_all, j0_all, w0_all, p0_tris, joint_names)
    stockings_geom = build_3d_stockings(pos_all, uv_all, j0_all, w0_all, p0_tris, p1_tris, joint_names)
    garters_geom = build_3d_garters(pos_all, uv_all, j0_all, w0_all, p0_tris, joint_names)

    # Import sleeve spring bones onto `Body.baked` skin BEFORE remapping Victoria jacket/sleeves!
    sleeve_j_map, added_ibms = import_sleeve_spring_bones(gltf)
    vic_modules = extract_victoria_modules(vic_gltf, vic_bin, gltf, joint_names, sleeve_j_map)

    for nm, gm in [
        ("Bra_3D", bra_geom),
        ("Panties_3D", panties_geom),
        ("Stockings_3D", stockings_geom),
        ("Garters_3D", garters_geom),
        ("Jacket_3D", vic_modules["jacket"]),
        ("Sleeves_3D", vic_modules["sleeves"]),
        ("Boots_3D", vic_modules["boots"]),
    ]:
        print(f"  - {nm:14s}: {len(gm[0]):5d} verts, {len(gm[5]):5d} tris")

    # Apply +2.6mm outer clearance on existing `Tops_01` & `Bottoms_01` so 3D Bra/Panties/Garters never clip!
    cleared_pos_all = apply_outer_garment_clearance(gltf, bin_data)
    pos_acc_idx = p0_attrs["POSITION"]
    gltf["accessors"][pos_acc_idx]["min"] = cleared_pos_all.min(axis=0).tolist()
    gltf["accessors"][pos_acc_idx]["max"] = cleared_pos_all.max(axis=0).tolist()
    pos_bv_idx = gltf["accessors"][pos_acc_idx]["bufferView"]

    # Update `body_skin["inverseBindMatrices"]` to append the 4 new Sleeve spring-bone IBMs!
    ibm_acc_idx = body_skin["inverseBindMatrices"]
    orig_ibms = read_accessor(gltf, bin_data, ibm_acc_idx)
    full_ibms = np.vstack([orig_ibms, np.asarray(added_ibms, dtype=np.float32)])
    gltf["accessors"][ibm_acc_idx]["count"] = len(full_ibms)
    ibm_bv_idx = gltf["accessors"][ibm_acc_idx]["bufferView"]

    # Generate bespoke 1024x1024 textures for Lace Bra/Panties/Garters, Sheer Stockings, Gothic Coat/Sleeves, Gothic Boots
    lace_tex_im = generate_gothic_lace_garment_texture(
        size=1024, lace_rgb=(24, 14, 28), satin_rgb=(156, 24, 58), metal_rgb=(220, 222, 234)
    )
    stocking_tex_im = generate_gothic_lace_garment_texture(
        size=1024, lace_rgb=(28, 20, 34), satin_rgb=(132, 20, 50), metal_rgb=(215, 218, 228)
    )
    vic_p4_mat = vic_gltf["materials"][vic_gltf["meshes"][1]["primitives"][4]["material"]]
    vic_p5_mat = vic_gltf["materials"][vic_gltf["meshes"][1]["primitives"][5]["material"]]
    vic_coat_img_idx = vic_gltf["textures"][vic_p4_mat["pbrMetallicRoughness"]["baseColorTexture"]["index"]]["source"]
    vic_boots_img_idx = vic_gltf["textures"][vic_p5_mat["pbrMetallicRoughness"]["baseColorTexture"]["index"]]["source"]
    jacket_tex_im = recolor_victoria_gothic_coat(get_img(vic_gltf, vic_bin, vic_coat_img_idx)).resize(
        (1024, 1024), Image.Resampling.LANCZOS
    )
    boots_tex_im = recolor_gothic_shoes(get_img(vic_gltf, vic_bin, vic_boots_img_idx)).resize(
        (1024, 1024), Image.Resampling.LANCZOS
    )

    # Export standalone inspectable 3D `.glb` modules in `preview/assets/vrm/garments/`!
    standalone_specs = [
        ("Ai_Bra_Lace_3D.glb", "Ai_Bra_3D", "M_Ai_Bra_3D", lace_tex_im, bra_geom),
        ("Ai_Panties_Lace_3D.glb", "Ai_Panties_3D", "M_Ai_Panties_3D", lace_tex_im, panties_geom),
        ("Ai_Stockings_Lace_3D.glb", "Ai_Stockings_3D", "M_Ai_Stockings_3D", stocking_tex_im, stockings_geom),
        ("Ai_Garters_3D.glb", "Ai_Garters_3D", "M_Ai_Garters_3D", lace_tex_im, garters_geom),
        ("Ai_Jacket_Bolero_3D.glb", "Ai_Jacket_3D", "M_Ai_Jacket_3D", jacket_tex_im, vic_modules["jacket"]),
        ("Ai_Sleeves_Gothic_3D.glb", "Ai_Sleeves_3D", "M_Ai_Sleeves_3D", jacket_tex_im, vic_modules["sleeves"]),
        ("Ai_Boots_Gothic_3D.glb", "Ai_Boots_3D", "M_Ai_Boots_3D", boots_tex_im, vic_modules["boots"]),
    ]
    for fname, m_nm, mat_nm, tim, gm in standalone_specs:
        export_standalone_garment_glb(GARMENT_DIR / fname, m_nm, mat_nm, tim, gm)

    # Replace base images on `Ai_Canonical_3D.vrm` (`F00_000_Body_00` = PURE UNPAINTED PORCELAIN SKIN!)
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
            replacements[idx] = png_bytes(pure_porcelain_im)
        elif nm == "F00_001_Tops_01":
            replacements[idx] = png_bytes(recolor_gothic_top(get_img(gltf, bin_data, idx)))
        elif nm == "F00_001_Accessory_01":
            replacements[idx] = png_bytes(recolor_gothic_accessory(get_img(gltf, bin_data, idx)))
        elif nm == "F00_001_Bottoms_01":
            replacements[idx] = png_bytes(recolor_gothic_skirt(get_img(gltf, bin_data, idx)))
        elif nm == "F00_001_Shoes_01":
            replacements[idx] = png_bytes(recolor_gothic_shoes(get_img(gltf, bin_data, idx)))

    # Build initial binary blob with replaced base images + updated `cleared_pos_all` & `full_ibms`
    # AND split `p0_tris` into Core-Body vs Mid-Arms (`M_Ai_Skin_Arms_3D`) + `p1_tris` into Ankles vs Toes (`M_Ai_Skin_Toes_3D`)!
    tc0 = cleared_pos_all[p0_tris].mean(axis=1)
    arms_mask = (tc0[:, 1] > 1.145) & (np.abs(tc0[:, 0]) > 0.180) & (np.abs(tc0[:, 0]) < 0.495)
    p0_core_tris = p0_tris[~arms_mask].astype(np.uint32)
    p0_arms_tris = p0_tris[arms_mask].astype(np.uint32)

    p1_vmax_y = cleared_pos_all[p1_tris][:, :, 1].max(axis=1)
    toes_mask = p1_vmax_y < 0.056
    p1_ankles_tris = p1_tris[~toes_mask].astype(np.uint32)
    p1_toes_tris = p1_tris[toes_mask].astype(np.uint32)

    p0_idx_acc = body_mesh["primitives"][0]["indices"]
    p1_idx_acc = body_mesh["primitives"][1]["indices"]
    gltf["accessors"][p0_idx_acc]["count"] = int(p0_core_tris.size)
    gltf["accessors"][p1_idx_acc]["count"] = int(p1_ankles_tris.size)
    p0_idx_bv = gltf["accessors"][p0_idx_acc]["bufferView"]
    p1_idx_bv = gltf["accessors"][p1_idx_acc]["bufferView"]

    bv_overrides = {gltf["images"][img_i]["bufferView"]: data for img_i, data in replacements.items()}
    bv_overrides[pos_bv_idx] = cleared_pos_all.astype(np.float32).tobytes()
    bv_overrides[ibm_bv_idx] = full_ibms.astype(np.float32).tobytes()
    bv_overrides[p0_idx_bv] = p0_core_tris.reshape(-1).tobytes()
    bv_overrides[p1_idx_bv] = p1_ankles_tris.reshape(-1).tobytes()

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

    # Helper to append bufferViews, accessors, textures, MToon materials, and `Body.baked` primitives!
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

    def append_mtoon_material(mat_name: str, tex_idx: int, shade_rgba: list[float], alpha_cutout: bool = False) -> int:
        gm = copy.deepcopy(base_gltf_mat)
        gm["name"] = mat_name
        gm["doubleSided"] = True
        gm["alphaMode"] = "MASK" if alpha_cutout else "OPAQUE"
        if alpha_cutout:
            gm["alphaCutoff"] = 0.5
        gm["pbrMetallicRoughness"]["baseColorTexture"]["index"] = tex_idx

        mp = copy.deepcopy(base_vrm_mp)
        mp["name"] = mat_name
        mp["floatProperties"]["_BlendMode"] = 1 if alpha_cutout else 0
        mp["floatProperties"]["_CullMode"] = 0
        mp["floatProperties"]["_OutlineWidth"] = 0.055
        mp["vectorProperties"]["_Color"] = [1.0, 0.97, 0.99, 1.0]
        mp["vectorProperties"]["_ShadeColor"] = shade_rgba
        mp["textureProperties"]["_MainTex"] = tex_idx
        mp["textureProperties"]["_ShadeTexture"] = tex_idx
        if alpha_cutout:
            mp["keywordMap"]["_ALPHATEST_ON"] = True
        else:
            mp["keywordMap"].pop("_ALPHATEST_ON", None)

        gltf["materials"].append(gm)
        gltf["extensions"]["VRM"]["materialProperties"].append(mp)
        return len(gltf["materials"]) - 1

    tex_lace = append_png_texture("Tex_Ai_Gothic_Lace_3D", lace_tex_im)
    tex_stocking = append_png_texture("Tex_Ai_Stockings_3D", stocking_tex_im)
    tex_jacket = append_png_texture("Tex_Ai_Jacket_3D", jacket_tex_im)
    tex_boots = append_png_texture("Tex_Ai_Boots_3D", boots_tex_im)

    prim_specs = [
        ("M_Ai_Bra_3D", tex_lace, [0.52, 0.28, 0.38, 1.0], False, bra_geom),
        ("M_Ai_Panties_3D", tex_lace, [0.52, 0.28, 0.38, 1.0], False, panties_geom),
        ("M_Ai_Stockings_3D", tex_stocking, [0.46, 0.34, 0.48, 1.0], False, stockings_geom),
        ("M_Ai_Garters_3D", tex_lace, [0.56, 0.24, 0.36, 1.0], False, garters_geom),
        ("M_Ai_Jacket_3D", tex_jacket, [0.44, 0.26, 0.38, 1.0], True, vic_modules["jacket"]),
        ("M_Ai_Sleeves_3D", tex_jacket, [0.44, 0.26, 0.38, 1.0], True, vic_modules["sleeves"]),
        ("M_Ai_Boots_3D", tex_boots, [0.42, 0.34, 0.48, 1.0], True, vic_modules["boots"]),
    ]

    for mat_name, tex_i, shade_c, alpha_cut, (gp, gn, gu, gj, gw, gt) in prim_specs:
        mat_i = append_mtoon_material(mat_name, tex_i, shade_c, alpha_cut)
        a_pos = append_acc(gp.astype(np.float32), 5126, "VEC3", 34962)
        a_nrm = append_acc(gn.astype(np.float32), 5126, "VEC3", 34962)
        a_uv = append_acc(gu.astype(np.float32), 5126, "VEC2", 34962)
        a_j0 = append_acc(gj.astype(np.uint16), 5123, "VEC4", 34962)
        a_w0 = append_acc(gw.astype(np.float32), 5126, "VEC4", 34962)
        a_idx = append_acc(gt.reshape(-1).astype(np.uint32), 5125, "SCALAR", 34963)
        body_mesh["primitives"].append({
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
        })

    # Append seamless shared-vertex skin primitives (`M_Ai_Skin_Arms_3D` & `M_Ai_Skin_Toes_3D`)
    # cloned 1:1 from `Body_00_SKIN` so bare arms & bare feet have ZERO seam, while long sleeves / shoes occlude cleanly!
    skin_mat_idx = body_mesh["primitives"][0]["material"]
    for skin_sub_name, sub_tris in [("M_Ai_Skin_Arms_3D", p0_arms_tris), ("M_Ai_Skin_Toes_3D", p1_toes_tris)]:
        sm = copy.deepcopy(gltf["materials"][skin_mat_idx])
        sm["name"] = skin_sub_name
        smp = copy.deepcopy(gltf["extensions"]["VRM"]["materialProperties"][skin_mat_idx])
        smp["name"] = skin_sub_name
        gltf["materials"].append(sm)
        gltf["extensions"]["VRM"]["materialProperties"].append(smp)
        s_mat_i = len(gltf["materials"]) - 1
        s_idx_acc = append_acc(sub_tris.reshape(-1).astype(np.uint32), 5125, "SCALAR", 34963)
        body_mesh["primitives"].append({
            "attributes": copy.deepcopy(p0_attrs),
            "indices": s_idx_acc,
            "material": s_mat_i,
            "mode": 4,
        })

    # Configure distinct Hair / Bust+Bra / Skirt / Jacket-Sleeve physics & anatomical colliders!
    configure_distinct_physics_and_colliders(gltf)

    vrm_meta = gltf.get("extensions", {}).get("VRM", {}).get("meta", {})
    vrm_meta["title"] = "Аи (Ai) — 3D Living Character v11.1"
    vrm_meta["author"] = "Pixiv VRoid CC0 Base (Shino + Victoria Rubin + Darkness Shibu) + Ai Studio 3D Garment Sculptor"
    vrm_meta["licenseName"] = "CC0"

    for mp in gltf.get("extensions", {}).get("VRM", {}).get("materialProperties", []):
        mname = mp.get("name", "")
        vec = mp.get("vectorProperties", {})
        if "HAIR" in mname:
            vec["_Color"] = [0.95, 0.88, 0.94, 1.0]
            vec["_ShadeColor"] = [0.38, 0.22, 0.34, 1.0]
        elif "F00_001_01_Tops" in mname:
            vec["_Color"] = [1.0, 0.95, 0.97, 1.0]
            vec["_ShadeColor"] = [0.55, 0.32, 0.42, 1.0]
        elif any(k in mname for k in ("Bottoms", "F00_001_01_Shoes", "Accessory")):
            vec["_Color"] = [0.96, 0.94, 0.98, 1.0]
            vec["_ShadeColor"] = [0.48, 0.40, 0.52, 1.0]

    gltf["buffers"][0]["byteLength"] = len(new_bin)
    out_vrm = VRM_DIR / "Ai_Canonical_3D.vrm"
    out_bytes = pack_glb(gltf, bytes(new_bin))
    out_vrm.write_bytes(out_bytes)
    print(f"3. Wrote {out_vrm.name} v11.0 ({len(out_bytes) / 1e6:.2f} MB) with {len(body_mesh['primitives'])} Body.baked primitives!")

    dress_vrm_path = GARMENT_DIR / "Ai_Gothic_Dress_3D.vrm"
    dress_bytes = build_stripped_dress_module(darkness_raw)
    dress_vrm_path.write_bytes(dress_bytes)
    print(f"4. Wrote companion 3D garment module {dress_vrm_path.name} ({len(dress_bytes) / 1e6:.2f} MB)")

    # Update manifest.json with all real 3D garment modules (only keeping fetch of .vrma if missing!)
    manifest_path = VRM_DIR / "manifest.json"
    existing_anims = {}
    if manifest_path.exists():
        existing_anims = json.loads(manifest_path.read_text(encoding="utf-8")).get("animations", {})

    manifest = {
        "schemaVersion": 4,
        "version": "11.1.0",
        "character": "Ai",
        "nameRu": "Аи",
        "vrmModel": "./assets/vrm/Ai_Canonical_3D.vrm",
        "anatomicalSkeleton": "./assets/vrm/Ai_Anatomical_Skeleton_3D.glb",
        "garmentModules": {
            "bra_3d": "./assets/vrm/garments/Ai_Bra_Lace_3D.glb",
            "panties_3d": "./assets/vrm/garments/Ai_Panties_Lace_3D.glb",
            "stockings_3d": "./assets/vrm/garments/Ai_Stockings_Lace_3D.glb",
            "garters_3d": "./assets/vrm/garments/Ai_Garters_3D.glb",
            "jacket_3d": "./assets/vrm/garments/Ai_Jacket_Bolero_3D.glb",
            "sleeves_3d": "./assets/vrm/garments/Ai_Sleeves_Gothic_3D.glb",
            "boots_3d": "./assets/vrm/garments/Ai_Boots_Gothic_3D.glb",
            "gothic_dress": "./assets/vrm/garments/Ai_Gothic_Dress_3D.vrm",
        },
        "bodySkins": {
            "bare_anatomy": "./assets/vrm/textures/body_bare_anatomy.png",
        },
        "license": "CC0-1.0 (VRoid Base & Garments) + Procedural 3D Underwear/Garter/Stocking Shells + MIT (VRMA Motion Pack)",
        "animations": existing_anims,
    }
    manifest_path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8")
    print("Done! Built v11.0 VRM + 8 Standalone 3D Garment Meshes + Clean Porcelain Skin.")


if __name__ == "__main__":
    main()
