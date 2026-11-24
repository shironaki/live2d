#!/usr/bin/env python3
"""Build Canonical 3D VRM Character `Аи` (`preview/assets/vrm/Ai_Canonical_3D.vrm`)
and fetch MIT-licensed `.vrma` 3D motion-capture clips (`preview/assets/vrm/animations/`).

Base mesh & textures:
  - `Sendagaya_Shino.vrm` (Pixiv VRoid Studio Sample, CC0-1.0 Public Domain)
  - `Vivi.vrm` uncut porcelain female body UV (Pixiv VRoid Studio Sample, CC0-1.0 Public Domain)
Custom restyled to Аи's canonical gothic-crimson design:
  - Crimson-ruby irises (`#c81d4e` -> `#ff5c86`)
  - Deep dark-plum waist-length hair & blunt bangs (`#1b1020` with `#631b3b` wine sheen)
  - Uncut sculpted porcelain 3D body with black gothic satin bra, panties & sheer dark stockings
  - Burgundy-crimson bodice, black gothic choker/ribbon, charcoal pleated miniskirt & black gothic shoes
"""

from __future__ import annotations

import io
import json
import os
import struct
import urllib.request
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parents[1]
VRM_DIR = ROOT / "preview" / "assets" / "vrm"
ANIM_DIR = VRM_DIR / "animations"


