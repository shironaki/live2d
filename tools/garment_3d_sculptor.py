#!/usr/bin/env python3
"""Procedural & Donor-Tailored 3D Garment Sculptor for Аи (`Ai`) v11.0.

Generates true solid double-walled 3D SkinnedMesh garments (outer shell + inner lining +
stitched 3D boundary edge walls + 3D satin bows + 3D metallic clasps/rings) directly
conformed to Аи's exact `Body_00_SKIN` vertex field and 4-bone skinning weights:
  1. `M_Ai_Bra_3D`: Two 3D sculpted cups (`J_Sec_L/R_Bust1..2`), center gore/bridge,
     3D crimson satin bow, side wings, over-shoulder 3D straps with silver slider rings,
     complete 360° back band, and 3D center-back hook-and-eye clasp.
  2. `M_Ai_Panties_3D`: 360° 3D elastic waistband, 3D center bow, front V-panel, side hip
     panels, complete 3D glute back panel, gusset, and scalloped leg-opening trim.
  3. `M_Ai_Stockings_3D`: Conformal 3D thigh-high stockings (feet -> mid-thigh) with raised
     3D scalloped floral lace top band and solidified cuff rim.
  4. `M_Ai_Garters_3D`: 360° high-hip 3D satin garter belt + 4 vertical 3D straps (front &
     back) + 4 sculpted 3D silver garter clips meeting the stocking cuffs.
  5. `M_Ai_Jacket_3D`, `M_Ai_Sleeves_3D`, `M_Ai_Boots_3D`: Retargeted & tailored from CC0
     `Victoria_Rubin.vrm` (`madjin/vrm-samples/vroid/beta`) with `LowerSleeve`/`TipSleeve`
     VRMSpringBone physics.
"""

from __future__ import annotations

import copy
import io
import json
import math
import struct
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw


# ---------------------------------------------------------------------------
# GLB Accessor Helpers
# ---------------------------------------------------------------------------

CTYPE_MAP = {
    5120: np.int8,
    5121: np.uint8,
    5122: np.int16,
    5123: np.uint16,
    5125: np.uint32,
    5126: np.float32,
}
NCOMP_MAP = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}


def read_accessor(gltf: dict, bin_blob: bytes, acc_idx: int) -> np.ndarray:
    acc = gltf["accessors"][acc_idx]
    bv = gltf["bufferViews"][acc["bufferView"]]
    off = bv.get("byteOffset", 0) + acc.get("byteOffset", 0)
    cnt = acc["count"]
    dt = CTYPE_MAP[acc["componentType"]]
    nc = NCOMP_MAP[acc["type"]]
    item_bytes = np.dtype(dt).itemsize * nc
    stride = bv.get("byteStride", 0)
    if stride and stride != item_bytes:
        raw = np.frombuffer(bin_blob, dtype=np.uint8, count=stride * cnt, offset=off).reshape(cnt, stride)
        arr = np.frombuffer(raw[:, :item_bytes].tobytes(), dtype=dt)
    else:
        arr = np.frombuffer(bin_blob, dtype=dt, count=cnt * nc, offset=off)
    return arr.reshape(cnt, nc).copy() if nc > 1 else arr.copy()


# ---------------------------------------------------------------------------
# Skinned Mesh Subdivision, Smooth Isocontour Projection & 3D Shell Solidifier
# ---------------------------------------------------------------------------

def merge_topological_seams_and_normals(pos: np.ndarray, tris: np.ndarray) -> np.ndarray:
    """Compute smooth area-weighted vertex normals across UV-seam duplicates (weld by 0.1mm)."""
    quant = np.round(pos * 10000.0).astype(np.int64)
    _, inv = np.unique(quant, axis=0, return_inverse=True)
    v0 = pos[tris[:, 0]]
    v1 = pos[tris[:, 1]]
    v2 = pos[tris[:, 2]]
    fn = np.cross(v1 - v0, v2 - v0)
    welded_n = np.zeros((inv.max() + 1, 3), dtype=np.float64)
    np.add.at(welded_n, inv[tris[:, 0]], fn)
    np.add.at(welded_n, inv[tris[:, 1]], fn)
    np.add.at(welded_n, inv[tris[:, 2]], fn)
    norms = np.linalg.norm(welded_n, axis=1, keepdims=True)
    welded_n = np.where(norms > 1e-12, welded_n / np.maximum(norms, 1e-12), np.array([0.0, 1.0, 0.0]))
    return welded_n[inv].astype(np.float32)


def interpolate_skin_weights(
    j_a: np.ndarray, w_a: np.ndarray, j_b: np.ndarray, w_b: np.ndarray
) -> tuple[np.ndarray, np.ndarray]:
    """Combine two 4-bone `(JOINTS_0, WEIGHTS_0)` arrays at 50/50 midpoint, keeping top-4 normalized joints."""
    n = len(j_a)
    j_out = np.zeros((n, 4), dtype=np.uint16)
    w_out = np.zeros((n, 4), dtype=np.float32)
    for i in range(n):
        acc: dict[int, float] = {}
        for k in range(4):
            if w_a[i, k] > 1e-6:
                ji = int(j_a[i, k])
                acc[ji] = acc.get(ji, 0.0) + 0.5 * float(w_a[i, k])
            if w_b[i, k] > 1e-6:
                ji = int(j_b[i, k])
                acc[ji] = acc.get(ji, 0.0) + 0.5 * float(w_b[i, k])
        top = sorted(acc.items(), key=lambda kv: -kv[1])[:4]
        s = sum(v for _, v in top) or 1.0
        for k, (ji, wt) in enumerate(top):
            j_out[i, k] = ji
            w_out[i, k] = wt / s
    return j_out, w_out


