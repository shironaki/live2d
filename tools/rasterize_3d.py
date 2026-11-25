#!/usr/bin/env python3
"""True 3D Z-Buffer + UV-Textured + MToon Cel-Shaded Software Rasterizer for VRM QA.

Consumes exact world-space posed mesh buffers exported from Three.js / `@pixiv/three-vrm`
so visual QA screenshots & animated GIFs match live WebGL geometry 1-to-1.
"""

from __future__ import annotations

import io
import json
import math
import struct
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw


def look_at_matrix(eye: np.ndarray, target: np.ndarray, up: np.ndarray | None = None) -> np.ndarray:
    if up is None:
        up = np.array([0.0, 1.0, 0.0], dtype=np.float32)
    f = target - eye
    f = f / (np.linalg.norm(f) + 1e-12)
    s = np.cross(f, up)
    if np.linalg.norm(s) < 1e-6:
        up = np.array([0.0, 0.0, 1.0], dtype=np.float32)
        s = np.cross(f, up)
    s = s / (np.linalg.norm(s) + 1e-12)
    u = np.cross(s, f)
    m = np.eye(4, dtype=np.float32)
    m[0, :3] = s
    m[1, :3] = u
    m[2, :3] = -f
    m[0, 3] = -np.dot(s, eye)
    m[1, 3] = -np.dot(u, eye)
    m[2, 3] = np.dot(f, eye)
    return m


def perspective_matrix(fov_deg: float, aspect: float, near: float = 0.05, far: float = 20.0) -> np.ndarray:
    f = 1.0 / math.tan(math.radians(fov_deg) * 0.5)
    m = np.zeros((4, 4), dtype=np.float32)
    m[0, 0] = f / aspect
    m[1, 1] = f
    m[2, 2] = (far + near) / (near - far)
    m[2, 3] = (2.0 * far * near) / (near - far)
    m[3, 2] = -1.0
    return m