def gh_json(url: str) -> dict:
    req = urllib.request.Request(url, headers={"User-Agent": "ai-vrm-builder"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.loads(r.read().decode("utf-8"))


def gh_blob(repo: str, sha: str) -> bytes:
    req = urllib.request.Request(
        f"https://api.github.com/repos/{repo}/git/blobs/{sha}",
        headers={"User-Agent": "ai-vrm-builder", "Accept": "application/vnd.github.raw+json"},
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


def recolor_eye_iris(im: Image.Image) -> Image.Image:
    """Transform amber/blue iris into Аи's glowing Crimson-Ruby anime eyes."""
    arr = np.asarray(im.convert("RGBA"), dtype=np.float32)
    rgb = arr[:, :, :3] / 255.0
    lum = 0.299 * rgb[:, :, 0] + 0.587 * rgb[:, :, 1] + 0.114 * rgb[:, :, 2]
    h, w = lum.shape
    yy = np.linspace(0.0, 1.0, h, dtype=np.float32)[:, None, None]

    # Upper iris: deep velvet ruby; lower iris: glowing rose-crimson crystal
    upper_col = np.array([0.42, 0.04, 0.16], dtype=np.float32)[None, None, :]
    mid_col = np.array([0.84, 0.11, 0.32], dtype=np.float32)[None, None, :]
    glow_col = np.array([1.00, 0.36, 0.54], dtype=np.float32)[None, None, :]

    grad = upper_col * (1.0 - yy) + mid_col * yy
    # Preserve dark pupil & limbal ring (`lum < 0.16`) while enriching bright lower crescent (`lum > 0.45`)
    shade = np.clip(lum * 1.65, 0.0, 1.0)[:, :, None]
    glow_w = np.clip((lum - 0.42) / 0.45, 0.0, 1.0)[:, :, None]
    out_rgb = grad * shade * (1.0 - glow_w) + glow_col * glow_w
    # Keep pure black background untouched
    bg = (lum < 0.03)[:, :, None]
    out_rgb = np.where(bg, 0.0, out_rgb)
    arr[:, :, :3] = np.clip(np.round(out_rgb * 255.0), 0, 255)
    return Image.fromarray(arr.astype(np.uint8), "RGBA")


def recolor_dark_plum_hair(im: Image.Image, *, with_crimson_tips: bool = True) -> Image.Image:
    """Transform VRoid greyscale/navy hair UV into Аи's canonical Deep Obsidian-Plum
    with subtle burgundy-crimson ombré tips (`y > 0.68*h`)."""
    arr = np.asarray(im.convert("RGBA"), dtype=np.float32)
    rgb = arr[:, :, :3] / 255.0
    lum = 0.25 * rgb[:, :, 0] + 0.55 * rgb[:, :, 1] + 0.20 * rgb[:, :, 2]
    h, _ = lum.shape
    yy = np.linspace(0.0, 1.0, h, dtype=np.float32)[:, None]

    # Canonical dark obsidian-plum hair body (`#120d17` -> `#241628` -> `#3e1c31` angel-ring highlight)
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
            + np.array([0.62, 0.12, 0.29], dtype=np.float32)[None, None, :] * t1
        )
        base_rgb = base_rgb * (1.0 - tip_w) + tip_col * tip_w

    arr[:, :, :3] = np.clip(np.round(base_rgb * 255.0), 0, 255)
    return Image.fromarray(arr.astype(np.uint8), "RGBA")


def build_uncut_body_with_gothic_lingerie(vivi_body: Image.Image) -> Image.Image:
    """Use uncut CC0 `Vivi` 2048x2048 porcelain body UV, converting cool-white panties & brown stockings
    into sleek black gothic satin lingerie + sheer dark charcoal-plum thigh-highs + sculpted satin bra."""
    im = vivi_body.convert("RGBA").copy()
    arr = np.asarray(im, dtype=np.float32)
    h, w, _ = arr.shape
    rgb = arr[:, :, :3]

    # 1. Cool-white panties fabric has `R - B < 14`, whereas warm porcelain belly/hip skin has `R - B >= 24`!
    yy, xx = np.mgrid[0:h, 0:w]
    in_panties_box = (yy >= int(0.46 * h)) & (yy <= int(0.66 * h)) & (xx >= int(0.24 * w)) & (xx <= int(0.76 * w))
    warmth = rgb[:, :, 0] - rgb[:, :, 2]
    is_white_fabric = in_panties_box & (warmth < 14.0) & (rgb[:, :, 2] > 165.0)
    w_pan = np.asarray(
        Image.fromarray((is_white_fabric.astype(np.uint8) * 255), "L").filter(ImageFilter.GaussianBlur(radius=1.8)),
        dtype=np.float32,
    ) / 255.0
    lum = (0.299 * rgb[:, :, 0] + 0.587 * rgb[:, :, 1] + 0.114 * rgb[:, :, 2]) / 255.0
    satin_black = np.stack([24.0 + 38.0 * lum, 18.0 + 28.0 * lum, 28.0 + 42.0 * lum], axis=2)
    rgb = rgb * (1.0 - w_pan[:, :, None]) + satin_black * w_pan[:, :, None]

    # 2. Convert lower-leg brown lace stockings (`yy >= 0.78*h` on outer left/right columns) into sheer gothic charcoal-plum
    in_stockings = (yy >= int(0.78 * h)) & ((xx < int(0.27 * w)) | (xx > int(0.73 * w)))
    is_brown_sock = in_stockings & (lum < 0.58)
    w_sock = is_brown_sock.astype(np.float32)[:, :, None]
    gothic_sock = np.stack([30.0 + 85.0 * lum, 22.0 + 65.0 * lum, 34.0 + 85.0 * lum], axis=2)
    rgb = rgb * (1.0 - w_sock) + gothic_sock * w_sock

    arr[:, :, :3] = np.clip(np.round(rgb), 0, 255)
    out = Image.fromarray(arr.astype(np.uint8), "RGBA")

    # 3. Paint sleek sculpted black satin sweetheart bra onto the chest UV island
    bra_layer = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(bra_layer)
    cx = w // 2
    d.polygon(
        [
            (int(w * 0.28), int(h * 0.242)),
            (int(w * 0.43), int(h * 0.198)),
            (cx, int(h * 0.244)),
            (int(w * 0.57), int(h * 0.198)),
            (int(w * 0.72), int(h * 0.242)),
            (int(w * 0.71), int(h * 0.320)),
            (int(w * 0.29), int(h * 0.320)),
        ],
        fill=(22, 16, 26, 246),
    )
    d.line(
        [
            (int(w * 0.28), int(h * 0.242)),
            (int(w * 0.43), int(h * 0.198)),
            (cx, int(h * 0.244)),
            (int(w * 0.57), int(h * 0.198)),
            (int(w * 0.72), int(h * 0.242)),
        ],
        fill=(164, 24, 64, 248),
        width=8,
    )
    bra_layer = bra_layer.filter(ImageFilter.GaussianBlur(radius=1.5))
    return Image.alpha_composite(out, bra_layer)


def recolor_gothic_top(im: Image.Image) -> Image.Image:
    """Recolor sweater + collar into Аи's Burgundy-Crimson bodice with obsidian trim."""
    arr = np.asarray(im.convert("RGBA"), dtype=np.float32)
    rgb = arr[:, :, :3] / 255.0
    lum = 0.299 * rgb[:, :, 0] + 0.587 * rgb[:, :, 1] + 0.114 * rgb[:, :, 2]
    h, w = lum.shape
    yy = np.arange(h)[:, None]

    # Upper UV (`y < 0.38*h`): sleeves & collar -> sleek obsidian charcoal & crimson trim
    # Lower UV (`y >= 0.38*h`): knit bodice -> rich burgundy-crimson (`#72142f`) preserving fabric folds!
    burgundy = np.stack([0.14 + 0.68 * lum, 0.03 + 0.14 * lum, 0.08 + 0.26 * lum], axis=2)
    obsidian = np.stack([0.07 + 0.22 * lum, 0.06 + 0.19 * lum, 0.09 + 0.25 * lum], axis=2)

    is_bodice = (yy >= int(0.37 * h))[:, :, None]
    out_rgb = np.where(is_bodice, burgundy, obsidian)
    arr[:, :, :3] = np.clip(np.round(out_rgb * 255.0), 0, 255)
    return Image.fromarray(arr.astype(np.uint8), "RGBA")


def recolor_gothic_skirt(im: Image.Image) -> Image.Image:
    """Recolor pleated skirt into crisp Obsidian-Charcoal with dark-crimson waistband accent."""
    arr = np.asarray(im.convert("RGBA"), dtype=np.float32)
    rgb = arr[:, :, :3] / 255.0
    lum = 0.299 * rgb[:, :, 0] + 0.587 * rgb[:, :, 1] + 0.114 * rgb[:, :, 2]
    h, _ = lum.shape
    yy = np.arange(h)[:, None]
    pleats = np.stack([0.06 + 0.24 * lum, 0.05 + 0.21 * lum, 0.08 + 0.28 * lum], axis=2)
    waist_trim = np.stack([0.22 + 0.45 * lum, 0.04 + 0.10 * lum, 0.10 + 0.18 * lum], axis=2)
    is_waist = ((yy >= int(0.24 * h)) & (yy <= int(0.31 * h)))[:, :, None]
    out_rgb = np.where(is_waist, waist_trim, pleats)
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


def rebuild_glb_with_replaced_images(gltf: dict, bin_data: bytes, replacements: dict[int, bytes]) -> bytes:
    """Safely rebuild GLB bufferViews when replacing PNG image blobs by image index."""
    img_bv_map = {gltf["images"][img_i]["bufferView"]: png_bytes for img_i, png_bytes in replacements.items()}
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


def png_bytes(im: Image.Image) -> bytes:
    buf = io.BytesIO()
    im.save(buf, format="PNG", optimize=True)
    return buf.getvalue()


def main() -> None:
    VRM_DIR.mkdir(parents=True, exist_ok=True)
    ANIM_DIR.mkdir(parents=True, exist_ok=True)

    print("1. Fetching CC0 VRoid base topology (`Sendagaya_Shino.vrm` + `Vivi.vrm` body UV)...")
    samples_tree = gh_json("https://api.github.com/repos/madjin/vrm-samples/git/trees/master?recursive=1")["tree"]
    samples_sha = {x["path"]: x["sha"] for x in samples_tree}

    shino_raw = gh_blob("madjin/vrm-samples", samples_sha["vroid/beta/Sendagaya_Shino.vrm"])
    vivi_raw = gh_blob("madjin/vrm-samples", samples_sha["vroid/beta/Vivi.vrm"])

    gltf, bin_data = parse_glb(shino_raw)
    vivi_gltf, vivi_bin = parse_glb(vivi_raw)

    def get_img(g: dict, b: bytes, idx: int) -> Image.Image:
        bv = g["bufferViews"][g["images"][idx]["bufferView"]]
        off = bv.get("byteOffset", 0)
        return Image.open(io.BytesIO(b[off : off + bv["byteLength"]])).convert("RGBA")

    vivi_body_idx = next(
        i for i, imd in enumerate(vivi_gltf["images"])
        if "Body" in (imd.get("name") or "") and "nml" not in (imd.get("name") or "")
    )
    vivi_body_im = get_img(vivi_gltf, vivi_bin, vivi_body_idx)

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
            replacements[idx] = png_bytes(build_uncut_body_with_gothic_lingerie(vivi_body_im))
        elif nm == "F00_001_Tops_01":
            replacements[idx] = png_bytes(recolor_gothic_top(get_img(gltf, bin_data, idx)))
        elif nm == "F00_001_Accessory_01":
            replacements[idx] = png_bytes(recolor_gothic_accessory(get_img(gltf, bin_data, idx)))
        elif nm == "F00_001_Bottoms_01":
            replacements[idx] = png_bytes(recolor_gothic_skirt(get_img(gltf, bin_data, idx)))
        elif nm == "F00_001_Shoes_01":
            replacements[idx] = png_bytes(recolor_gothic_shoes(get_img(gltf, bin_data, idx)))

    # Update VRM metadata to Аи (CC0)
    vrm_meta = gltf.get("extensions", {}).get("VRM", {}).get("meta", {})
    vrm_meta["title"] = "Аи (Ai) — 3D Living Character"
    vrm_meta["author"] = "Pixiv VRoid CC0 Base + Ai Studio"
    vrm_meta["licenseName"] = "CC0"

    # Refine MToon shade colors so hair/clothes cast warm burgundy-plum anime cel shadows instead of blue!
    mtoon_mats = gltf.get("extensions", {}).get("VRM", {}).get("materialProperties", [])
    for mp in mtoon_mats:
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
    print(f"Wrote {out_vrm} ({len(out_bytes) / 1e6:.2f} MB)")

    print("2. Fetching MIT-licensed `.vrma` 3D humanoid motion-capture clips...")
    viewer_tree = gh_json("https://api.github.com/repos/tk256ailab/vrm-viewer/git/trees/main?recursive=1")["tree"]
    viewer_sha = {x["path"]: x["sha"] for x in viewer_tree}

    hikari_tree = gh_json("https://api.github.com/repos/Kiu-Q/hikari-archive/git/trees/main?recursive=1")["tree"]
    hikari_sha = {x["path"]: x["sha"] for x in hikari_tree}

    waifu_tree = gh_json("https://api.github.com/repos/yv-was-taken/desktop-waifu/git/trees/master?recursive=1")["tree"]
    waifu_sha = {x["path"]: x["sha"] for x in waifu_tree}

    anim_sources = {
        "idle.vrma": ("tk256ailab/vrm-viewer", viewer_sha["VRMA/Relax.vrma"]),
        "look_around.vrma": ("tk256ailab/vrm-viewer", viewer_sha["VRMA/LookAround.vrma"]),
        "walk.vrma": ("Kiu-Q/hikari-archive", hikari_sha["dist/VRMA/idle_walk.vrma"]),
        "run.vrma": ("yv-was-taken/desktop-waifu", waifu_sha["public/animations/Running.vrma"]),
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
        "schemaVersion": 1,
        "character": "Ai",
        "nameRu": "Аи",
        "vrmModel": "./assets/vrm/Ai_Canonical_3D.vrm",
        "license": "CC0-1.0 (VRoid Base) + MIT (VRMA Motion Pack)",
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
        print(f"  Saved {fname:18s} ({len(raw_anim) / 1024:6.1f} KB)")

    (VRM_DIR / "manifest.json").write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8")
    print("Done! Built Ai_Canonical_3D.vrm + 18 real 3D VRMA animations.")


if __name__ == "__main__":
    main()