def compact_submesh(
    pos: np.ndarray,
    nrm: np.ndarray,
    uv: np.ndarray,
    j0: np.ndarray,
    w0: np.ndarray,
    tris: np.ndarray,
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    used, new_tris = np.unique(tris, return_inverse=True)
    return (
        pos[used].copy(),
        nrm[used].copy(),
        uv[used].copy(),
        j0[used].copy(),
        w0[used].copy(),
        new_tris.reshape(-1, 3).astype(np.uint32),
    )


def weld_coincident_vertices(
    pos: np.ndarray,
    nrm: np.ndarray,
    uv: np.ndarray,
    j0: np.ndarray,
    w0: np.ndarray,
    tris: np.ndarray,
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """Weld UV-seam duplicate vertices (0.05mm tolerance) before subdivision so garment shells are continuous."""
    quant = np.round(pos * 20000.0).astype(np.int64)
    _, first_idx, inv = np.unique(quant, axis=0, return_index=True, return_inverse=True)
    w_tris = inv[tris].astype(np.uint32)
    # Drop degenerate triangles
    valid = (w_tris[:, 0] != w_tris[:, 1]) & (w_tris[:, 1] != w_tris[:, 2]) & (w_tris[:, 2] != w_tris[:, 0])
    w_tris = w_tris[valid]
    w_pos = pos[first_idx].copy()
    w_uv = uv[first_idx].copy()
    w_j0 = j0[first_idx].copy()
    w_w0 = w0[first_idx].copy()
    w_nrm = merge_topological_seams_and_normals(w_pos, w_tris)
    return w_pos, w_nrm, w_uv, w_j0, w_w0, w_tris


def subdivide_skinned_once(
    pos: np.ndarray,
    nrm: np.ndarray,
    uv: np.ndarray,
    j0: np.ndarray,
    w0: np.ndarray,
    tris: np.ndarray,
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """1->4 midpoint subdivision with Phong-like normal spherization and exact 4-bone weight blending."""
    edges = np.vstack([
        tris[:, [0, 1]],
        tris[:, [1, 2]],
        tris[:, [2, 0]],
    ])
    edges_sorted = np.sort(edges, axis=1)
    uniq_edges, edge_inv = np.unique(edges_sorted, axis=0, return_inverse=True)
    n_orig = len(pos)
    m01 = n_orig + edge_inv[0 : len(tris)]
    m12 = n_orig + edge_inv[len(tris) : 2 * len(tris)]
    m20 = n_orig + edge_inv[2 * len(tris) : 3 * len(tris)]

    ea, eb = uniq_edges[:, 0], uniq_edges[:, 1]
    mid_pos = 0.5 * (pos[ea] + pos[eb])
    # Subtle Phong surface-curvature lift so subdivided cups/hips stay smooth & round!
    chord = pos[eb] - pos[ea]
    n_diff = nrm[eb] - nrm[ea]
    mid_nrm_raw = nrm[ea] + nrm[eb]
    mid_nrm_len = np.linalg.norm(mid_nrm_raw, axis=1, keepdims=True)
    mid_nrm = np.where(mid_nrm_len > 1e-8, mid_nrm_raw / np.maximum(mid_nrm_len, 1e-8), nrm[ea])
    curv = -0.08 * np.sum(chord * n_diff, axis=1, keepdims=True)
    curv = np.clip(curv, -0.0012, 0.0012)
    mid_pos = (mid_pos + mid_nrm * curv).astype(np.float32)

    mid_uv = (0.5 * (uv[ea] + uv[eb])).astype(np.float32)
    mid_j0, mid_w0 = interpolate_skin_weights(j0[ea], w0[ea], j0[eb], w0[eb])

    new_pos = np.vstack([pos, mid_pos])
    new_uv = np.vstack([uv, mid_uv])
    new_j0 = np.vstack([j0, mid_j0])
    new_w0 = np.vstack([w0, mid_w0])

    v0, v1, v2 = tris[:, 0], tris[:, 1], tris[:, 2]
    new_tris = np.vstack([
        np.stack([v0, m01, m20], axis=1),
        np.stack([v1, m12, m01], axis=1),
        np.stack([v2, m20, m12], axis=1),
        np.stack([m01, m12, m20], axis=1),
    ]).astype(np.uint32)
    new_nrm = merge_topological_seams_and_normals(new_pos, new_tris)
    return new_pos, new_nrm, new_uv, new_j0, new_w0, new_tris


def slice_and_snap_isosurface(
    pos: np.ndarray,
    nrm: np.ndarray,
    uv: np.ndarray,
    j0: np.ndarray,
    w0: np.ndarray,
    tris: np.ndarray,
    field_fn,
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """Keep triangles inside `field_fn(pos) >= 0` AND smoothly snap boundary vertices onto `field_fn == 0`
    along crossing edges so garment borders (cup necklines, straps, leg openings) are smooth curves!"""
    f = field_fn(pos)  # >= 0 means INSIDE garment
    tf = f[tris]
    # Keep triangles where at least 2 vertices are inside OR centroid is inside
    cent_f = field_fn(pos[tris].mean(axis=1))
    keep = ((tf >= 0.0).sum(axis=1) >= 2) | (cent_f >= 0.0)
    kept_tris = tris[keep]
    if len(kept_tris) == 0:
        raise ValueError("Empty garment slice!")

    # Snap outside vertices of kept boundary triangles smoothly toward the f=0 crossing along inside edges!
    pos_snapped = pos.copy()
    outside_v = np.unique(kept_tris[f[kept_tris] < 0.0])
    if len(outside_v) > 0:
        adj: dict[int, list[int]] = {int(v): [] for v in outside_v}
        for tri in kept_tris:
            for a, b in ((0, 1), (1, 2), (2, 0)):
                va, vb = int(tri[a]), int(tri[b])
                if va in adj and f[vb] >= 0.0:
                    adj[va].append(vb)
                if vb in adj and f[va] >= 0.0:
                    adj[vb].append(va)
        for v_out, inside_nbrs in adj.items():
            if not inside_nbrs:
                continue
            pts = []
            fo = float(f[v_out])
            for v_in in inside_nbrs:
                fi = float(f[v_in])
                denom = fi - fo
                t = np.clip(fi / denom, 0.0, 0.92) if abs(denom) > 1e-8 else 0.5
                pts.append((1.0 - t) * pos[v_in] + t * pos[v_out])
            pos_snapped[v_out] = np.mean(pts, axis=0)

    c_pos, c_nrm, c_uv, c_j0, c_w0, c_tris = compact_submesh(pos_snapped, nrm, uv, j0, w0, kept_tris)
    c_nrm = merge_topological_seams_and_normals(c_pos, c_tris)
    return c_pos, c_nrm, c_uv, c_j0, c_w0, c_tris


def solidify_3d_shell(
    pos: np.ndarray,
    nrm: np.ndarray,
    uv: np.ndarray,
    j0: np.ndarray,
    w0: np.ndarray,
    tris: np.ndarray,
    d_inner: np.ndarray | float,
    d_outer: np.ndarray | float,
    rim_uv: tuple[float, float] = (0.85, 0.15),
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """Extrude a single-surface skinned mesh into a TRUE WATERTIGHT 3D SHELL:
      - Outer surface at `pos + nrm * d_outer`
      - Inner lining surface at `pos + nrm * d_inner` (inverted winding & normals)
      - Stitched 3D boundary edge walls around all open boundary edges!
    """
    n = len(pos)
    d_in_arr = np.full((n, 1), d_inner, dtype=np.float32) if np.ndim(d_inner) == 0 else np.asarray(d_inner, dtype=np.float32).reshape(n, 1)
    d_out_arr = np.full((n, 1), d_outer, dtype=np.float32) if np.ndim(d_outer) == 0 else np.asarray(d_outer, dtype=np.float32).reshape(n, 1)

    p_out = pos + nrm * d_out_arr
    p_in = pos + nrm * d_in_arr

    n_out = merge_topological_seams_and_normals(p_out, tris)
    tris_in = tris[:, [0, 2, 1]].copy() + n
    n_in = -n_out

    # Find open boundary directed edges (edges occurring once)
    edge_counts: dict[tuple[int, int], list[tuple[int, int]]] = {}
    for tri in tris:
        for a, b in ((int(tri[0]), int(tri[1])), (int(tri[1]), int(tri[2])), (int(tri[2]), int(tri[0]))):
            key = (min(a, b), max(a, b))
            edge_counts.setdefault(key, []).append((a, b))

    boundary_edges = [dirs[0] for dirs in edge_counts.values() if len(dirs) == 1]

    # Build crisp 3D rim quads with outward edge normals & piping/trim UVs
    rim_pos_list = []
    rim_nrm_list = []
    rim_uv_list = []
    rim_j0_list = []
    rim_w0_list = []
    rim_tris_list = []
    base_v = 2 * n

    for idx_e, (a, b) in enumerate(boundary_edges):
        va_out, vb_out = p_out[a], p_out[b]
        va_in, vb_in = p_in[a], p_in[b]
        edge_vec = vb_out - va_out
        wall_vec = va_in - va_out
        en = np.cross(edge_vec, wall_vec)
        enl = np.linalg.norm(en)
        en = en / enl if enl > 1e-9 else n_out[a]

        k = base_v + 4 * idx_e
        rim_pos_list.extend([va_out, vb_out, vb_in, va_in])
        rim_nrm_list.extend([en, en, en, en])
        rim_uv_list.extend([
            [rim_uv[0], rim_uv[1]],
            [rim_uv[0] + 0.08, rim_uv[1]],
            [rim_uv[0] + 0.08, rim_uv[1] + 0.04],
            [rim_uv[0], rim_uv[1] + 0.04],
        ])
        rim_j0_list.extend([j0[a], j0[b], j0[b], j0[a]])
        rim_w0_list.extend([w0[a], w0[b], w0[b], w0[a]])
        rim_tris_list.append([k, k + 2, k + 1])
        rim_tris_list.append([k, k + 3, k + 2])

    if rim_pos_list:
        all_pos = np.vstack([p_out, p_in, np.asarray(rim_pos_list, dtype=np.float32)])
        all_nrm = np.vstack([n_out, n_in, np.asarray(rim_nrm_list, dtype=np.float32)])
        all_uv = np.vstack([uv, uv, np.asarray(rim_uv_list, dtype=np.float32)])
        all_j0 = np.vstack([j0, j0, np.asarray(rim_j0_list, dtype=np.uint16)])
        all_w0 = np.vstack([w0, w0, np.asarray(rim_w0_list, dtype=np.float32)])
        all_tris = np.vstack([tris, tris_in, np.asarray(rim_tris_list, dtype=np.uint32)])
    else:
        all_pos = np.vstack([p_out, p_in])
        all_nrm = np.vstack([n_out, n_in])
        all_uv = np.vstack([uv, uv])
        all_j0 = np.vstack([j0, j0])
        all_w0 = np.vstack([w0, w0])
        all_tris = np.vstack([tris, tris_in])

    return all_pos.astype(np.float32), all_nrm.astype(np.float32), all_uv.astype(np.float32), all_j0, all_w0, all_tris


# ---------------------------------------------------------------------------
# Sculpted 3D Ornaments: Satin Ribbon Bows & Metallic Clasps / Rings
# ---------------------------------------------------------------------------

def make_3d_box(
    center: np.ndarray,
    half_extents: tuple[float, float, float],
    uv_rect: tuple[float, float, float, float],
    joint_idx: int,
    tilt_rad: float = 0.0,
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    hx, hy, hz = half_extents
    c, s = math.cos(tilt_rad), math.sin(tilt_rad)
    rot = np.array([[c, -s, 0.0], [s, c, 0.0], [0.0, 0.0, 1.0]], dtype=np.float32)

    faces = [
        # (normal, 4 corners in local [-1,1]^3)
        ([0, 0, -1], [[-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1]]),
        ([0, 0, 1], [[1, -1, 1], [-1, -1, 1], [-1, 1, 1], [1, 1, 1]]),
        ([0, 1, 0], [[-1, 1, -1], [1, 1, -1], [1, 1, 1], [-1, 1, 1]]),
        ([0, -1, 0], [[-1, -1, 1], [1, -1, 1], [1, -1, -1], [-1, -1, -1]]),
        ([1, 0, 0], [[1, -1, -1], [1, -1, 1], [1, 1, 1], [1, 1, -1]]),
        ([-1, 0, 0], [[-1, -1, 1], [-1, -1, -1], [-1, 1, -1], [-1, 1, 1]]),
    ]
    u0, v0, u1, v1 = uv_rect
    pos_l, nrm_l, uv_l, tris_l = [], [], [], []
    for fi, (fn, corners) in enumerate(faces):
        base = fi * 4
        rn = rot @ np.array(fn, dtype=np.float32)
        for ci, cc in enumerate(corners):
            lp = np.array([cc[0] * hx, cc[1] * hy, cc[2] * hz], dtype=np.float32)
            pos_l.append(center + rot @ lp)
            nrm_l.append(rn)
        uv_l.extend([[u0, v0], [u1, v0], [u1, v1], [u0, v1]])
        tris_l.extend([[base, base + 1, base + 2], [base, base + 2, base + 3]])

    nv = len(pos_l)
    j0 = np.zeros((nv, 4), dtype=np.uint16)
    w0 = np.zeros((nv, 4), dtype=np.float32)
    j0[:, 0] = joint_idx
    w0[:, 0] = 1.0
    return (
        np.asarray(pos_l, dtype=np.float32),
        np.asarray(nrm_l, dtype=np.float32),
        np.asarray(uv_l, dtype=np.float32),
        j0,
        w0,
        np.asarray(tris_l, dtype=np.uint32),
    )


def build_3d_satin_bow(
    center: np.ndarray, scale: float, uv_rect: tuple[float, float, float, float], joint_idx: int
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """Build a multi-part 3D satin bow (center knot + left/right loops + 2 ribbon tails)."""
    parts = [
        # Center knot
        make_3d_box(center, (0.0038 * scale, 0.0036 * scale, 0.0028 * scale), uv_rect, joint_idx, 0.0),
        # Left & Right flared loops
        make_3d_box(center + np.array([-0.0085 * scale, 0.0012 * scale, 0.0005 * scale]), (0.0068 * scale, 0.0044 * scale, 0.0020 * scale), uv_rect, joint_idx, 0.22),
        make_3d_box(center + np.array([0.0085 * scale, 0.0012 * scale, 0.0005 * scale]), (0.0068 * scale, 0.0044 * scale, 0.0020 * scale), uv_rect, joint_idx, -0.22),
        # Left & Right hanging ribbon tails
        make_3d_box(center + np.array([-0.0048 * scale, -0.0085 * scale, 0.0004 * scale]), (0.0024 * scale, 0.0068 * scale, 0.0014 * scale), uv_rect, joint_idx, 0.34),
        make_3d_box(center + np.array([0.0048 * scale, -0.0085 * scale, 0.0004 * scale]), (0.0024 * scale, 0.0068 * scale, 0.0014 * scale), uv_rect, joint_idx, -0.34),
    ]
    return concat_skinned_parts(parts)


def concat_skinned_parts(parts: list) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    pos_l, nrm_l, uv_l, j0_l, w0_l, tris_l = [], [], [], [], [], []
    off = 0
    for p, n, u, j, w, t in parts:
        pos_l.append(p)
        nrm_l.append(n)
        uv_l.append(u)
        j0_l.append(j)
        w0_l.append(w)
        tris_l.append(t + off)
        off += len(p)
    return (
        np.vstack(pos_l).astype(np.float32),
        np.vstack(nrm_l).astype(np.float32),
        np.vstack(uv_l).astype(np.float32),
        np.vstack(j0_l).astype(np.uint16),
        np.vstack(w0_l).astype(np.float32),
        np.vstack(tris_l).astype(np.uint32),
    )


def filter_skin_joints(
    j0: np.ndarray, w0: np.ndarray, allowed_joint_indices: set[int], fallback_joint: int
) -> tuple[np.ndarray, np.ndarray]:
    """Ensure garment vertices only bind to anatomical body/bust joints (never stray skirt/hand joints)."""
    j_new = np.zeros_like(j0)
    w_new = np.zeros_like(w0)
    for i in range(len(j0)):
        kept = [(int(j0[i, k]), float(w0[i, k])) for k in range(4) if w0[i, k] > 1e-5 and int(j0[i, k]) in allowed_joint_indices]
        if not kept:
            j_new[i, 0] = fallback_joint
            w_new[i, 0] = 1.0
        else:
            s = sum(wt for _, wt in kept) or 1.0
            for k, (ji, wt) in enumerate(kept[:4]):
                j_new[i, k] = ji
                w_new[i, k] = wt / s
    return j_new, w_new


# ---------------------------------------------------------------------------
# 1. TRUE 3D BRA (`M_Ai_Bra_3D`)
# ---------------------------------------------------------------------------

def build_3d_bra(
    pos_all: np.ndarray,
    uv_all: np.ndarray,
    j0_all: np.ndarray,
    w0_all: np.ndarray,
    p0_tris: np.ndarray,
    joint_names: list[str],
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """Build complete 3D Gothic Lace Bra:
      - Left & Right sculpted 3D cups (`J_Sec_L_Bust1/2`, `J_Sec_R_Bust1/2`)
      - Center gore/bridge + 3D satin bow
      - Side wings + 100% continuous 3D back band + 3D silver hook-and-eye back clasp
      - Over-the-shoulder 3D straps (`front cup -> top of shoulder -> back band`) + 3D silver slider rings
      - Watertight 2.4mm outer/inner 3D shell + stitched 3D border rims!
    """
    # Select torso + shoulder triangles in Y=[1.125..1.355], |X|<=0.175
    tc = pos_all[p0_tris].mean(axis=1)
    mask = (tc[:, 1] >= 1.125) & (tc[:, 1] <= 1.355) & (np.abs(tc[:, 0]) <= 0.175)
    p, _, u, j, w, t = compact_submesh(pos_all, np.zeros_like(pos_all), uv_all, j0_all, w0_all, p0_tris[mask])

    allowed = {
        idx for idx, nm in enumerate(joint_names)
        if nm in {
            "J_Bip_C_Spine", "J_Bip_C_Chest", "J_Bip_C_UpperChest",
            "J_Sec_L_Bust1", "J_Sec_L_Bust2", "J_Sec_R_Bust1", "J_Sec_R_Bust2",
            "J_Bip_L_Shoulder", "J_Bip_R_Shoulder", "J_Bip_L_UpperArm", "J_Bip_R_UpperArm",
        }
    }
    chest_idx = joint_names.index("J_Bip_C_UpperChest")
    j, w = filter_skin_joints(j, w, allowed, chest_idx)

    # Weld UV seams and subdivide 2x for razor-smooth straps & sweetheart cup curves
    p, n, u, j, w, t = weld_coincident_vertices(p, np.zeros_like(p), u, j, w, t)
    p, n, u, j, w, t = subdivide_skinned_once(p, n, u, j, w, t)
    p, n, u, j, w, t = subdivide_skinned_once(p, n, u, j, w, t)

    # Analytical 3D Bra Signed Distance Field (in raw VRM0 coords: front is z < 0, back is z > 0)
    def bra_field(pts: np.ndarray) -> np.ndarray:
        x = pts[:, 0]
        ax = np.abs(x)
        y = pts[:, 1]
        z = pts[:, 2]

        # (A) Two sculpted sweetheart/balconette 3D cups (front z < -0.015)
        cup_dx = (ax - 0.052) / 0.050
        cup_dy = (y - 1.196) / 0.044
        theta = np.arctan2(y - 1.196, ax - 0.052)
        scallop = 0.012 * np.sin(18.0 * theta) * (y > 1.205)
        cup_r = 1.0 + scallop - np.sqrt(cup_dx * cup_dx + cup_dy * cup_dy + 1e-8)
        f_cups = np.minimum(cup_r * 0.045, -0.012 - z)

        # (B) Center gore / sternum bridge between the two cups (`|x| <= 0.026, y in [1.153..1.189], z < -0.03`)
        f_gore = np.minimum(
            np.minimum(0.026 - ax, -0.030 - z),
            np.minimum(y - 1.153, 1.189 - y),
        )

        # (C) Continuous 360° Underbust Side Wings + Complete Back Band!
        # Smoothly transitions from y=[1.152..1.184] under cups/sides to y=[1.158..1.190] across entire back!
        back_t = np.clip((z + 0.03) / 0.08, 0.0, 1.0)
        band_y_lo = 1.151 + 0.007 * back_t
        band_y_hi = 1.184 + 0.007 * back_t
        # Exclude deep front cup interior where cups already dominate, keep full 360° ring (`|x| <= 0.118`)!
        f_band = np.minimum(
            np.minimum(y - band_y_lo, band_y_hi - y),
            0.122 - ax,
        )

        # (D) Over-the-Shoulder 3D Straps (continuous from front cup top y=1.224 -> shoulder apex y=1.34 -> back band y=1.184!)
        # Strap X path tapers slightly inward toward back肩 (`0.058` front -> `0.064` shoulder top -> `0.053` back)
        strap_center_x = np.where(
            z < 0.0,
            0.057 + 0.007 * np.clip((y - 1.22) / 0.10, 0.0, 1.0),
            0.052 + 0.012 * np.clip((y - 1.18) / 0.14, 0.0, 1.0),
        )
        strap_half_w = 0.0078
        strap_y_min = np.where(z < 0.0, 1.222, 1.182)
        f_straps = np.minimum(
            strap_half_w - np.abs(ax - strap_center_x),
            y - strap_y_min,
        )

        return np.maximum(np.maximum(f_cups, f_gore), np.maximum(f_band, f_straps))

    bp, bn, bu, bj, bw, bt = slice_and_snap_isosurface(p, n, u, j, w, t, bra_field)

    # Dedicated UV parameterization on `Ai_Bra_3D.png`:
    #   v in [0.22..0.78]: rich floral obsidian lace (cups & side wings)
    #   v in [0.04..0.18]: crimson satin piping / straps / underwire / gore
    #   u in [0.84..0.98], v in [0.82..0.98]: brushed silver clasp & slider hardware
    bx, by, bz = bp[:, 0], bp[:, 1], bp[:, 2]
    abx = np.abs(bx)
    new_uv = np.zeros((len(bp), 2), dtype=np.float32)
    # Cylindrical azimuth around torso for clean distortion-free lace tiling!
    az = np.arctan2(bx, -bz) / math.pi  # [-1..1], 0 at center-front, +-1 at center-back
    new_uv[:, 0] = np.clip(0.5 + 0.42 * az, 0.04, 0.96)
    new_uv[:, 1] = np.clip(0.24 + (by - 1.15) * 2.6, 0.22, 0.76)

    # Identify structural relief zones for raised 3D thickness + satin/metallic UVs!
    is_strap = by > 1.236
    is_underwire = (bz < -0.02) & (by < 1.164)
    is_back_band_edge = (bz >= -0.02) & ((by < 1.164) | (by > 1.184))
    is_back_clasp = (bz > 0.025) & (abx < 0.015) & (by >= 1.155) & (by <= 1.192)
    is_gore = (bz < -0.04) & (abx < 0.016) & (by <= 1.190)

    satin_mask = is_strap | is_underwire | is_back_band_edge | is_gore
    new_uv[satin_mask, 1] = 0.11
    new_uv[is_back_clasp, 0] = 0.90
    new_uv[is_back_clasp, 1] = 0.90

    # Sculpted outer 3D thickness (`2.4mm` lace body, `3.4mm` straps/underwire/piping, `4.2mm` 3D back clasp!)
    d_out = np.full(len(bp), 0.0024, dtype=np.float32)
    d_out[satin_mask] = 0.0033
    d_out[is_back_clasp] = 0.0042

    shell = solidify_3d_shell(bp, bn, new_uv, bj, bw, bt, d_inner=0.0006, d_outer=d_out, rim_uv=(0.12, 0.10))

    # Add 3D Center Gore Crimson Satin Bow + 3D Center-Back Silver Hook-and-Eye Clasp + 2 Front Strap Silver Rings!
    gore_pts = bp[(np.abs(bx) < 0.012) & (bz < -0.04) & (by > 1.168) & (by < 1.188)]
    gore_z = float(gore_pts[:, 2].min()) if len(gore_pts) else -0.098
    bow = build_3d_satin_bow(
        np.array([0.0, 1.178, gore_z - 0.0042], dtype=np.float32),
        scale=1.0,
        uv_rect=(0.06, 0.06, 0.24, 0.16),
        joint_idx=chest_idx,
    )

    back_pts = bp[(np.abs(bx) < 0.014) & (bz > 0.02)]
    back_z = float(back_pts[:, 2].max()) if len(back_pts) else 0.048
    clasp_l = make_3d_box(
        np.array([-0.0045, 1.174, back_z + 0.0038], dtype=np.float32),
        (0.0038, 0.0135, 0.0018),
        (0.85, 0.85, 0.97, 0.97),
        chest_idx,
    )
    clasp_r = make_3d_box(
        np.array([0.0045, 1.174, back_z + 0.0038], dtype=np.float32),
        (0.0038, 0.0135, 0.0018),
        (0.85, 0.85, 0.97, 0.97),
        chest_idx,
    )

    extras = [shell, bow, clasp_l, clasp_r]
    for sgn in (-1.0, 1.0):
        ring_pts = bp[(bx * sgn > 0.046) & (bx * sgn < 0.070) & (bz < -0.02) & (by > 1.248) & (by < 1.268)]
        if len(ring_pts):
            rc = ring_pts.mean(axis=0) + np.array([0.0, 0.0, -0.0035], dtype=np.float32)
            extras.append(make_3d_box(rc, (0.0085, 0.0028, 0.0018), (0.85, 0.85, 0.97, 0.97), chest_idx))

    return concat_skinned_parts(extras)


# ---------------------------------------------------------------------------
# 2. TRUE 3D PANTIES (`M_Ai_Panties_3D`)
# ---------------------------------------------------------------------------

def build_3d_panties(
    pos_all: np.ndarray,
    uv_all: np.ndarray,
    j0_all: np.ndarray,
    w0_all: np.ndarray,
    p0_tris: np.ndarray,
    joint_names: list[str],
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """Build complete 3D Gothic Lace Panties:
      - 360° raised 3D elastic waistband + center-front 3D satin bow
      - Contoured front V-panel + side hip bands + gusset + complete 3D glute back panel
      - Watertight 2.1mm outer/inner 3D shell + scalloped leg-opening piping!
    """
    tc = pos_all[p0_tris].mean(axis=1)
    mask = (tc[:, 1] >= 0.800) & (tc[:, 1] <= 0.945) & (np.abs(tc[:, 0]) <= 0.175)
    p, _, u, j, w, t = compact_submesh(pos_all, np.zeros_like(pos_all), uv_all, j0_all, w0_all, p0_tris[mask])

    allowed = {
        idx for idx, nm in enumerate(joint_names)
        if nm in {"J_Bip_C_Hips", "J_Bip_C_Spine", "J_Bip_L_UpperLeg", "J_Bip_R_UpperLeg"}
    }
    hips_idx = joint_names.index("J_Bip_C_Hips")
    j, w = filter_skin_joints(j, w, allowed, hips_idx)

    p, n, u, j, w, t = weld_coincident_vertices(p, np.zeros_like(p), u, j, w, t)
    p, n, u, j, w, t = subdivide_skinned_once(p, n, u, j, w, t)
    p, n, u, j, w, t = subdivide_skinned_once(p, n, u, j, w, t)

    def panties_field(pts: np.ndarray) -> np.ndarray:
        x = pts[:, 0]
        ax = np.abs(x)
        y = pts[:, 1]
        z = pts[:, 2]

        # Waistband top curve: gentle V-dip at center-front (`0.902`), classic hip/back rise (`0.918`)
        front_w = np.clip((-z) / 0.07, 0.0, 1.0)
        y_top = 0.917 - 0.015 * front_w * np.exp(-((x / 0.065) ** 2))

        # Anatomical leg-opening arch from gusset (`y=0.816, |x|<=0.028`) up to side hip wings (`y=0.888, |x|>=0.155`)
        # Back panel (`z > 0`) provides fuller sculpted glute coverage than front V-panel!
        back_w = np.clip((z + 0.02) / 0.07, 0.0, 1.0)
        slope = 1.62 * (1.0 - back_w) + 1.85 * back_w
        curve = 0.815 + np.maximum(0.0, (ax - 0.027) / slope) ** 0.92 * 0.95
        # Side hip band (`y >= 0.886`) stays continuous around outer hips (`|x| > 0.12`)
        y_bot = np.minimum(curve, 0.886)

        return np.minimum(y_top - y, y - y_bot)

    pp, pn, pu, pj, pw, pt = slice_and_snap_isosurface(p, n, u, j, w, t, panties_field)

    px, py, pz = pp[:, 0], pp[:, 1], pp[:, 2]
    new_uv = np.zeros((len(pp), 2), dtype=np.float32)
    az = np.arctan2(px, -pz) / math.pi
    new_uv[:, 0] = np.clip(0.5 + 0.42 * az, 0.04, 0.96)
    new_uv[:, 1] = np.clip(0.24 + (py - 0.815) * 4.8, 0.22, 0.76)

    front_w = np.clip((-pz) / 0.07, 0.0, 1.0)
    y_top_v = 0.917 - 0.015 * front_w * np.exp(-((px / 0.065) ** 2))
    is_waistband = py > (y_top_v - 0.013)
    new_uv[is_waistband, 1] = 0.11

    d_out = np.full(len(pp), 0.0021, dtype=np.float32)
    d_out[is_waistband] = 0.0031

    shell = solidify_3d_shell(pp, pn, new_uv, pj, pw, pt, d_inner=0.0005, d_outer=d_out, rim_uv=(0.12, 0.10))

    front_pts = pp[(np.abs(px) < 0.015) & (pz < -0.04) & (py > 0.888)]
    front_z = float(front_pts[:, 2].min()) if len(front_pts) else -0.088
    bow = build_3d_satin_bow(
        np.array([0.0, 0.898, front_z - 0.0038], dtype=np.float32),
        scale=0.92,
        uv_rect=(0.06, 0.06, 0.24, 0.16),
        joint_idx=hips_idx,
    )
    return concat_skinned_parts([shell, bow])


# ---------------------------------------------------------------------------
# 3. TRUE 3D THIGH-HIGH STOCKINGS (`M_Ai_Stockings_3D`)
# ---------------------------------------------------------------------------

def build_3d_stockings(
    pos_all: np.ndarray,
    uv_all: np.ndarray,
    j0_all: np.ndarray,
    w0_all: np.ndarray,
    p0_tris: np.ndarray,
    p1_tris: np.ndarray,
    joint_names: list[str],
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """Build 3D Sheer Obsidian Thigh-High Stockings with raised scalloped 3D lace top cuffs."""
    leg_tris = np.vstack([
        p0_tris[pos_all[p0_tris].mean(axis=1)[:, 1] <= 0.690],
        p1_tris,
    ])
    p, _, u, j, w, t = compact_submesh(pos_all, np.zeros_like(pos_all), uv_all, j0_all, w0_all, leg_tris)

    allowed = {
        idx for idx, nm in enumerate(joint_names)
        if any(k in nm for k in ("Hips", "UpperLeg", "LowerLeg", "Foot", "Toe"))
    }
    hips_idx = joint_names.index("J_Bip_C_Hips")
    j, w = filter_skin_joints(j, w, allowed, hips_idx)

    p, n, u, j, w, t = weld_coincident_vertices(p, np.zeros_like(p), u, j, w, t)
    # Subdivide the upper thigh cuff region (`Y > 0.56`) so scalloped lace cuff is crisp in 3D!
    tc = p[t].mean(axis=1)
    hi_mask = tc[:, 1] > 0.54
    p_lo, n_lo, u_lo, j_lo, w_lo, t_lo = compact_submesh(p, n, u, j, w, t[~hi_mask])
    p_hi, n_hi, u_hi, j_hi, w_hi, t_hi = compact_submesh(p, n, u, j, w, t[hi_mask])
    p_hi, n_hi, u_hi, j_hi, w_hi, t_hi = subdivide_skinned_once(p_hi, n_hi, u_hi, j_hi, w_hi, t_hi)

    def cuff_field(pts: np.ndarray) -> np.ndarray:
        lx = np.abs(pts[:, 0]) - 0.075
        az = np.arctan2(lx, pts[:, 2])
        scallop = 0.0035 * np.sin(14.0 * az)
        return (0.662 + scallop) - pts[:, 1]

    p_hi, n_hi, u_hi, j_hi, w_hi, t_hi = slice_and_snap_isosurface(p_hi, n_hi, u_hi, j_hi, w_hi, t_hi, cuff_field)

    sp, sn, su, sj, sw, st = concat_skinned_parts([
        (p_lo, n_lo, u_lo, j_lo, w_lo, t_lo),
        (p_hi, n_hi, u_hi, j_hi, w_hi, t_hi),
    ])
    sp, sn, su, sj, sw, st = weld_coincident_vertices(sp, sn, su, sj, sw, st)

    # UV layout: v in [0.22..0.74] sheer nylon leg, v in [0.76..0.96] scalloped lace top welt!
    sy = sp[:, 1]
    sx = np.abs(sp[:, 0]) - 0.075
    az = np.arctan2(sx, sp[:, 2]) / math.pi
    new_uv = np.zeros((len(sp), 2), dtype=np.float32)
    new_uv[:, 0] = np.clip(0.5 + 0.45 * az, 0.03, 0.97)
    is_lace_top = sy >= 0.618
    new_uv[~is_lace_top, 1] = np.clip(0.24 + (sy[~is_lace_top] / 0.618) * 0.48, 0.24, 0.72)
    new_uv[is_lace_top, 1] = np.clip(0.76 + ((sy[is_lace_top] - 0.618) / 0.048) * 0.19, 0.76, 0.96)

    d_out = np.where(is_lace_top, 0.0025, 0.0014).astype(np.float32)
    return solidify_3d_shell(sp, sn, new_uv, sj, sw, st, d_inner=0.0004, d_outer=d_out, rim_uv=(0.12, 0.10))


# ---------------------------------------------------------------------------
# 4. TRUE 3D GARTER BELT & SILVER CLIPS (`M_Ai_Garters_3D`)
# ---------------------------------------------------------------------------

def build_3d_garters(
    pos_all: np.ndarray,
    uv_all: np.ndarray,
    j0_all: np.ndarray,
    w0_all: np.ndarray,
    p0_tris: np.ndarray,
    joint_names: list[str],
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """Build 360° High-Hip 3D Satin Garter Belt (`Y=0.934..0.956m`) + 4 Conformal 3D Straps + 4 Silver Clips."""
    tc = pos_all[p0_tris].mean(axis=1)
    mask = (tc[:, 1] >= 0.645) & (tc[:, 1] <= 0.972) & (np.abs(tc[:, 0]) <= 0.175)
    p, _, u, j, w, t = compact_submesh(pos_all, np.zeros_like(pos_all), uv_all, j0_all, w0_all, p0_tris[mask])

    allowed = {
        idx for idx, nm in enumerate(joint_names)
        if nm in {"J_Bip_C_Hips", "J_Bip_C_Spine", "J_Bip_L_UpperLeg", "J_Bip_R_UpperLeg"}
    }
    hips_idx = joint_names.index("J_Bip_C_Hips")
    l_leg_idx = joint_names.index("J_Bip_L_UpperLeg")
    r_leg_idx = joint_names.index("J_Bip_R_UpperLeg")
    j, w = filter_skin_joints(j, w, allowed, hips_idx)

    p, n, u, j, w, t = weld_coincident_vertices(p, np.zeros_like(p), u, j, w, t)
    p, n, u, j, w, t = subdivide_skinned_once(p, n, u, j, w, t)
    p, n, u, j, w, t = subdivide_skinned_once(p, n, u, j, w, t)

    def garter_field(pts: np.ndarray) -> np.ndarray:
        x = pts[:, 0]
        ax = np.abs(x)
        y = pts[:, 1]
        z = pts[:, 2]

        # 360° high-hip satin garter belt (`0.935..0.955` with gentle V-dip to `0.924` at center front)
        front_w = np.clip((-z) / 0.07, 0.0, 1.0)
        belt_lo = 0.934 - 0.010 * front_w * np.exp(-((x / 0.06) ** 2))
        belt_hi = belt_lo + 0.020
        f_belt = np.minimum(y - belt_lo, belt_hi - y)

        # 4 vertical garter straps (`front L/R` z < -0.02, `back L/R` z > 0.02) running from belt (`0.938`) to stocking cuff (`0.658`)!
        strap_x = 0.074 + 0.012 * np.clip((y - 0.66) / 0.28, 0.0, 1.0)
        f_straps = np.minimum(
            np.minimum(0.0085 - np.abs(ax - strap_x), np.abs(z) - 0.022),
            np.minimum(y - 0.656, 0.942 - y),
        )
        return np.maximum(f_belt, f_straps)

    gp, gn, gu, gj, gw, gt = slice_and_snap_isosurface(p, n, u, j, w, t, garter_field)
    new_uv = np.full((len(gp), 2), 0.12, dtype=np.float32)

    shell = solidify_3d_shell(gp, gn, new_uv, gj, gw, gt, d_inner=0.0012, d_outer=0.0033, rim_uv=(0.12, 0.10))

    parts = [shell]
    # Add 4 sculpted 3D silver garter clasps right where the 4 straps meet the stocking cuffs (`Y ~ 0.662`)!
    gx, gy, gz = gp[:, 0], gp[:, 1], gp[:, 2]
    for sgn_x, leg_j in ((-1.0, l_leg_idx), (1.0, r_leg_idx)):
        for sgn_z in (-1.0, 1.0):
            c_pts = gp[(gx * sgn_x > 0.05) & (gz * sgn_z > 0.02) & (gy >= 0.655) & (gy <= 0.675)]
            if len(c_pts):
                cc = c_pts.mean(axis=0) + np.array([0.0, 0.0, sgn_z * 0.0036], dtype=np.float32)
                parts.append(make_3d_box(cc, (0.0075, 0.0105, 0.0022), (0.85, 0.85, 0.97, 0.97), leg_j))

    return concat_skinned_parts(parts)


# ---------------------------------------------------------------------------
# 5. RETARGETED CC0 `Victoria_Rubin.vrm` JACKET, SLEEVES & BOOTS
# ---------------------------------------------------------------------------

def extract_victoria_modules(
    vic_gltf: dict,
    vic_bin: bytes,
    canon_gltf: dict,
    canon_skin_joints: list[str],
    sleeve_joint_indices: dict[str, int],
) -> dict[str, tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray]]:
    """Extract & retarget CC0 `Victoria_Rubin.vrm` into 3 independent modular 3D garments:
      - `jacket`: Cropped Gothic Bolero Jacket (`|X| < 0.225, Y >= 1.078m`, expanded +4.0mm over vest/bra)
      - `sleeves`: Long Flared Gothic Sleeves & Cuffs (`|X| >= 0.205m`, with `LowerSleeve`/`TipSleeve` physics)
      - `boots`: Gothic Lace-Up Ankle Heels/Boots (`Prim[5]`)
    """
    vbody = vic_gltf["meshes"][1]
    vskin = [vic_gltf["skins"][n["skin"]] for n in vic_gltf["nodes"] if n.get("mesh") == 1][0]
    vjoints = [vic_gltf["nodes"][ji]["name"] for ji in vskin["joints"]]

    canon_j_map = {nm: idx for idx, nm in enumerate(canon_skin_joints)}
    canon_j_map.update(sleeve_joint_indices)

    p4 = vbody["primitives"][4]
    pos_all = read_accessor(vic_gltf, vic_bin, p4["attributes"]["POSITION"])
    nrm_all = read_accessor(vic_gltf, vic_bin, p4["attributes"]["NORMAL"])
    uv_all = read_accessor(vic_gltf, vic_bin, p4["attributes"]["TEXCOORD_0"])
    vj0_all = read_accessor(vic_gltf, vic_bin, p4["attributes"]["JOINTS_0"])
    vw0_all = read_accessor(vic_gltf, vic_bin, p4["attributes"]["WEIGHTS_0"])

    def remap_joints(vj: np.ndarray, vw: np.ndarray, fallback_name: str) -> tuple[np.ndarray, np.ndarray]:
        fb = canon_j_map[fallback_name]
        cj = np.zeros_like(vj, dtype=np.uint16)
        cw = np.zeros_like(vw, dtype=np.float32)
        for i in range(len(vj)):
            acc: dict[int, float] = {}
            for k in range(4):
                wt = float(vw[i, k])
                if wt <= 1e-5:
                    continue
                vname = vjoints[int(vj[i, k])]
                if "Skirt" in vname:
                    target = canon_j_map["J_Bip_C_Spine"]
                else:
                    target = canon_j_map.get(vname, fb)
                acc[target] = acc.get(target, 0.0) + wt
            if not acc:
                cj[i, 0] = fb
                cw[i, 0] = 1.0
            else:
                top = sorted(acc.items(), key=lambda kv: -kv[1])[:4]
                s = sum(v for _, v in top) or 1.0
                for k, (ji, wt) in enumerate(top):
                    cj[i, k] = ji
                    cw[i, k] = wt / s
        return cj, cw

    # --- Coat (`Prim[4]`) shifted by exact upper-body skeleton delta `[0, -0.0775, +0.001]` ---
    idx4 = read_accessor(vic_gltf, vic_bin, p4["indices"]).reshape(-1, 3)
    cp, cn, cu, vj4, vw4, ct4 = compact_submesh(pos_all, nrm_all, uv_all, vj0_all, vw0_all, idx4)
    cp[:, 1] -= 0.0775
    cp[:, 2] += 0.0010
    cj4, cw4 = remap_joints(vj4, vw4, "J_Bip_C_UpperChest")
    smooth_n4 = merge_topological_seams_and_normals(cp, ct4)

    # Expand torso outward +9.5mm so Jacket layers cleanly OVER `Tops_01_CLOTH` (vest) AND over `M_Ai_Bra_3D`!
    torso_w = np.clip((0.23 - np.abs(cp[:, 0])) / 0.06, 0.0, 1.0)[:, None]
    cp_exp = cp + smooth_n4 * (0.0095 * torso_w + 0.0022 * (1.0 - torso_w))

    tc4 = cp_exp[ct4].mean(axis=1)
    # (A) Cropped Gothic Bolero Jacket (`|X| < 0.215` & `Y >= 1.085`)
    j_mask = (np.abs(tc4[:, 0]) < 0.215) & (tc4[:, 1] >= 1.085)
    jp, jn, ju, jj, jw, jt = compact_submesh(cp_exp, cn, cu, cj4, cw4, ct4[j_mask])
    jp[:, 1] = np.maximum(jp[:, 1], 1.080)
    jn = merge_topological_seams_and_normals(jp, jt)
    jacket_shell = solidify_3d_shell(jp, jn, ju, jj, jw, jt, d_inner=-0.0014, d_outer=0.0005, rim_uv=(0.12, 0.12))

    # (B) Long Flared Gothic Sleeves & Cuffs (`|X| >= 0.195` AND `Y >= 1.15` — excludes lower coat-tails!)
    s_mask = (np.abs(tc4[:, 0]) >= 0.195) & (tc4[:, 1] >= 1.150)
    sp, sn, su, sj, sw, st = compact_submesh(cp_exp, cn, cu, cj4, cw4, ct4[s_mask])
    sn = merge_topological_seams_and_normals(sp, st)
    sleeves_shell = solidify_3d_shell(sp, sn, su, sj, sw, st, d_inner=-0.0012, d_outer=0.0004, rim_uv=(0.12, 0.12))

    # --- Boots (`Prim[5]`) retargeted by ankle delta (`-0.039m` tapering to `0` at sole `y=0` so sole stays flush on floor!) ---
    p5 = vbody["primitives"][5]
    idx5 = read_accessor(vic_gltf, vic_bin, p5["indices"]).reshape(-1, 3)
    bp, bn, bu, vj5, vw5, bt5 = compact_submesh(pos_all, nrm_all, uv_all, vj0_all, vw0_all, idx5)
    t_sole = np.clip(bp[:, 1] / 0.144, 0.0, 1.0)
    bp[:, 1] = np.maximum(0.0, bp[:, 1] - 0.0385 * t_sole)
    bp[:, 2] -= 0.0035 * t_sole
    bn_s = merge_topological_seams_and_normals(bp, bt5)
    bp = bp + bn_s * 0.0018  # +1.8mm clearance over stockings & feet!
    cj5, cw5 = remap_joints(vj5, vw5, "J_Bip_L_Foot")

    return {
        "jacket": jacket_shell,
        "sleeves": sleeves_shell,
        "boots": (bp.astype(np.float32), bn.astype(np.float32), bu.astype(np.float32), cj5, cw5, bt5),
    }


# ---------------------------------------------------------------------------
# Bespoke 1024x1024 Lace, Satin & Metallic Garment Texture Generators
# ---------------------------------------------------------------------------

def generate_gothic_lace_garment_texture(
    size: int = 1024,
    lace_rgb: tuple[int, int, int] = (24, 15, 28),
    satin_rgb: tuple[int, int, int] = (142, 22, 54),
    metal_rgb: tuple[int, int, int] = (218, 220, 232),
) -> Image.Image:
    """Synthesize a crisp 1024x1024 procedural woven floral lace + crimson satin trim + silver clasp atlas."""
    yy, xx = np.mgrid[0:size, 0:size].astype(np.float32) / float(size)
    # Note: glTF UV v=0 is top of image (`yy=0`), v=1 is bottom (`yy=1`)
    arr = np.zeros((size, size, 4), dtype=np.uint8)
    arr[:, :, 3] = 255

    # 1. Base woven floral Chantilly lace (`yy in [0.20..0.98]`)
    u_freq = xx * 28.0 * math.pi
    v_freq = yy * 28.0 * math.pi
    rosette = 0.5 + 0.5 * np.cos(u_freq) * np.cos(v_freq)
    diag_mesh = 0.5 + 0.5 * np.sin((xx + yy) * 90.0 * math.pi) * np.sin((xx - yy) * 90.0 * math.pi)
    scroll = 0.5 + 0.5 * np.sin(u_freq * 0.5 + 1.4 * np.sin(v_freq))
    weave = np.clip(0.38 * diag_mesh + 0.42 * (rosette ** 2.2) + 0.35 * (scroll ** 3.0), 0.0, 1.0)

    # Warm porcelain skin-backed sheer peek-through inside fine lace eyelets (keeps 100% solid 3D shell while reading as intricate lace!)
    lining_rgb = np.array([62, 42, 56], dtype=np.float32)
    thread_rgb = np.array(lace_rgb, dtype=np.float32)
    hi_thread = np.minimum(255.0, thread_rgb * 1.85 + np.array([28, 12, 24], dtype=np.float32))

    lace_col = lining_rgb[None, None, :] * (1.0 - weave[:, :, None]) + thread_rgb[None, None, :] * weave[:, :, None]
    emb = (rosette ** 5.0)[:, :, None]
    lace_col = lace_col * (1.0 - 0.55 * emb) + hi_thread[None, None, :] * (0.55 * emb)
    arr[:, :, :3] = np.clip(lace_col, 0, 255).astype(np.uint8)

    # 2. Crimson/Burgundy sheen satin band (`yy in [0.00..0.20]`) for straps, waistbands, underwires, bows & rims!
    satin_band = yy <= 0.20
    sheen = 0.78 + 0.28 * np.sin(yy * 40.0 * math.pi) + 0.14 * np.cos(xx * 12.0 * math.pi)
    stitch = (np.abs(np.sin(xx * 140.0 * math.pi)) > 0.86) & ((np.abs(yy - 0.04) < 0.006) | (np.abs(yy - 0.17) < 0.006))
    s_col = np.clip(np.array(satin_rgb, dtype=np.float32)[None, None, :] * sheen[:, :, None], 0, 255)
    s_col[stitch] = np.array([215, 72, 108], dtype=np.float32)
    arr[satin_band, :3] = s_col[satin_band].astype(np.uint8)

    # 3. Scalloped floral lace top cuff band (`yy in [0.75..0.98]`) for stockings
    cuff_band = (yy >= 0.75) & ~((xx >= 0.80) & (yy >= 0.80))
    border_emb = (np.abs(yy - 0.77) < 0.012) | (np.abs(yy - 0.94) < 0.012)
    cuff_col = arr[:, :, :3].astype(np.float32)
    cuff_col[cuff_band & border_emb] = np.array(satin_rgb, dtype=np.float32) * 1.15
    arr[:, :, :3] = np.clip(cuff_col, 0, 255).astype(np.uint8)

    # 4. Brushed silver clasp / garter clip / slider hardware quadrant (`xx >= 0.82, yy >= 0.82`)
    hw_mask = (xx >= 0.82) & (yy >= 0.82)
    spec = 0.82 + 0.22 * np.cos((xx - yy) * 60.0 * math.pi)
    m_col = np.clip(np.array(metal_rgb, dtype=np.float32)[None, None, :] * spec[:, :, None], 0, 255)
    arr[hw_mask, :3] = m_col[hw_mask].astype(np.uint8)

    return Image.fromarray(arr, "RGBA")


def recolor_victoria_gothic_coat(im: Image.Image) -> Image.Image:
    """Recolor CC0 `Victoria_Rubin` coat/sleeve texture into Аи's obsidian-plum tailored wool with crimson lining & silver buttons."""
    arr = np.asarray(im.convert("RGBA"), dtype=np.float32)
    rgb = arr[:, :, :3] / 255.0
    lum = 0.299 * rgb[:, :, 0] + 0.587 * rgb[:, :, 1] + 0.114 * rgb[:, :, 2]
    sat = np.max(rgb, axis=2) - np.min(rgb, axis=2)

    dark = np.array([0.065, 0.048, 0.082], dtype=np.float32)[None, None, :]
    mid = np.array([0.165, 0.095, 0.155], dtype=np.float32)[None, None, :]
    crimson = np.array([0.58, 0.10, 0.24], dtype=np.float32)[None, None, :]
    silver = np.array([0.84, 0.85, 0.90], dtype=np.float32)[None, None, :]

    t = np.clip(lum * 1.35, 0.0, 1.0)[:, :, None]
    out = dark * (1.0 - t) + mid * t
    accent_w = np.clip((sat - 0.18) / 0.35, 0.0, 1.0)[:, :, None]
    out = out * (1.0 - accent_w) + crimson * (0.45 + 0.65 * t) * accent_w
    metal_w = np.clip((lum - 0.72) / 0.22, 0.0, 1.0)[:, :, None] * (1.0 - accent_w)
    out = out * (1.0 - metal_w) + silver * metal_w

    arr[:, :, :3] = np.clip(np.round(out * 255.0), 0, 255)
    return Image.fromarray(arr.astype(np.uint8), "RGBA")


def export_standalone_garment_glb(
    out_path: Path,
    mesh_name: str,
    mat_name: str,
    tex_im: Image.Image,
    geom: tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray],
) -> None:
    """Save each custom 3D garment as a standalone inspectable GLB2.0 file in `preview/assets/vrm/garments/`."""
    pos, nrm, uv, _, _, tris = geom
    buf = io.BytesIO()
    tex_im.resize((512, 512), Image.Resampling.LANCZOS).save(buf, format="PNG", optimize=True)
    png_b = buf.getvalue()

    bin_chunks = bytearray()
    bvs = []
    accs = []

    def add_acc(arr: np.ndarray, ctype: int, atype: str, target: int | None):
        raw = arr.tobytes()
        while len(bin_chunks) % 4 != 0:
            bin_chunks.append(0)
        off = len(bin_chunks)
        bin_chunks.extend(raw)
        bv_i = len(bvs)
        bv_d = {"buffer": 0, "byteOffset": off, "byteLength": len(raw)}
        if target is not None:
            bv_d["target"] = target
        bvs.append(bv_d)
        acc_d = {"bufferView": bv_i, "componentType": ctype, "count": len(arr), "type": atype}
        if atype == "VEC3" and ctype == 5126:
            acc_d["min"] = arr.min(axis=0).tolist()
            acc_d["max"] = arr.max(axis=0).tolist()
        accs.append(acc_d)
        return len(accs) - 1

    i_pos = add_acc(pos.astype(np.float32), 5126, "VEC3", 34962)
    i_nrm = add_acc(nrm.astype(np.float32), 5126, "VEC3", 34962)
    i_uv = add_acc(uv.astype(np.float32), 5126, "VEC2", 34962)
    i_idx = add_acc(tris.reshape(-1).astype(np.uint32), 5125, "SCALAR", 34963)

    while len(bin_chunks) % 4 != 0:
        bin_chunks.append(0)
    img_off = len(bin_chunks)
    bin_chunks.extend(png_b)
    img_bv = len(bvs)
    bvs.append({"buffer": 0, "byteOffset": img_off, "byteLength": len(png_b)})

    gltf = {
        "asset": {"version": "2.0", "generator": "Ai-3D-Garment-Sculptor-v11.0"},
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": [{"name": mesh_name, "mesh": 0}],
        "meshes": [{
            "name": mesh_name,
            "primitives": [{
                "attributes": {"POSITION": i_pos, "NORMAL": i_nrm, "TEXCOORD_0": i_uv},
                "indices": i_idx,
                "material": 0,
            }],
        }],
        "materials": [{
            "name": mat_name,
            "doubleSided": True,
            "pbrMetallicRoughness": {
                "baseColorTexture": {"index": 0},
                "metallicFactor": 0.05,
                "roughnessFactor": 0.82,
            },
        }],
        "textures": [{"source": 0}],
        "images": [{"name": mat_name, "mimeType": "image/png", "bufferView": img_bv}],
        "bufferViews": bvs,
        "accessors": accs,
        "buffers": [{"byteLength": len(bin_chunks)}],
    }

    jb = json.dumps(gltf, separators=(",", ":")).encode("utf-8")
    while len(jb) % 4 != 0:
        jb += b" "
    while len(bin_chunks) % 4 != 0:
        bin_chunks.append(0)
    total = 12 + 8 + len(jb) + 8 + len(bin_chunks)
    out = bytearray()
    out += struct.pack("<4sII", b"glTF", 2, total)
    out += struct.pack("<I4s", len(jb), b"JSON") + jb
    out += struct.pack("<I4s", len(bin_chunks), b"BIN\x00") + bin_chunks
    out_path.write_bytes(bytes(out))