def render_scene_dump(
    dump_json_path: str | Path,
    dump_bin_path: str | Path,
    cam_pos: list[float],
    cam_target: list[float],
    fov_deg: float = 30.0,
    width: int = 520,
    height: int = 680,
    bg_rgb: tuple[int, int, int] = (24, 21, 34),
) -> Image.Image:
    meta = json.loads(Path(dump_json_path).read_text("utf-8"))
    raw = Path(dump_bin_path).read_bytes()

    # Decode textures once
    textures: dict[int, np.ndarray] = {}
    for tid_str, b64_or_path in meta.get("textures", {}).items():
        tid = int(tid_str)
        im = Image.open(b64_or_path).convert("RGBA")
        textures[tid] = np.asarray(im, dtype=np.uint8)

    fb = np.empty((height, width, 3), dtype=np.uint8)
    fb[:, :, 0] = bg_rgb[0]
    fb[:, :, 1] = bg_rgb[1]
    fb[:, :, 2] = bg_rgb[2]
    zbuf = np.full((height, width), 1e9, dtype=np.float32)

    view = look_at_matrix(np.array(cam_pos, dtype=np.float32), np.array(cam_target, dtype=np.float32))
    proj = perspective_matrix(fov_deg, width / float(height))
    vp = proj @ view

    light_dir = np.array([0.45, 0.62, 0.64], dtype=np.float32)
    light_dir /= np.linalg.norm(light_dir)
    view_dir = np.array(cam_pos, dtype=np.float32) - np.array(cam_target, dtype=np.float32)
    view_dir /= np.linalg.norm(view_dir) + 1e-9

    for prim in meta["primitives"]:
        if prim.get("isOutline"):
            continue
        v_cnt = prim["vertexCount"]
        i_cnt = prim["indexCount"]
        pos = np.frombuffer(raw, dtype=np.float32, count=v_cnt * 3, offset=prim["posOffset"]).reshape(v_cnt, 3)
        nrm = np.frombuffer(raw, dtype=np.float32, count=v_cnt * 3, offset=prim["nrmOffset"]).reshape(v_cnt, 3)
        uv = np.frombuffer(raw, dtype=np.float32, count=v_cnt * 2, offset=prim["uvOffset"]).reshape(v_cnt, 2)
        idx = np.frombuffer(raw, dtype=np.uint32, count=i_cnt, offset=prim["idxOffset"]).reshape(-1, 3)

        tex = textures.get(prim.get("texId", -1))
        base_col = np.array(prim.get("color", [1.0, 1.0, 1.0]), dtype=np.float32)
        shade_col = np.array(prim.get("shadeColor", [0.82, 0.72, 0.78]), dtype=np.float32)
        double_sided = bool(prim.get("doubleSided", True))
        alpha_cutoff = float(prim.get("alphaCutoff", 0.25))

        # Transform vertices to clip space
        ones = np.ones((v_cnt, 1), dtype=np.float32)
        clip = (vp @ np.hstack([pos, ones]).T).T
        w = clip[:, 3:4]
        valid_v = w[:, 0] > 0.05
        w_safe = np.where(w > 1e-4, w, 1.0)
        ndc = clip[:, :3] / w_safe
        sx = (ndc[:, 0] * 0.5 + 0.5) * width
        sy = (1.0 - (ndc[:, 1] * 0.5 + 0.5)) * height
        sz = w[:, 0]  # linear view depth in meters!

        # Per-vertex MToon cel shading factor
        ndl = np.clip(nrm @ light_dir, -1.0, 1.0)
        if double_sided:
            # Flip normal toward camera if back-facing
            ndv_sign = np.where((nrm @ view_dir) < 0, -1.0, 1.0)
            ndl = np.clip((nrm * ndv_sign[:, None]) @ light_dir, -1.0, 1.0)
        cel_t = np.clip((ndl + 0.15) / 0.35, 0.0, 1.0)
        v_lit = shade_col[None, :] * (1.0 - cel_t[:, None] * 0.35) + base_col[None, :] * (cel_t[:, None] * 0.35)
        v_lit = np.clip(v_lit * 1.04, 0.0, 1.15)

        # Filter visible triangles vectorized!
        i0, i1, i2 = idx[:, 0], idx[:, 1], idx[:, 2]
        tri_ok = valid_v[i0] & valid_v[i1] & valid_v[i2]
        x0, y0, z0 = sx[i0], sy[i0], sz[i0]
        x1, y1, z1 = sx[i1], sy[i1], sz[i1]
        x2, y2, z2 = sx[i2], sy[i2], sz[i2]

        area2 = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0)
        if not double_sided:
            tri_ok &= area2 < -1e-3  # CCW in NDC -> negative signed area in Y-down screen space
        else:
            tri_ok &= np.abs(area2) > 1e-3

        min_x = np.maximum(0, np.floor(np.minimum(np.minimum(x0, x1), x2)).astype(np.int32))
        max_x = np.minimum(width - 1, np.ceil(np.maximum(np.maximum(x0, x1), x2)).astype(np.int32))
        min_y = np.maximum(0, np.floor(np.minimum(np.minimum(y0, y1), y2)).astype(np.int32))
        max_y = np.minimum(height - 1, np.ceil(np.maximum(np.maximum(y0, y1), y2)).astype(np.int32))
        tri_ok &= (min_x <= max_x) & (min_y <= max_y)

        vis_indices = np.nonzero(tri_ok)[0]
        th, tw = (tex.shape[0], tex.shape[1]) if tex is not None else (0, 0)

        for ti in vis_indices:
            bx0, bx1 = int(min_x[ti]), int(max_x[ti])
            by0, by1 = int(min_y[ti]), int(max_y[ti])
            ax, ay, az = float(x0[ti]), float(y0[ti]), float(z0[ti])
            bx, by, bz = float(x1[ti]), float(y1[ti]), float(z1[ti])
            cx, cy, cz = float(x2[ti]), float(y2[ti]), float(z2[ti])
            denom = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy)
            if abs(denom) < 1e-5:
                continue
            inv_d = 1.0 / denom

            va, vb, vc = int(i0[ti]), int(i1[ti]), int(i2[ti])
            px = np.arange(bx0, bx1 + 1, dtype=np.float32) + 0.5
            py = np.arange(by0, by1 + 1, dtype=np.float32) + 0.5
            gx, gy = np.meshgrid(px, py)

            w0 = ((by - cy) * (gx - cx) + (cx - bx) * (gy - cy)) * inv_d
            w1 = ((cy - ay) * (gx - cx) + (ax - cx) * (gy - cy)) * inv_d
            w2 = 1.0 - w0 - w1
            inside = (w0 >= -1e-4) & (w1 >= -1e-4) & (w2 >= -1e-4)
            if not inside.any():
                continue

            # Perspective-correct interpolation!
            iw0 = w0 / az
            iw1 = w1 / bz
            iw2 = w2 / cz
            z_interp = 1.0 / (iw0 + iw1 + iw2 + 1e-12)
            z_sub = zbuf[by0 : by1 + 1, bx0 : bx1 + 1]
            pass_z = inside & (z_interp < z_sub)
            if not pass_z.any():
                continue

            pw0 = iw0 * z_interp
            pw1 = iw1 * z_interp
            pw2 = iw2 * z_interp

            lit = (
                pw0[..., None] * v_lit[va]
                + pw1[..., None] * v_lit[vb]
                + pw2[..., None] * v_lit[vc]
            )

            if tex is not None:
                u_val = pw0 * uv[va, 0] + pw1 * uv[vb, 0] + pw2 * uv[vc, 0]
                v_val = pw0 * uv[va, 1] + pw1 * uv[vb, 1] + pw2 * uv[vc, 1]
                tx = np.clip((np.mod(u_val, 1.0) * tw).astype(np.int32), 0, tw - 1)
                ty = np.clip((np.mod(v_val, 1.0) * th).astype(np.int32), 0, th - 1)
                sampled = tex[ty, tx]
                alpha = sampled[..., 3] / 255.0
                pass_z &= alpha >= alpha_cutoff
                if not pass_z.any():
                    continue
                rgb = (sampled[..., :3].astype(np.float32) * lit).clip(0, 255).astype(np.uint8)
            else:
                rgb = (lit * 240.0).clip(0, 255).astype(np.uint8)

            z_sub[pass_z] = z_interp[pass_z]
            fb_sub = fb[by0 : by1 + 1, bx0 : bx1 + 1]
            fb_sub[pass_z] = rgb[pass_z]

    return Image.fromarray(fb, mode="RGB")


if __name__ == "__main__":
    cfg = json.loads(sys.argv[1])
    im = render_scene_dump(
        cfg["json"],
        cfg["bin"],
        cfg["camPos"],
        cfg["camTarget"],
        cfg.get("fov", 30.0),
        cfg.get("width", 520),
        cfg.get("height", 680),
    )
    im.save(cfg["out"])
