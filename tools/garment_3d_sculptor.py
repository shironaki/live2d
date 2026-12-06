#!/usr/bin/env python3
"""Canonical Аи (`Ai`) 3D Body Sculptor (`Female Base Mesh`) & Watertight Gothic-Rock Garment Engine v12.0.

Builds 100% watertight, manifold, solid (`OPAQUE`) 3D SkinnedMesh garments matching
`artwork/source/ai_character_sheet.png` & `artwork/source/ai_fullbody_concept.png`:
  1. `Female Base Mesh` Hourglass Body Morph (fuller natural bust & cleavage, narrow waist, navel, curved hips/glutes)
  2. `M_Ai_CropTop_3D`   — Off-shoulder crimson ribbed knit crop top (bare shoulders + bare midriff/navel)
  3. `M_Ai_Jacket_3D`    — Open off-the-shoulder glossy black leather biker jacket (lapels, studs, zippers, creased sleeves)
  4. `M_Ai_BeltChain_3D` — Studded black leather eyelet belt + silver buckle + hanging 3D silver chain & heart charm
  5. `M_Ai_Choker_3D`    — Black leather neck choker + 3D metallic silver O-ring
  6. `M_Ai_Stockings_3D` — Sheer black nylon thigh-high stockings with realistic warm skin translucency & black welt
  7. `M_Ai_Garters_3D`   — Signature right-thigh leather garter band + double vertical straps & silver buckles
  8. `M_Ai_Boots_3D`     — Tall glossy black chunky platform lace-up combat boots with 3 silver buckle straps
  9. `M_Ai_Bra_3D` & `M_Ai_Panties_3D` — Flush black silk & floral lace sweetheart demi-bra & bikini brief
 10. `M_Ai_Sleeves_3D`   — Detachable gothic leather/lace arm warmers (100% solid, zero alpha holes)
"""

from __future__ import annotations

import io
import json
import math
import struct
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from scipy.spatial import cKDTree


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


def merge_topological_seams_and_normals(pos: np.ndarray, tris: np.ndarray) -> np.ndarray:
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
    j_a: np.ndarray, w_a: np.ndarray, j_b: np.ndarray, w_b: np.ndarray, t: np.ndarray | float = 0.5
) -> tuple[np.ndarray, np.ndarray]:
    n = len(j_a)
    t_arr = np.full(n, float(t), dtype=np.float32) if np.ndim(t) == 0 else np.asarray(t, dtype=np.float32)
    j_out = np.zeros((n, 4), dtype=np.uint16)
    w_out = np.zeros((n, 4), dtype=np.float32)
    for i in range(n):
        tb = float(t_arr[i])
        ta = 1.0 - tb
        acc: dict[int, float] = {}
        for k in range(4):
            if w_a[i, k] > 1e-6:
                ji = int(j_a[i, k])
                acc[ji] = acc.get(ji, 0.0) + ta * float(w_a[i, k])
            if w_b[i, k] > 1e-6:
                ji = int(j_b[i, k])
                acc[ji] = acc.get(ji, 0.0) + tb * float(w_b[i, k])
        top = sorted(acc.items(), key=lambda kv: -kv[1])[:4]
        s = sum(v for _, v in top) or 1.0
        for k, (ji, wt) in enumerate(top):
            j_out[i, k] = ji
            w_out[i, k] = wt / s
    return j_out, w_out


def closest_point_on_triangles_batch(
    pts: np.ndarray, a: np.ndarray, b: np.ndarray, c: np.ndarray
) -> tuple[np.ndarray, np.ndarray]:
    ab = b - a
    ac = c - a
    ap = pts - a
    d1 = np.sum(ab * ap, axis=-1)
    d2 = np.sum(ac * ap, axis=-1)
    bp = pts - b
    d3 = np.sum(ab * bp, axis=-1)
    d4 = np.sum(ac * bp, axis=-1)
    cp = pts - c
    d5 = np.sum(ab * cp, axis=-1)
    d6 = np.sum(ac * cp, axis=-1)

    vc = d1 * d4 - d3 * d2
    vb = d5 * d2 - d1 * d6
    va = d3 * d6 - d5 * d4

    denom = 1.0 / np.maximum(va + vb + vc, 1e-12)
    v_face = vb * denom
    w_face = vc * denom
    u_face = 1.0 - v_face - w_face

    m_a = (d1 <= 0.0) & (d2 <= 0.0)
    m_b = (d3 >= 0.0) & (d4 <= d3)
    m_c = (d6 >= 0.0) & (d5 <= d6)
    m_ab = (vc <= 0.0) & (d1 >= 0.0) & (d3 <= 0.0)
    m_ac = (vb <= 0.0) & (d2 >= 0.0) & (d6 <= 0.0)
    m_bc = (va <= 0.0) & ((d4 - d3) >= 0.0) & ((d5 - d6) >= 0.0)

    u, v, w = u_face.copy(), v_face.copy(), w_face.copy()
    u[m_a], v[m_a], w[m_a] = 1.0, 0.0, 0.0
    u[m_b], v[m_b], w[m_b] = 0.0, 1.0, 0.0
    u[m_c], v[m_c], w[m_c] = 0.0, 0.0, 1.0

    v_ab = np.clip(d1 / np.maximum(d1 - d3, 1e-12), 0.0, 1.0)
    u[m_ab], v[m_ab], w[m_ab] = 1.0 - v_ab[m_ab], v_ab[m_ab], 0.0

    w_ac = np.clip(d2 / np.maximum(d2 - d6, 1e-12), 0.0, 1.0)
    u[m_ac], v[m_ac], w[m_ac] = 1.0 - w_ac[m_ac], 0.0, w_ac[m_ac]

    w_bc = np.clip((d4 - d3) / np.maximum((d4 - d3) + (d5 - d6), 1e-12), 0.0, 1.0)
    u[m_bc], v[m_bc], w[m_bc] = 0.0, 1.0 - w_bc[m_bc], w_bc[m_bc]

    u, v, w = np.clip(u, 0.0, 1.0), np.clip(v, 0.0, 1.0), np.clip(w, 0.0, 1.0)
    s = np.maximum(u + v + w, 1e-12)
    u, v, w = u / s, v / s, w / s
    q = u[..., None] * a + v[..., None] * b + w[..., None] * c
    return q, np.stack([u, v, w], axis=-1)


def reproject_onto_skin_and_transfer_weights(
    pts: np.ndarray,
    skin_pos: np.ndarray,
    skin_j0: np.ndarray,
    skin_w0: np.ndarray,
    skin_tris: np.ndarray,
    snap_positions: bool = True,
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    tri_cents = skin_pos[skin_tris].mean(axis=1)
    tree = cKDTree(tri_cents)
    k = min(20, len(skin_tris))
    _, cand_idx = tree.query(pts, k=k)
    if cand_idx.ndim == 1:
        cand_idx = cand_idx[:, None]

    ta = skin_pos[skin_tris[cand_idx, 0]]
    tb = skin_pos[skin_tris[cand_idx, 1]]
    tc = skin_pos[skin_tris[cand_idx, 2]]
    q_cand, bary_cand = closest_point_on_triangles_batch(pts[:, None, :], ta, tb, tc)
    dist2 = np.sum((q_cand - pts[:, None, :]) ** 2, axis=-1)
    best_k = np.argmin(dist2, axis=1)
    rows = np.arange(len(pts))

    best_tri = skin_tris[cand_idx[rows, best_k]]
    best_q = q_cand[rows, best_k].astype(np.float32)
    best_bary = bary_cand[rows, best_k]

    n = len(pts)
    j_out = np.zeros((n, 4), dtype=np.uint16)
    w_out = np.zeros((n, 4), dtype=np.float32)
    for i in range(n):
        acc: dict[int, float] = {}
        for tv in range(3):
            bw_tri = float(best_bary[i, tv])
            if bw_tri <= 1e-6:
                continue
            vi = int(best_tri[i, tv])
            for slot in range(4):
                sw = float(skin_w0[vi, slot])
                if sw > 1e-6:
                    ji = int(skin_j0[vi, slot])
                    acc[ji] = acc.get(ji, 0.0) + bw_tri * sw
        top = sorted(acc.items(), key=lambda kv: -kv[1])[:4]
        s = sum(val for _, val in top) or 1.0
        for slot, (ji, val) in enumerate(top):
            j_out[i, slot] = ji
            w_out[i, slot] = val / s

    return (best_q if snap_positions else pts.copy()), j_out, w_out


def compact_submesh(pos, nrm, uv, j0, w0, tris):
    used, new_tris = np.unique(tris, return_inverse=True)
    return (
        pos[used].copy(),
        nrm[used].copy(),
        uv[used].copy(),
        j0[used].copy(),
        w0[used].copy(),
        new_tris.reshape(-1, 3).astype(np.uint32),
    )


def weld_coincident_vertices(pos, nrm, uv, j0, w0, tris):
    quant = np.round(pos * 20000.0).astype(np.int64)
    _, first_idx, inv = np.unique(quant, axis=0, return_index=True, return_inverse=True)
    w_tris = inv[tris].astype(np.uint32)
    valid = (w_tris[:, 0] != w_tris[:, 1]) & (w_tris[:, 1] != w_tris[:, 2]) & (w_tris[:, 2] != w_tris[:, 0])
    w_tris = w_tris[valid]
    w_pos = pos[first_idx].copy()
    w_uv = uv[first_idx].copy()
    w_j0 = j0[first_idx].copy()
    w_w0 = w0[first_idx].copy()
    w_nrm = merge_topological_seams_and_normals(w_pos, w_tris)
    return w_pos, w_nrm, w_uv, w_j0, w_w0, w_tris


def subdivide_skinned_once(pos, nrm, uv, j0, w0, tris):
    e01 = np.sort(tris[:, [0, 1]], axis=1)
    e12 = np.sort(tris[:, [1, 2]], axis=1)
    e20 = np.sort(tris[:, [2, 0]], axis=1)
    all_edges = np.vstack([e01, e12, e20])
    uniq_edges, edge_inv = np.unique(all_edges, axis=0, return_inverse=True)

    nt = len(tris)
    nv = len(pos)
    m01 = nv + edge_inv[:nt]
    m12 = nv + edge_inv[nt : 2 * nt]
    m20 = nv + edge_inv[2 * nt :]

    ea, eb = uniq_edges[:, 0], uniq_edges[:, 1]
    mid_pos = 0.5 * (pos[ea] + pos[eb])
    chord = pos[eb] - pos[ea]
    n_diff = nrm[eb] - nrm[ea]
    mid_nrm_raw = 0.5 * (nrm[ea] + nrm[eb])
    mid_nrm_len = np.linalg.norm(mid_nrm_raw, axis=1, keepdims=True)
    mid_nrm = np.where(mid_nrm_len > 1e-8, mid_nrm_raw / np.maximum(mid_nrm_len, 1e-8), nrm[ea])
    curv = np.clip(-0.08 * np.sum(chord * n_diff, axis=1, keepdims=True), -0.0008, 0.0008)
    mid_pos = (mid_pos + mid_nrm * curv).astype(np.float32)

    mid_uv = (0.5 * (uv[ea] + uv[eb])).astype(np.float32)
    mid_j0, mid_w0 = interpolate_skin_weights(j0[ea], w0[ea], j0[eb], w0[eb], 0.5)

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


def clip_mesh_to_y_band(
    pos: np.ndarray,
    uv: np.ndarray,
    j0: np.ndarray,
    w0: np.ndarray,
    tris: np.ndarray,
    y_min: float,
    y_max: float,
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """Clip triangles to a closed horizontal band, creating true edge intersections.

    Unlike snapping every out-of-band vertex onto the cut plane, polygon clipping
    preserves a clean, continuous silhouette without pinched triangles at the cut.
    """
    if y_min >= y_max:
        raise ValueError("y_min must be less than y_max")

    out_pos: list[np.ndarray] = []
    out_uv: list[np.ndarray] = []
    out_j0: list[np.ndarray] = []
    out_w0: list[np.ndarray] = []
    out_tris: list[tuple[int, int, int]] = []
    vertex_map: dict[tuple[int, ...], int] = {}

    def add_vertex(v: tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]) -> int:
        p, tex, joints, weights = v
        key = tuple(np.round(np.concatenate([p, tex]) * 100000.0).astype(np.int64))
        found = vertex_map.get(key)
        if found is not None:
            return found
        idx = len(out_pos)
        vertex_map[key] = idx
        out_pos.append(p.astype(np.float32))
        out_uv.append(tex.astype(np.float32))
        out_j0.append(joints.astype(np.uint16))
        out_w0.append(weights.astype(np.float32))
        return idx

    def clip_polygon(poly, boundary: float, keep_above: bool):
        if not poly:
            return []
        result = []
        prev = poly[-1]
        prev_in = prev[0][1] >= boundary if keep_above else prev[0][1] <= boundary
        for cur in poly:
            cur_in = cur[0][1] >= boundary if keep_above else cur[0][1] <= boundary
            if cur_in != prev_in:
                denom = float(cur[0][1] - prev[0][1])
                t = float(np.clip((boundary - prev[0][1]) / denom, 0.0, 1.0)) if abs(denom) > 1e-12 else 0.5
                p = (1.0 - t) * prev[0] + t * cur[0]
                p[1] = boundary
                tex = (1.0 - t) * prev[1] + t * cur[1]
                ji, wi = interpolate_skin_weights(
                    prev[2][None, :], prev[3][None, :], cur[2][None, :], cur[3][None, :], t
                )
                result.append((p, tex, ji[0], wi[0]))
            if cur_in:
                result.append(cur)
            prev, prev_in = cur, cur_in
        return result

    for tri in tris:
        poly = [(pos[v].copy(), uv[v].copy(), j0[v].copy(), w0[v].copy()) for v in tri]
        poly = clip_polygon(poly, y_min, True)
        poly = clip_polygon(poly, y_max, False)
        if len(poly) < 3:
            continue
        anchor = add_vertex(poly[0])
        for k in range(1, len(poly) - 1):
            ids = (anchor, add_vertex(poly[k]), add_vertex(poly[k + 1]))
            a, b, c = (out_pos[i] for i in ids)
            if np.linalg.norm(np.cross(b - a, c - a)) > 1e-10:
                out_tris.append(ids)

    if not out_tris:
        raise ValueError("Empty mesh after y-band clipping")
    return (
        np.asarray(out_pos, dtype=np.float32),
        np.asarray(out_uv, dtype=np.float32),
        np.asarray(out_j0, dtype=np.uint16),
        np.asarray(out_w0, dtype=np.float32),
        np.asarray(out_tris, dtype=np.uint32),
    )


def fair_boundary_vertices(pos: np.ndarray, tris: np.ndarray, passes: int = 6) -> np.ndarray:
    edge_counts: dict[tuple[int, int], int] = {}
    for tri in tris:
        for a, b in ((int(tri[0]), int(tri[1])), (int(tri[1]), int(tri[2])), (int(tri[2]), int(tri[0]))):
            key = (min(a, b), max(a, b))
            edge_counts[key] = edge_counts.get(key, 0) + 1

    b_adj: dict[int, list[int]] = {}
    for (a, b), cnt in edge_counts.items():
        if cnt == 1:
            b_adj.setdefault(a, []).append(b)
            b_adj.setdefault(b, []).append(a)

    out = pos.copy()
    for _ in range(passes):
        nxt = out.copy()
        for v, nbrs in b_adj.items():
            if len(nbrs) == 2:
                avg = 0.5 * (out[nbrs[0]] + out[nbrs[1]])
                nxt[v] = 0.52 * out[v] + 0.48 * avg
        out2 = nxt.copy()
        for v, nbrs in b_adj.items():
            if len(nbrs) == 2:
                avg = 0.5 * (nxt[nbrs[0]] + nxt[nbrs[1]])
                out2[v] = nxt[v] - 0.24 * (avg - nxt[v])
        out = out2
    return out


def slice_and_snap_isosurface(
    pos: np.ndarray,
    nrm: np.ndarray,
    uv: np.ndarray,
    j0: np.ndarray,
    w0: np.ndarray,
    tris: np.ndarray,
    field_fn,
    skin_ref: tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray] | None = None,
    fair_passes: int = 6,
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    f = field_fn(pos)
    tf = f[tris]
    cent_f = field_fn(pos[tris].mean(axis=1))
    keep = ((tf >= 0.0).sum(axis=1) >= 2) | (cent_f >= 0.0)
    kept_tris = tris[keep]
    if len(kept_tris) == 0:
        raise ValueError("Empty garment slice!")

    pos_snapped = pos.copy()
    uv_snapped = uv.copy()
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
            pts_l, uvs_l = [], []
            fo = float(f[v_out])
            for v_in in inside_nbrs:
                fi = float(f[v_in])
                denom = fi - fo
                t = np.clip(fi / denom, 0.0, 0.96) if abs(denom) > 1e-8 else 0.5
                pts_l.append((1.0 - t) * pos[v_in] + t * pos[v_out])
                uvs_l.append((1.0 - t) * uv[v_in] + t * uv[v_out])
            pos_snapped[v_out] = np.mean(pts_l, axis=0)
            uv_snapped[v_out] = np.mean(uvs_l, axis=0)

    c_pos, c_nrm, c_uv, c_j0, c_w0, c_tris = compact_submesh(pos_snapped, nrm, uv_snapped, j0, w0, kept_tris)
    if fair_passes > 0:
        c_pos = fair_boundary_vertices(c_pos, c_tris, passes=fair_passes)
    if skin_ref is not None:
        s_pos, s_j0, s_w0, s_tris = skin_ref
        c_pos, c_j0, c_w0 = reproject_onto_skin_and_transfer_weights(
            c_pos, s_pos, s_j0, s_w0, s_tris, snap_positions=True
        )
    c_nrm = merge_topological_seams_and_normals(c_pos, c_tris)
    return c_pos, c_nrm, c_uv, c_j0, c_w0, c_tris


def enforce_positive_skin_clearance(
    pts: np.ndarray,
    skin_pos: np.ndarray,
    skin_nrm: np.ndarray,
    min_clearance: float,
    max_search_dist: float = 0.055,
    skin_tris: np.ndarray | None = None,
) -> np.ndarray:
    """Push garment points outward from the *surface*, not merely the nearest skin vertex.

    Vertex-only guards can miss a nearby triangle face when its corners are farther away;
    the cloth then appears to cut through skin even though the vertex-normal test passes.
    """
    if skin_tris is None or len(skin_tris) == 0:
        tree = cKDTree(skin_pos)
        dists, idx = tree.query(pts)
        near_sp = skin_pos[idx]
        near_sn = skin_nrm[idx]
        signed = np.sum((pts - near_sp) * near_sn, axis=1)
        need_push = (dists < max_search_dist) & (signed < min_clearance)
        if not np.any(need_push):
            return pts
        out = pts.copy()
        out[need_push] += near_sn[need_push] * (min_clearance - signed[need_push])[:, None]
        return out

    tri_pos = skin_pos[skin_tris]
    tree = cKDTree(tri_pos.mean(axis=1))
    k = min(24, len(skin_tris))
    _, candidates = tree.query(pts, k=k)
    if candidates.ndim == 1:
        candidates = candidates[:, None]
    tri_idx = skin_tris[candidates]
    a, b, c = skin_pos[tri_idx[:, :, 0]], skin_pos[tri_idx[:, :, 1]], skin_pos[tri_idx[:, :, 2]]
    closest, bary = closest_point_on_triangles_batch(pts[:, None, :], a, b, c)
    dist2 = np.sum((pts[:, None, :] - closest) ** 2, axis=2)
    best = np.argmin(dist2, axis=1)
    rows = np.arange(len(pts))
    q = closest[rows, best]
    dists = np.sqrt(dist2[rows, best])
    best_tri_idx = tri_idx[rows, best]
    best_bary = bary[rows, best]

    normals = np.sum(skin_nrm[best_tri_idx] * best_bary[:, :, None], axis=1)
    n_len = np.linalg.norm(normals, axis=1, keepdims=True)
    face_n = np.cross(
        skin_pos[best_tri_idx[:, 1]] - skin_pos[best_tri_idx[:, 0]],
        skin_pos[best_tri_idx[:, 2]] - skin_pos[best_tri_idx[:, 0]],
    )
    face_n /= np.maximum(np.linalg.norm(face_n, axis=1, keepdims=True), 1e-12)
    avg_n = skin_nrm[best_tri_idx].mean(axis=1)
    face_flip = np.sum(face_n * avg_n, axis=1) < 0.0
    face_n[face_flip] *= -1.0
    normals = np.where(n_len > 1e-10, normals / np.maximum(n_len, 1e-10), face_n)

    signed = np.sum((pts - q) * normals, axis=1)
    need_push = (dists < max_search_dist) & (signed < min_clearance)
    if not np.any(need_push):
        return pts
    out = pts.copy()
    out[need_push] += normals[need_push] * (min_clearance - signed[need_push])[:, None]
    return out


def solidify_3d_shell(
    pos,
    nrm,
    uv,
    j0,
    w0,
    tris,
    d_inner,
    d_outer,
    rim_uv=(0.12, 0.10),
    skin_guard: tuple[np.ndarray, np.ndarray, np.ndarray, float] | None = None,
):
    n = len(pos)
    d_in_arr = np.full((n, 1), d_inner, dtype=np.float32) if np.ndim(d_inner) == 0 else np.asarray(d_inner, dtype=np.float32).reshape(n, 1)
    d_out_arr = np.full((n, 1), d_outer, dtype=np.float32) if np.ndim(d_outer) == 0 else np.asarray(d_outer, dtype=np.float32).reshape(n, 1)

    # Never allow negative inner shell penetration into underlying body/garment layers!
    d_in_arr = np.maximum(d_in_arr, 0.0012)
    d_out_arr = np.maximum(d_out_arr, d_in_arr + 0.0012)

    p_in = pos + nrm * d_in_arr
    p_out = pos + nrm * d_out_arr
    if skin_guard is not None:
        sg_pos, sg_nrm, sg_tris, sg_min = skin_guard
        p_in = enforce_positive_skin_clearance(p_in, sg_pos, sg_nrm, sg_min, skin_tris=sg_tris)
        p_out = enforce_positive_skin_clearance(p_out, sg_pos, sg_nrm, sg_min + 0.0014, skin_tris=sg_tris)
    n_out = merge_topological_seams_and_normals(p_out, tris)
    tris_in = tris[:, [0, 2, 1]].copy() + n
    n_in = -n_out

    edge_counts: dict[tuple[int, int], list[tuple[int, int]]] = {}
    for tri in tris:
        for a, b in ((int(tri[0]), int(tri[1])), (int(tri[1]), int(tri[2])), (int(tri[2]), int(tri[0]))):
            key = (min(a, b), max(a, b))
            edge_counts.setdefault(key, []).append((a, b))

    boundary_edges = [dirs[0] for dirs in edge_counts.values() if len(dirs) == 1]
    rim_pos_list, rim_nrm_list, rim_uv_list, rim_j0_list, rim_w0_list, rim_tris_list = [], [], [], [], [], []
    base_v = 2 * n

    for idx_e, (a, b) in enumerate(boundary_edges):
        va_out, vb_out = p_out[a], p_out[b]
        va_in, vb_in = p_in[a], p_in[b]
        en = np.cross(vb_out - va_out, va_in - va_out)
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
# 3D Hardware Primitives (Boxes, Silver Torus O-Rings, Chains, Heart Charm)
# ---------------------------------------------------------------------------

def concat_skinned_parts(parts: list):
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


def make_3d_box(center, half_extents, uv_rect, joint_idx, tilt_rad=0.0):
    hx, hy, hz = half_extents
    c, s = math.cos(tilt_rad), math.sin(tilt_rad)
    rot = np.array([[c, -s, 0.0], [s, c, 0.0], [0.0, 0.0, 1.0]], dtype=np.float32)
    faces = [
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
        for cc in corners:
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


def make_3d_torus(
    center: np.ndarray,
    major_r: float,
    minor_r: float,
    uv_pt: tuple[float, float],
    joint_idx: int,
    normal_axis: str = "z",
    n_maj: int = 18,
    n_min: int = 8,
    heart_warp: bool = False,
):
    """Build a watertight 3D metallic torus (O-ring, chain link, or open heart charm when `heart_warp=True`)."""
    pos_l, nrm_l = [], []
    for i in range(n_maj):
        u = 2.0 * math.pi * i / n_maj
        if heart_warp:
            # Parametric heart curve in XY!
            cx = major_r * 0.95 * (math.sin(u) ** 3)
            cy = major_r * 0.78 * (
                0.82 * math.cos(u) - 0.32 * math.cos(2 * u) - 0.14 * math.cos(3 * u) - 0.05 * math.cos(4 * u)
            )
            du = 0.02
            nx_t = major_r * 0.95 * (math.sin(u + du) ** 3) - cx
            ny_t = major_r * 0.78 * (
                0.82 * math.cos(u + du) - 0.32 * math.cos(2 * (u + du)) - 0.14 * math.cos(3 * (u + du)) - 0.05 * math.cos(4 * (u + du))
            ) - cy
            rad_dir = np.array([ny_t, -nx_t, 0.0], dtype=np.float64)
            rl = np.linalg.norm(rad_dir)
            rad_dir = rad_dir / rl if rl > 1e-8 else np.array([1.0, 0.0, 0.0])
            ring_p = np.array([cx, cy, 0.0], dtype=np.float64)
            perp_dir = np.array([0.0, 0.0, 1.0], dtype=np.float64)
        else:
            ring_p = np.array([major_r * math.cos(u), major_r * math.sin(u), 0.0], dtype=np.float64)
            rad_dir = np.array([math.cos(u), math.sin(u), 0.0], dtype=np.float64)
            perp_dir = np.array([0.0, 0.0, 1.0], dtype=np.float64)

        for j in range(n_min):
            v = 2.0 * math.pi * j / n_min
            n_vec = math.cos(v) * rad_dir + math.sin(v) * perp_dir
            pt = ring_p + minor_r * n_vec
            if normal_axis == "y":
                pt = np.array([pt[0], pt[2], pt[1]])
                n_vec = np.array([n_vec[0], n_vec[2], n_vec[1]])
            elif normal_axis == "x":
                pt = np.array([pt[2], pt[1], pt[0]])
                n_vec = np.array([n_vec[2], n_vec[1], n_vec[0]])
            pos_l.append(center + pt.astype(np.float32))
            nrm_l.append(n_vec.astype(np.float32))

    tris_l = []
    for i in range(n_maj):
        ni = (i + 1) % n_maj
        for j in range(n_min):
            nj = (j + 1) % n_min
            a = i * n_min + j
            b = ni * n_min + j
            c = ni * n_min + nj
            d = i * n_min + nj
            tris_l.extend([[a, b, c], [a, c, d]])

    nv = len(pos_l)
    uv = np.tile(np.array(uv_pt, dtype=np.float32), (nv, 1))
    j0 = np.zeros((nv, 4), dtype=np.uint16)
    w0 = np.zeros((nv, 4), dtype=np.float32)
    j0[:, 0] = joint_idx
    w0[:, 0] = 1.0
    return (
        np.asarray(pos_l, dtype=np.float32),
        np.asarray(nrm_l, dtype=np.float32),
        uv,
        j0,
        w0,
        np.asarray(tris_l, dtype=np.uint32),
    )


def build_3d_satin_bow(center, scale, uv_rect, joint_idx):
    parts = [
        make_3d_box(center, (0.0032 * scale, 0.0030 * scale, 0.0020 * scale), uv_rect, joint_idx, 0.0),
        make_3d_box(center + np.array([-0.0072 * scale, 0.0010 * scale, 0.0004 * scale]), (0.0056 * scale, 0.0036 * scale, 0.0015 * scale), uv_rect, joint_idx, 0.22),
        make_3d_box(center + np.array([0.0072 * scale, 0.0010 * scale, 0.0004 * scale]), (0.0056 * scale, 0.0036 * scale, 0.0015 * scale), uv_rect, joint_idx, -0.22),
        make_3d_box(center + np.array([-0.0040 * scale, -0.0070 * scale, 0.0003 * scale]), (0.0020 * scale, 0.0055 * scale, 0.0011 * scale), uv_rect, joint_idx, 0.32),
        make_3d_box(center + np.array([0.0040 * scale, -0.0070 * scale, 0.0003 * scale]), (0.0020 * scale, 0.0055 * scale, 0.0011 * scale), uv_rect, joint_idx, -0.32),
    ]
    return concat_skinned_parts(parts)


# ---------------------------------------------------------------------------
# 0. `Female Base Mesh` Hourglass Body Silhouette Sculpt (`Body_00_SKIN`)
# ---------------------------------------------------------------------------

def sculpt_body_to_female_base_mesh(pos_all: np.ndarray, skin_vert_indices: np.ndarray) -> np.ndarray:
    """Conform Аи's `Body_00_SKIN` vertices directly toward `PolyOne Female Base Mesh` feminine proportions:
      - Fuller, uplifted natural bust (+14mm forward projection, defined sternum cleavage valley)
      - Narrowed toned hourglass waist (-8% lateral cinch, subtle navel contour)
      - Rounded feminine hips, glutes & upper thighs (+5.2% hip curve, +14.5mm glute fullness)
    """
    out = pos_all.copy()
    pts = out[skin_vert_indices].copy()
    x, y, z = pts[:, 0], pts[:, 1], pts[:, 2]
    ax = np.abs(x)

    # 1. Bust fullness (`y in [1.135..1.255], z < -0.02, |x| < 0.115`; note GLTF -Z is front!)
    wy_bust = np.exp(-(((y - 1.188) / 0.042) ** 2))
    wx_mound = np.exp(-(((ax - 0.052) / 0.044) ** 2))
    front_mask = np.clip((-z - 0.025) / 0.055, 0.0, 1.0)
    bust_w = wy_bust * wx_mound * front_mask
    pts[:, 2] -= 0.0145 * bust_w          # +14.5mm fuller forward bust projection (matches Female Base Mesh +0.141m!)
    pts[:, 1] += 0.0042 * bust_w          # subtle natural uplift
    pts[:, 0] += np.sign(x) * 0.0032 * bust_w

    # 2. Toned Hourglass Waist cinch (`y in [0.99..1.11], |x| < 0.16`)
    wy_waist = np.exp(-(((y - 1.050) / 0.048) ** 2)) * (ax < 0.165).astype(np.float32)
    pts[:, 0] *= 1.0 - 0.078 * wy_waist
    pts[:, 2] *= 1.0 - 0.038 * wy_waist

    # Subtle navel indentation at `(x=0, y=1.018, z < -0.06)`
    navel_w = np.exp(-((x / 0.009) ** 2) - (((y - 1.018) / 0.012) ** 2)) * np.clip((-z - 0.06) / 0.03, 0.0, 1.0)
    pts[:, 2] += 0.0028 * navel_w

    # 3. Curved Feminine Hips & Glutes (`y in [0.76..0.95], |x| < 0.18`)
    wy_hip = np.exp(-(((y - 0.875) / 0.075) ** 2)) * (ax < 0.185).astype(np.float32)
    pts[:, 0] *= 1.0 + 0.052 * wy_hip
    glute_back = np.clip((z - 0.015) / 0.065, 0.0, 1.0) * np.exp(-(((ax - 0.056) / 0.052) ** 2))
    pts[:, 2] += 0.0145 * wy_hip * glute_back

    out[skin_vert_indices] = pts
    return out


# ---------------------------------------------------------------------------
# 1. CANONICAL OFF-SHOULDER CRIMSON CROP TOP (`M_Ai_CropTop_3D`)
# ---------------------------------------------------------------------------

def build_3d_crop_top(
    pos_all: np.ndarray,
    uv_all: np.ndarray,
    j0_all: np.ndarray,
    w0_all: np.ndarray,
    p0_tris: np.ndarray,
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """Sculpt Аи's signature dark-crimson off-shoulder crop top (`ai_fullbody_concept.png`):
      - Bare collarbones & bare top shoulders (`Y > 1.234m`)
      - Bare toned midriff & visible navel (`Y < 1.096m`)
      - Off-shoulder upper-arm bands (`|X| in [0.135..0.222], Y in [1.198..1.248]`)
      - 100% watertight solid 3D shell clearing `M_Ai_Bra_3D` cleanly!
    """
    tc = pos_all[p0_tris].mean(axis=1)
    mask = (tc[:, 1] >= 1.065) & (tc[:, 1] <= 1.285) & (np.abs(tc[:, 0]) <= 0.240)
    p, _, u, j, w, t = compact_submesh(pos_all, np.zeros_like(pos_all), uv_all, j0_all, w0_all, p0_tris[mask])
    skin_ref = (p.copy(), j.copy(), w.copy(), t.copy())

    p, n, u, j, w, t = weld_coincident_vertices(p, np.zeros_like(p), u, j, w, t)
    p, n, u, j, w, t = subdivide_skinned_once(p, n, u, j, w, t)
    p, n, u, j, w, t = subdivide_skinned_once(p, n, u, j, w, t)

    def crop_field(pts: np.ndarray) -> np.ndarray:
        x = pts[:, 0]
        ax = np.abs(x)
        y = pts[:, 1]
        z = pts[:, 2]

        # Main fitted bodice (`|x| <= 0.148`): off-shoulder straight-sweetheart top, high midriff hem below!
        front_w = np.clip((-z + 0.01) / 0.06, 0.0, 1.0)
        y_top_bodice = 1.226 + 0.008 * front_w - 0.007 * front_w * np.exp(-((x / 0.032) ** 2))
        y_bot_bodice = 1.096 + 0.006 * front_w * np.exp(-((x / 0.075) ** 2))
        f_bodice = np.minimum(np.minimum(y_top_bodice - y, y - y_bot_bodice), 0.150 - ax)

        # Off-shoulder upper-arm bands (`|x| in [0.132..0.220], y in [1.198..1.248]`)
        f_armband = np.minimum(
            np.minimum(ax - 0.130, 0.220 - ax),
            np.minimum(y - 1.198, 1.248 - y),
        )
        return np.maximum(f_bodice, f_armband)

    cp, cn, cu, cj, cw, ct = slice_and_snap_isosurface(
        p, n, u, j, w, t, crop_field, skin_ref=skin_ref, fair_passes=6
    )

    cx, cy, cz = cp[:, 0], cp[:, 1], cp[:, 2]
    new_uv = np.zeros((len(cp), 2), dtype=np.float32)
    az = np.arctan2(cx, -cz) / math.pi
    new_uv[:, 0] = np.clip(0.5 + 0.45 * az, 0.03, 0.97)
    new_uv[:, 1] = np.clip(0.18 + (1.250 - cy) * 4.2, 0.16, 0.88)

    # Top & bottom ribbed elastic hems map to `v = 0.08` darker ruby trim band
    is_hem = (cy > 1.220) | (cy < 1.106)
    new_uv[is_hem, 1] = 0.08

    # Clears `M_Ai_Bra_3D` (`d_outer = 0.0026`) cleanly (`d_inner = 0.0034`, `d_outer = 0.0056`)!
    skin_n_ref = merge_topological_seams_and_normals(skin_ref[0], skin_ref[3])
    # Leave room for runtime skinning: the mesh is a separate wardrobe shell, so keep
    # a 7.8 mm outer offset through the chest/shoulder rotation envelope.
    d_out = np.where(is_hem, 0.0090, 0.0078).astype(np.float32)
    return solidify_3d_shell(
        cp,
        cn,
        new_uv,
        cj,
        cw,
        ct,
        d_inner=0.0034,
        d_outer=d_out,
        rim_uv=(0.12, 0.08),
        skin_guard=(skin_ref[0], skin_n_ref, skin_ref[3], 0.0060),
    )


# ---------------------------------------------------------------------------
# 2. CANONICAL OPEN OFF-SHOULDER LEATHER BIKER JACKET (`M_Ai_Jacket_3D`)
# ---------------------------------------------------------------------------

def build_3d_open_biker_jacket(
    pos_all: np.ndarray,
    uv_all: np.ndarray,
    j0_all: np.ndarray,
    w0_all: np.ndarray,
    p0_tris: np.ndarray,
    joint_names: list[str],
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """Build Аи's signature Open Off-The-Shoulder Glossy Black Leather Biker Jacket (`ai_fullbody_concept.png`):
      - 100% watertight solid 3D mesh (`OPAQUE`, ZERO missing shoulder/cuff faces!)
      - Worn slouched off her shoulders (`|X| >= 0.168m` on arms) & wide OPEN in front (`|X| >= 0.102m`)
        so her crimson crop top, bare shoulders, and bare midriff remain 100% visible!
      - Bellowed leather sleeve folds, zippered wrist cuffs, flared notched biker lapels, and 3D silver studs!
    """
    tc = pos_all[p0_tris].mean(axis=1)
    mask = (tc[:, 1] >= 1.005) & (tc[:, 1] <= 1.340) & (np.abs(tc[:, 0]) <= 0.518)
    p, _, u, j, w, t = compact_submesh(pos_all, np.zeros_like(pos_all), uv_all, j0_all, w0_all, p0_tris[mask])
    skin_ref = (p.copy(), j.copy(), w.copy(), t.copy())

    p, n, u, j, w, t = weld_coincident_vertices(p, np.zeros_like(p), u, j, w, t)
    p, n, u, j, w, t = subdivide_skinned_once(p, n, u, j, w, t)
    p, n, u, j, w, t = subdivide_skinned_once(p, n, u, j, w, t)

    def biker_field(pts: np.ndarray) -> np.ndarray:
        x = pts[:, 0]
        ax = np.abs(x)
        y = pts[:, 1]
        z = pts[:, 2]

        # (A) Full 360° Slouched Leather Sleeves (`|x| in [0.166 .. 0.498], y > 1.155`)
        # Top shoulder cut slopes down toward torso so bare top shoulders & red crop-top bands peek out above!
        sleeve_top_y = np.where(ax < 0.235, 1.212 + (ax - 0.166) * 1.45, 1.360)
        f_sleeves = np.minimum(
            np.minimum(ax - 0.166, 0.498 - ax),
            np.minimum(y - 1.155, sleeve_top_y - y),
        )

        # (B) Cropped Back Panel (`z > -0.005, |x| <= 0.180, y in [1.022 .. 1.206]`)
        f_back = np.minimum(
            np.minimum(z + 0.005, 0.180 - ax),
            np.minimum(y - 1.022, 1.206 - y),
        )

        # (C) Open-Front Side Panels & Lapel Wings (`z <= 0.015, |x| in [x_open .. 0.180], y in [1.022 .. 1.206]`)
        # Wide open front (`|x| >= 0.096..0.118`) exposes crimson crop top & bare midriff!
        x_open = 0.095 + 0.022 * np.clip((y - 1.022) / 0.184, 0.0, 1.0)
        f_front_sides = np.minimum(
            np.minimum(ax - x_open, 0.180 - ax),
            np.minimum(y - 1.022, 1.206 - y),
        )

        return np.maximum(f_sleeves, np.maximum(f_back, f_front_sides))

    jp, jn, ju, jj, jw, jt = slice_and_snap_isosurface(
        p, n, u, j, w, t, biker_field, skin_ref=skin_ref, fair_passes=6
    )

    jx, jy, jz = jp[:, 0], jp[:, 1], jp[:, 2]
    ajx = np.abs(jx)

    # Sculpt realistic oversized biker-leather drape, elbow/forearm creases, flared lapels & wrist cuffs!
    is_arm = ajx > 0.185
    arm_t = np.clip((ajx - 0.185) / 0.313, 0.0, 1.0)
    # Organic leather sleeve bunching folds (`ai_fullbody_concept.png`!)
    folds = 0.0042 * np.sin(arm_t * 7.5 * math.pi + 1.2 * np.cos( np.arctan2(jy - 1.28, jz) * 2.0 )) * np.sin(arm_t * math.pi)
    cuff_flare = 0.0045 * np.clip((ajx - 0.455) / 0.042, 0.0, 1.0)
    # Front lapel outward turn (`z < -0.04` near open edge `ajx < 0.135`)
    lapel_w = np.clip((-jz - 0.035) / 0.055, 0.0, 1.0) * np.clip((0.145 - ajx) / 0.045, 0.0, 1.0)

    loft = np.where(is_arm, 0.0115 + folds + cuff_flare, 0.0085 + 0.0135 * lapel_w).astype(np.float32)
    jp_lofted = jp + jn * loft[:, None]
    # Slight natural gravity slouch on lower sleeve underside
    jp_lofted[:, 1] -= np.where(is_arm, 0.008 * np.sin(arm_t * math.pi), 0.0).astype(np.float32)
    jn_lofted = merge_topological_seams_and_normals(jp_lofted, jt)

    new_uv = np.zeros((len(jp_lofted), 2), dtype=np.float32)
    new_uv[:, 0] = np.where(is_arm, np.clip(0.15 + arm_t * 0.70, 0.10, 0.85), np.clip(0.5 + jx * 2.2, 0.10, 0.90))
    new_uv[:, 1] = np.clip(0.24 + (1.32 - jy) * 1.8, 0.22, 0.76)

    # Silver zipper teeth along open front edges & cuff zippers (`v = 0.90, u = 0.90`)
    is_zip_edge = ((jz < -0.03) & (ajx < 0.108)) | (ajx > 0.486)
    new_uv[is_zip_edge, 0] = 0.90
    new_uv[is_zip_edge, 1] = 0.90

    skin_n_ref = merge_topological_seams_and_normals(skin_ref[0], skin_ref[3])
    shell = solidify_3d_shell(
        jp_lofted,
        jn_lofted,
        new_uv,
        jj,
        jw,
        jt,
        d_inner=0.0018,
        d_outer=0.0062,
        rim_uv=(0.25, 0.35),
        skin_guard=(skin_ref[0], skin_n_ref, skin_ref[3], 0.0062),
    )

    # Add 3D silver lapel studs & cuff zipper pulls weighted to nearest skin!
    chest_idx = joint_names.index("J_Bip_C_UpperChest")
    studs = []
    for sgn in (-1.0, 1.0):
        for sy in (1.185, 1.150, 1.112, 1.070):
            cand = jp_lofted[(jx * sgn > 0.095) & (jx * sgn < 0.138) & (jz < -0.03) & (np.abs(jy - sy) < 0.015)]
            if len(cand):
                sc = cand[np.argmin(cand[:, 2])] + np.array([0.0, 0.0, -0.0030], dtype=np.float32)
                studs.append(make_3d_box(sc, (0.0028, 0.0028, 0.0018), (0.86, 0.86, 0.96, 0.96), chest_idx, 0.35))

    if studs:
        sp_s, sn_s, su_s, _, _, st_s = concat_skinned_parts(studs)
        _, sj_s, sw_s = reproject_onto_skin_and_transfer_weights(
            sp_s, skin_ref[0], skin_ref[1], skin_ref[2], skin_ref[3], snap_positions=False
        )
        return concat_skinned_parts([shell, (sp_s, sn_s, su_s, sj_s, sw_s, st_s)])
    return shell


# ---------------------------------------------------------------------------
# 3. STUDDED BLACK LEATHER BELT + SILVER BUCKLE + HEART CHAIN (`M_Ai_BeltChain_3D`)
# ---------------------------------------------------------------------------

def build_3d_skirt_belt_and_chain(
    pos_all: np.ndarray,
    uv_all: np.ndarray,
    j0_all: np.ndarray,
    w0_all: np.ndarray,
    p6_tris: np.ndarray,
    joint_names: list[str],
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """Sculpt Аи's studded eyelet belt + silver center buckle + asymmetric hanging silver heart chain
    directly over the top waistband of `Bottoms_01_CLOTH` (`ai_character_sheet.png` `Аксессуары`)!"""
    p, _, u, j, w, t = compact_submesh(pos_all, np.zeros_like(pos_all), uv_all, j0_all, w0_all, p6_tris)
    tc = p[t].mean(axis=1)
    top_mask = tc[:, 1] >= 0.925
    p, _, u, j, w, t = compact_submesh(p, np.zeros_like(p), u, j, w, t[top_mask])
    skirt_ref = (p.copy(), j.copy(), w.copy(), t.copy())

    p, n, u, j, w, t = weld_coincident_vertices(p, np.zeros_like(p), u, j, w, t)
    p, n, u, j, w, t = subdivide_skinned_once(p, n, u, j, w, t)

    def belt_field(pts: np.ndarray) -> np.ndarray:
        y = pts[:, 1]
        return np.minimum(y - 0.948, 0.973 - y)

    bp, bn, bu, bj, bw, bt = slice_and_snap_isosurface(
        p, n, u, j, w, t, belt_field, skin_ref=skirt_ref, fair_passes=5
    )

    bx, by, bz = bp[:, 0], bp[:, 1], bp[:, 2]
    new_uv = np.zeros((len(bp), 2), dtype=np.float32)
    az = np.arctan2(bx, -bz) / math.pi
    new_uv[:, 0] = np.clip(0.5 + 0.45 * az, 0.04, 0.96)
    new_uv[:, 1] = 0.45

    # Silver eyelets spaced around the belt!
    eyelet = (np.abs(np.sin(az * 22.0 * math.pi)) > 0.92) & (np.abs(by - 0.9605) < 0.0045)
    new_uv[eyelet, 0] = 0.90
    new_uv[eyelet, 1] = 0.90

    belt_shell = solidify_3d_shell(bp, bn, new_uv, bj, bw, bt, d_inner=0.0012, d_outer=0.0038, rim_uv=(0.30, 0.45))

    hips_idx = joint_names.index("J_Bip_C_Hips")
    front_pts = bp[(np.abs(bx) < 0.015) & (bz < -0.04)]
    fz = float(front_pts[:, 2].min()) if len(front_pts) else -0.105

    # 3D Silver Rectangular Belt Buckle Frame (`center front`)
    buckle_parts = [
        make_3d_box(np.array([0.0, 0.974, fz - 0.0045], dtype=np.float32), (0.015, 0.0024, 0.0022), (0.86, 0.86, 0.96, 0.96), hips_idx),
        make_3d_box(np.array([0.0, 0.947, fz - 0.0045], dtype=np.float32), (0.015, 0.0024, 0.0022), (0.86, 0.86, 0.96, 0.96), hips_idx),
        make_3d_box(np.array([-0.014, 0.9605, fz - 0.0045], dtype=np.float32), (0.0025, 0.015, 0.0022), (0.86, 0.86, 0.96, 0.96), hips_idx),
        make_3d_box(np.array([0.014, 0.9605, fz - 0.0045], dtype=np.float32), (0.0025, 0.015, 0.0022), (0.86, 0.86, 0.96, 0.96), hips_idx),
        make_3d_box(np.array([0.0, 0.9605, fz - 0.0052], dtype=np.float32), (0.007, 0.0018, 0.0018), (0.86, 0.86, 0.96, 0.96), hips_idx),
    ]

    # Asymmetric Hanging Silver Chain + Heart Charm on Front Hip (`cz` pushed -12mm clear in front of black pleats!)
    n_links = 13
    heart_idx = 7
    for li in range(n_links):
        t_c = li / float(n_links - 1)
        ang = -0.10 - t_c * 0.78
        cx = 0.126 * math.sin(ang)
        cz = fz - 0.012 + 0.032 * (1.0 - math.cos(ang))
        sag = math.sin(t_c * math.pi)
        cy = 0.952 - 0.056 * (sag ** 1.15)
        pt_c = np.array([cx, cy, cz], dtype=np.float32)
        if li == heart_idx:
            buckle_parts.append(
                make_3d_torus(
                    pt_c + np.array([0.0, -0.009, -0.004], dtype=np.float32),
                    major_r=0.0145,
                    minor_r=0.0024,
                    uv_pt=(0.90, 0.90),
                    joint_idx=hips_idx,
                    normal_axis="z",
                    n_maj=22,
                    n_min=8,
                    heart_warp=True,
                )
            )
        else:
            buckle_parts.append(
                make_3d_torus(
                    pt_c,
                    major_r=0.0052,
                    minor_r=0.0016,
                    uv_pt=(0.90, 0.90),
                    joint_idx=hips_idx,
                    normal_axis="z" if li % 2 == 0 else "y",
                    n_maj=10,
                    n_min=6,
                )
            )

    hp_c, hn_c, hu_c, _, _, ht_c = concat_skinned_parts(buckle_parts)
    _, hj_c, hw_c = reproject_onto_skin_and_transfer_weights(
        hp_c, skirt_ref[0], skirt_ref[1], skirt_ref[2], skirt_ref[3], snap_positions=False
    )
    return concat_skinned_parts([belt_shell, (hp_c, hn_c, hu_c, hj_c, hw_c, ht_c)])


# ---------------------------------------------------------------------------
# 4. BLACK LEATHER O-RING CHOKER (`M_Ai_Choker_3D`)
# ---------------------------------------------------------------------------

def build_3d_o_ring_choker(
    pos_all: np.ndarray,
    uv_all: np.ndarray,
    j0_all: np.ndarray,
    w0_all: np.ndarray,
    p0_tris: np.ndarray,
    joint_names: list[str],
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """Build Аи's signature black leather neck choker + 3D metallic silver O-ring (`ai_reference.jpg`)!"""
    tc = pos_all[p0_tris].mean(axis=1)
    mask = (tc[:, 1] >= 1.315) & (tc[:, 1] <= 1.375) & (np.abs(tc[:, 0]) <= 0.075)
    p, _, u, j, w, t = compact_submesh(pos_all, np.zeros_like(pos_all), uv_all, j0_all, w0_all, p0_tris[mask])
    skin_ref = (p.copy(), j.copy(), w.copy(), t.copy())

    p, n, u, j, w, t = weld_coincident_vertices(p, np.zeros_like(p), u, j, w, t)
    p, n, u, j, w, t = subdivide_skinned_once(p, n, u, j, w, t)

    # Clip the neck surface to an exact Y band. The previous snap-to-plane cut
    # retained full triangles and collapsed their outside vertices onto the edge,
    # producing the visible saw-tooth silhouette around the choker.
    cp, cu, cj, cw, ct = clip_mesh_to_y_band(p, u, j, w, t, 1.335, 1.351)
    cn = merge_topological_seams_and_normals(cp, ct)
    new_uv = np.full((len(cp), 2), 0.45, dtype=np.float32)
    skin_n_ref = merge_topological_seams_and_normals(skin_ref[0], skin_ref[3])
    band = solidify_3d_shell(
        cp,
        cn,
        new_uv,
        cj,
        cw,
        ct,
        d_inner=0.0014,
        d_outer=0.0032,
        rim_uv=(0.35, 0.45),
        skin_guard=(skin_ref[0], skin_n_ref, skin_ref[3], 0.0014),
    )

    neck_idx = joint_names.index("J_Bip_C_Neck")
    f_pts = cp[(np.abs(cp[:, 0]) < 0.012) & (cp[:, 2] < -0.02)]
    fz = float(f_pts[:, 2].min()) if len(f_pts) else -0.052

    # Silver loop clasp + hanging 3D Silver O-Ring (`radius = 10.5mm`, clear of lower throat skin!)
    clasp = make_3d_box(np.array([0.0, 1.343, fz - 0.0062], dtype=np.float32), (0.0026, 0.0060, 0.0024), (0.88, 0.88, 0.96, 0.96), neck_idx)
    oring = make_3d_torus(
        np.array([0.0, 1.330, fz - 0.0098], dtype=np.float32),
        major_r=0.0102,
        minor_r=0.0022,
        uv_pt=(0.90, 0.90),
        joint_idx=neck_idx,
        normal_axis="z",
        n_maj=20,
        n_min=8,
    )
    return concat_skinned_parts([band, clasp, oring])


# ---------------------------------------------------------------------------
# 5. FLUSH SWEETHEART BRA & SILK BIKINI PANTIES (`M_Ai_Bra_3D`, `M_Ai_Panties_3D`)
# ---------------------------------------------------------------------------

def build_3d_bra(pos_all, uv_all, j0_all, w0_all, p0_tris, joint_names):
    tc = pos_all[p0_tris].mean(axis=1)
    mask = (tc[:, 1] >= 1.135) & (tc[:, 1] <= 1.355) & (np.abs(tc[:, 0]) <= 0.165)
    p, _, u, j, w, t = compact_submesh(pos_all, np.zeros_like(pos_all), uv_all, j0_all, w0_all, p0_tris[mask])
    skin_ref = (p.copy(), j.copy(), w.copy(), t.copy())

    p, n, u, j, w, t = weld_coincident_vertices(p, np.zeros_like(p), u, j, w, t)
    p, n, u, j, w, t = subdivide_skinned_once(p, n, u, j, w, t)
    p, n, u, j, w, t = subdivide_skinned_once(p, n, u, j, w, t)

    def bra_field(pts: np.ndarray) -> np.ndarray:
        x = pts[:, 0]
        ax = np.abs(x)
        y = pts[:, 1]
        z = pts[:, 2]

        sweetheart_y = 1.186 + 0.008 * np.clip((ax - 0.025) / 0.045, -0.5, 1.0)
        cup_dx = (ax - 0.053) / 0.050
        cup_dy = (y - sweetheart_y) / 0.037
        cup_r = 1.0 - np.sqrt(cup_dx * cup_dx + cup_dy * cup_dy + 1e-8)
        f_cups = np.minimum(cup_r * 0.040, -0.015 - z)

        f_gore = np.minimum(np.minimum(0.024 - ax, -0.030 - z), np.minimum(y - 1.155, 1.176 - y))

        back_t = np.clip((z + 0.025) / 0.075, 0.0, 1.0)
        band_y_lo = 1.153 + 0.006 * back_t
        band_y_hi = 1.176 + 0.008 * back_t
        f_band = np.minimum(np.minimum(y - band_y_lo, band_y_hi - y), 0.122 - ax)

        strap_center_x = np.where(
            z < 0.0,
            0.056 + 0.006 * np.clip((y - 1.21) / 0.11, 0.0, 1.0),
            0.052 + 0.010 * np.clip((y - 1.18) / 0.14, 0.0, 1.0),
        )
        strap_y_min = np.where(z < 0.0, 1.212, 1.178)
        f_straps = np.minimum(0.0056 - np.abs(ax - strap_center_x), y - strap_y_min)
        return np.maximum(np.maximum(f_cups, f_gore), np.maximum(f_band, f_straps))

    bp, bn, bu, bj, bw, bt = slice_and_snap_isosurface(
        p, n, u, j, w, t, bra_field, skin_ref=skin_ref, fair_passes=6
    )

    bx, by, bz = bp[:, 0], bp[:, 1], bp[:, 2]
    abx = np.abs(bx)
    new_uv = np.zeros((len(bp), 2), dtype=np.float32)
    az = np.arctan2(bx, -bz) / math.pi
    new_uv[:, 0] = np.clip(0.5 + 0.44 * az, 0.04, 0.96)
    new_uv[:, 1] = np.clip(0.26 + (by - 1.15) * 2.4, 0.24, 0.72)

    satin_mask = (by > 1.222) | ((bz < -0.02) & (by < 1.163)) | ((bz < -0.04) & (by > 1.208) & (by <= 1.224)) | ((bz >= -0.02) & ((by < 1.163) | (by > 1.180))) | ((bz < -0.04) & (abx < 0.015) & (by <= 1.178))
    is_back_clasp = (bz > 0.025) & (abx < 0.014) & (by >= 1.158) & (by <= 1.186)
    new_uv[satin_mask, 1] = 0.10
    new_uv[is_back_clasp, 0] = 0.90
    new_uv[is_back_clasp, 1] = 0.90

    d_out = np.full(len(bp), 0.0024, dtype=np.float32)
    d_out[satin_mask] = 0.0028
    d_out[is_back_clasp] = 0.0034
    skin_n_ref = merge_topological_seams_and_normals(skin_ref[0], skin_ref[3])
    shell = solidify_3d_shell(
        bp,
        bn,
        new_uv,
        bj,
        bw,
        bt,
        d_inner=0.0013,
        d_outer=d_out,
        rim_uv=(0.12, 0.10),
        skin_guard=(skin_ref[0], skin_n_ref, skin_ref[3], 0.0013),
    )

    chest_idx = joint_names.index("J_Bip_C_UpperChest")
    gore_pts = bp[(np.abs(bx) < 0.012) & (bz < -0.04) & (by > 1.160) & (by < 1.177)]
    gore_z = float(gore_pts[:, 2].min()) if len(gore_pts) else -0.115
    bow = build_3d_satin_bow(np.array([0.0, 1.168, gore_z - 0.0020], dtype=np.float32), 0.80, (0.06, 0.06, 0.24, 0.16), chest_idx)

    back_pts = bp[(np.abs(bx) < 0.014) & (bz > 0.02)]
    back_z = float(back_pts[:, 2].max()) if len(back_pts) else 0.040
    ornaments = [
        bow,
        make_3d_box(np.array([-0.0040, 1.172, back_z + 0.0020], dtype=np.float32), (0.0032, 0.010, 0.0011), (0.85, 0.85, 0.97, 0.97), chest_idx),
        make_3d_box(np.array([0.0040, 1.172, back_z + 0.0020], dtype=np.float32), (0.0032, 0.010, 0.0011), (0.85, 0.85, 0.97, 0.97), chest_idx),
    ]
    for sgn in (-1.0, 1.0):
        ring_pts = bp[(bx * sgn > 0.048) & (bx * sgn < 0.066) & (bz < -0.02) & (by > 1.224) & (by < 1.242)]
        if len(ring_pts):
            rc = ring_pts.mean(axis=0) + np.array([0.0, 0.0, -0.0020], dtype=np.float32)
            ornaments.append(make_3d_box(rc, (0.0062, 0.0020, 0.0012), (0.85, 0.85, 0.97, 0.97), chest_idx))

    op, on, ou, _, _, ot = concat_skinned_parts(ornaments)
    _, oj, ow = reproject_onto_skin_and_transfer_weights(op, skin_ref[0], skin_ref[1], skin_ref[2], skin_ref[3], snap_positions=False)
    return concat_skinned_parts([shell, (op, on, ou, oj, ow, ot)])


def reweight_leg_openings(pos, j0, w0, joint_names):
    """Force the panty leg-opening / gusset region to follow the UPPER-LEG bones per side
    (50/50 split at the centerline) with a smooth arc blend into the hip-dominant waistband.
    Prevents the raised thigh from swallowing the side band during deep hip flexion (run/sit/pirouette)."""
    lUL = joint_names.index("J_Bip_L_UpperLeg")
    rUL = joint_names.index("J_Bip_R_UpperLeg")
    x = pos[:, 0]
    y = pos[:, 1]
    ax = np.abs(x)
    y_arc = 0.906 + 0.062 * np.clip((ax - 0.040) / 0.130, 0.0, 1.0) ** 1.2
    t = np.clip((y_arc - y) / 0.050, 0.0, 1.0)
    # Cap the thigh bias at 50%: a 100% thigh-glued rim rips a hip window open in max flexion —
    # mid-weights minimise BOTH the thigh-cover (engulf) and the hip-window failure modes.
    w_leg = 0.5 * t * t * (3.0 - 2.0 * t)
    j = j0.astype(np.int64)
    w = w0.astype(np.float64)
    new_j = np.zeros(j.shape, dtype=np.int64)
    new_w = np.zeros(w.shape, dtype=np.float64)
    for i in range(len(x)):
        acc = {}
        scale = 1.0 - w_leg[i]
        for k in range(j.shape[1]):
            wk = w[i, k] * scale
            if wk > 1e-5:
                jj = int(j[i, k])
                acc[jj] = acc.get(jj, 0.0) + wk
        wl = w_leg[i]
        if wl > 1e-5:
            if x[i] >= 0.012:
                acc[lUL] = acc.get(lUL, 0.0) + wl
            elif x[i] <= -0.012:
                acc[rUL] = acc.get(rUL, 0.0) + wl
            else:
                acc[lUL] = acc.get(lUL, 0.0) + wl * 0.5
                acc[rUL] = acc.get(rUL, 0.0) + wl * 0.5
        top = sorted(acc.items(), key=lambda kv: -kv[1])[:4]
        tot = sum(v for _, v in top)
        for k in range(4):
            if k < len(top):
                new_j[i, k], new_w[i, k] = top[k][0], top[k][1] / tot
    return new_j.astype(j0.dtype), new_w.astype(w0.dtype)


def panties_pose_ease_deltas(pos: np.ndarray, nrm: np.ndarray) -> np.ndarray:
    """Rest-pose morph target `Ai_Panties_PoseEase` for the shell (builder frame: FRONT = -Z).

    The target lifts the center fork and gives the under-butt bridge a restrained outward ease.
    Side-panel expansion is deliberately disabled because it raised the leg-opening rim into
    the thighs; front-crest expansion is nearly zero for the same reason. Runtime only enables
    this target for measured walk/run modes; sit/spin stay at the static shell baseline until
    a pose-specific cloth/deformation solution is available.
    """
    x, y, z = pos[:, 0], pos[:, 1], pos[:, 2]
    ax = np.abs(x)

    def _sm(t: np.ndarray) -> np.ndarray:
        return t * t * (3.0 - 2.0 * t)

    delta = np.zeros_like(pos, dtype=np.float32)

    # (1) Center gusset / fork: lift UP and slightly forward out of the thigh sandwich
    fork = _sm(np.clip((0.889 - y) / 0.030, 0.0, 1.0)) * _sm(np.clip((0.075 - ax) / 0.050, 0.0, 1.0))
    delta[:, 1] += 0.021 * fork
    delta[:, 2] += -0.003 * fork

    # (2) Under-butt bridge (builder back = +Z): push outward along shell normal.
    # v13.1: emphasize the deep-fold bridge, which is the actual sit/spin failure zone.
    bf = _sm(np.clip((0.907 - y) / 0.050, 0.0, 1.0)) * _sm(np.clip((z - 0.012) / 0.055, 0.0, 1.0)) * _sm(np.clip((0.185 - ax) / 0.065, 0.0, 1.0))
    delta += (nrm * (0.018 * bf)[:, None]).astype(np.float32)
    delta[:, 1] += 0.007 * bf

    # (3) Side-panel expansion disabled: it lifted the leg-opening rim into the thighs and
    # regressed sit/spin OUTER<1mm counts. Leave the edge's designed silhouette untouched.

    # (4) Front crest: greatly reduced; the original broad inflation generated a rim bulge.
    cr = _sm(np.clip((y - 0.878) / 0.030, 0.0, 1.0)) * _sm(np.clip((-z - 0.004) / 0.050, 0.0, 1.0)) * _sm(np.clip((0.185 - ax) / 0.065, 0.0, 1.0))
    delta += (nrm * (0.0020 * cr)[:, None]).astype(np.float32)

    return delta


def build_3d_panties(pos_all, uv_all, j0_all, w0_all, p0_tris, joint_names):
    verts_y = pos_all[p0_tris][:, :, 1]
    tc = pos_all[p0_tris].mean(axis=1)
    mask = (verts_y.min(axis=1) >= 0.838) & (tc[:, 1] <= 0.935) & (np.abs(tc[:, 0]) <= 0.172)
    p, _, u, j, w, t = compact_submesh(pos_all, np.zeros_like(pos_all), uv_all, j0_all, w0_all, p0_tris[mask])
    skin_ref = (p.copy(), j.copy(), w.copy(), t.copy())

    p, n, u, j, w, t = weld_coincident_vertices(p, np.zeros_like(p), u, j, w, t)
    p, n, u, j, w, t = subdivide_skinned_once(p, n, u, j, w, t)
    p, n, u, j, w, t = subdivide_skinned_once(p, n, u, j, w, t)

    def panties_field(pts: np.ndarray) -> np.ndarray:
        x = pts[:, 0]
        y = pts[:, 1]
        z = pts[:, 2]
        front_w = np.clip((-z + 0.01) / 0.065, 0.0, 1.0)
        back_dip = np.clip((z - 0.02) / 0.06, 0.0, 1.0)
        y_top = 0.913 - 0.016 * front_w * np.exp(-((x / 0.068) ** 2)) - 0.005 * back_dip * np.exp(-((x / 0.055) ** 2))

        # C-infinity smooth center gusset (`sqrt(x^2 + 0.016^2) - 0.016` -> zero square step in back view!)
        r_lat = np.sqrt(x * x + 0.016 * 0.016) - 0.016
        t_lat = np.clip(r_lat / 0.118, 0.0, 1.0)
        smooth_f = 3.0 * (t_lat ** 2) - 2.0 * (t_lat ** 3)
        y_bot_front = 0.8455 + 0.0505 * (0.45 * t_lat + 0.55 * smooth_f)
        y_bot_back = 0.8465 + 0.0495 * (t_lat ** 1.32)
        back_blend = np.clip((z + 0.012) / 0.040, 0.0, 1.0)
        y_bot = (1.0 - back_blend) * y_bot_front + back_blend * y_bot_back
        return np.minimum(y_top - y, y - y_bot)

    pp, pn, pu, pj, pw, pt = slice_and_snap_isosurface(
        p, n, u, j, w, t, panties_field, skin_ref=skin_ref, fair_passes=7
    )

    px, py, pz = pp[:, 0], pp[:, 1], pp[:, 2]
    new_uv = np.zeros((len(pp), 2), dtype=np.float32)
    az = np.arctan2(px, -pz) / math.pi
    hip_ness = 1.0 - np.abs(np.abs(az) - 0.5) * 2.0
    new_uv[:, 0] = np.where(hip_ness > 0.45, 0.14, 0.50 + 0.16 * np.sin(az * math.pi))
    new_uv[:, 1] = np.clip(0.28 + (py - 0.845) * 5.2, 0.26, 0.72)

    r_lat_v = np.sqrt(px * px + 0.016 * 0.016) - 0.016
    t_lat_v = np.clip(r_lat_v / 0.118, 0.0, 1.0)
    yb_f = 0.8455 + 0.0505 * (0.45 * t_lat_v + 0.55 * (3 * t_lat_v**2 - 2 * t_lat_v**3))
    yb_b = 0.8465 + 0.0495 * (t_lat_v ** 1.32)
    bb_v = np.clip((pz + 0.012) / 0.040, 0.0, 1.0)
    y_bot_v = (1.0 - bb_v) * yb_f + bb_v * yb_b
    front_w = np.clip((-pz + 0.01) / 0.065, 0.0, 1.0)
    y_top_v = 0.913 - 0.016 * front_w * np.exp(-((px / 0.068) ** 2))

    trim_mask = (py > (y_top_v - 0.008)) | (py < (y_bot_v + 0.0055))
    new_uv[trim_mask, 1] = 0.10
    # Real underwear, not a second skin: rolled-edge waistband/leg openings (+5.0mm),
    # body shell at +3.7mm — and a +6.5mm BRIDGE over the crotch gusset so the shell
    # spans the fold instead of being squeezed onto the skin in deep hip flexion (sit/run/pirouette)!
    # Add a modest pose-safe stand-off so the fitted cloth shell remains a distinct
    # wardrobe layer through hip flexion; the rest-pose body stays unchanged.
    d_out = np.where(trim_mask, 0.0088, 0.0070).astype(np.float32)
    side_band = (np.abs(px) > 0.082) & (py < 0.922) & (py > 0.836)
    d_out = np.where(side_band, d_out + 0.0050, d_out).astype(np.float32)
    gusset = np.clip((0.874 - py) / 0.030, 0.0, 1.0) * np.clip((0.088 - np.abs(px)) / 0.046, 0.0, 1.0)
    smooth_g = gusset * gusset * (3.0 - 2.0 * gusset)
    # Under-butt band (builder back = +Z): bridge the glute crease in deep hip flexion.
    backfold = np.clip((0.895 - py) / 0.040, 0.0, 1.0) * np.clip((pz + 0.010) / 0.058, 0.0, 1.0) * np.clip((0.185 - np.abs(px)) / 0.062, 0.0, 1.0)
    smooth_bf = backfold * backfold * (3.0 - 2.0 * backfold)
    d_out = (d_out + 0.0090 * smooth_g + 0.0085 * smooth_bf).astype(np.float32)
    skin_n_ref = merge_topological_seams_and_normals(skin_ref[0], skin_ref[3])
    shell = solidify_3d_shell(
        pp,
        pn,
        new_uv,
        pj,
        pw,
        pt,
        d_inner=0.0026,
        d_outer=d_out,
        rim_uv=(0.12, 0.10),
        skin_guard=(skin_ref[0], skin_n_ref, skin_ref[3], 0.0080),
    )

    hips_idx = joint_names.index("J_Bip_C_Hips")
    front_pts = pp[(np.abs(px) < 0.014) & (pz < -0.04) & (py > 0.885)]
    front_z = float(front_pts[:, 2].min()) if len(front_pts) else -0.082
    bow = build_3d_satin_bow(np.array([0.0, 0.893, front_z - 0.0020], dtype=np.float32), 0.76, (0.06, 0.06, 0.24, 0.16), hips_idx)
    bp_b, bn_b, bu_b, _, _, bt_b = bow
    _, bj_b, bw_b = reproject_onto_skin_and_transfer_weights(bp_b, skin_ref[0], skin_ref[1], skin_ref[2], skin_ref[3], snap_positions=False)
    return concat_skinned_parts([shell, (bp_b, bn_b, bu_b, bj_b, bw_b, bt_b)])


# ---------------------------------------------------------------------------
# 6. SHEER BLACK NYLON STOCKINGS & RIGHT-THIGH DOUBLE GARTER
# ---------------------------------------------------------------------------

def build_3d_stockings(pos_all, uv_all, j0_all, w0_all, p0_tris, p1_tris, joint_names):
    """Sheer black thigh-high stockings (`ai_fullbody_concept.png`):
    maps front/back leg centers to `u = 0.50` (warm porcelain skin-peek sheen) and medial/lateral
    edges to `u = 0.12 / 0.88` (deep nylon shadow) + solid jet-black welt band at `Y = 0.635..0.662m`!"""
    leg_tris = np.vstack([
        p0_tris[pos_all[p0_tris].mean(axis=1)[:, 1] <= 0.690],
        p1_tris,
    ])
    p, _, u, j, w, t = compact_submesh(pos_all, np.zeros_like(pos_all), uv_all, j0_all, w0_all, leg_tris)
    skin_ref = (p.copy(), j.copy(), w.copy(), t.copy())

    p, n, u, j, w, t = weld_coincident_vertices(p, np.zeros_like(p), u, j, w, t)
    tc = p[t].mean(axis=1)
    # Keep 100% exact `Body.baked` triangulation & bone weights across knees, shins, ankles & feet (`Y <= 0.615m`)!
    hi_mask = tc[:, 1] > 0.615
    p_lo, n_lo, u_lo, j_lo, w_lo, t_lo = compact_submesh(p, n, u, j, w, t[~hi_mask])
    p_hi, n_hi, u_hi, j_hi, w_hi, t_hi = compact_submesh(p, n, u, j, w, t[hi_mask])
    p_hi, n_hi, u_hi, j_hi, w_hi, t_hi = slice_and_snap_isosurface(
        p_hi, n_hi, u_hi, j_hi, w_hi, t_hi, lambda pts: 0.660 - pts[:, 1], skin_ref=skin_ref, fair_passes=3
    )

    sp, sn, su, sj, sw, st = concat_skinned_parts([
        (p_lo, n_lo, u_lo, j_lo, w_lo, t_lo),
        (p_hi, n_hi, u_hi, j_hi, w_hi, t_hi),
    ])
    sp, sn, su, sj, sw, st = weld_coincident_vertices(sp, sn, su, sj, sw, st)

    sy = sp[:, 1]
    front_ness = np.abs(sn[:, 2])
    new_uv = np.zeros((len(sp), 2), dtype=np.float32)
    new_uv[:, 0] = np.clip(0.50 - 0.38 * (1.0 - front_ness), 0.08, 0.50)
    is_welt = sy >= 0.632
    new_uv[~is_welt, 1] = np.clip(0.26 + (sy[~is_welt] / 0.632) * 0.44, 0.26, 0.70)
    new_uv[is_welt, 1] = 0.86  # Solid opaque black top band!

    knee_zone = (sy >= 0.40) & (sy <= 0.55)
    d_out = np.where(is_welt, 0.0038, np.where(knee_zone, 0.0040, 0.0030)).astype(np.float32)
    skin_n_ref = merge_topological_seams_and_normals(skin_ref[0], skin_ref[3])
    return solidify_3d_shell(
        sp,
        sn,
        new_uv,
        sj,
        sw,
        st,
        d_inner=0.0016,
        d_outer=d_out,
        rim_uv=(0.12, 0.86),
        skin_guard=(skin_ref[0], skin_n_ref, skin_ref[3], 0.0016),
    )


def build_3d_garters(pos_all, uv_all, j0_all, w0_all, p0_tris, joint_names):
    """Sculpt Аи's canonical Asymmetric Right-Thigh Black Leather Strap + Double Vertical Buckle Straps
    (`ai_character_sheet.png` Front/Side: on her RIGHT thigh `X_gltf > 0` / `J_Bip_R_UpperLeg`)!"""
    tc = pos_all[p0_tris].mean(axis=1)
    mask = (tc[:, 1] >= 0.635) & (tc[:, 1] <= 0.755) & (tc[:, 0] > 0.0)
    p, _, u, j, w, t = compact_submesh(pos_all, np.zeros_like(pos_all), uv_all, j0_all, w0_all, p0_tris[mask])
    skin_ref = (p.copy(), j.copy(), w.copy(), t.copy())

    p, n, u, j, w, t = weld_coincident_vertices(p, np.zeros_like(p), u, j, w, t)
    p, n, u, j, w, t = subdivide_skinned_once(p, n, u, j, w, t)
    p, n, u, j, w, t = subdivide_skinned_once(p, n, u, j, w, t)

    def garter_field(pts: np.ndarray) -> np.ndarray:
        x = pts[:, 0]
        y = pts[:, 1]
        z = pts[:, 2]
        # Horizontal right-thigh leather band (`y in [0.702..0.722]`)
        f_ring = np.minimum(y - 0.702, 0.722 - y)
        # Two front/outer vertical garter straps (`x ~ 0.068` and `x ~ 0.112`, `z < -0.01`, `y in [0.654..0.708]`)
        s1 = 0.0065 - np.abs(x - 0.072)
        s2 = 0.0065 - np.abs(x - 0.114)
        f_vstraps = np.minimum(np.minimum(np.maximum(s1, s2), -0.012 - z), np.minimum(y - 0.654, 0.708 - y))
        return np.maximum(f_ring, f_vstraps)

    gp, gn, gu, gj, gw, gt = slice_and_snap_isosurface(
        p, n, u, j, w, t, garter_field, skin_ref=skin_ref, fair_passes=5
    )
    new_uv = np.full((len(gp), 2), 0.45, dtype=np.float32)  # Glossy black leather band!
    skin_n_ref = merge_topological_seams_and_normals(skin_ref[0], skin_ref[3])
    shell = solidify_3d_shell(
        gp,
        gn,
        new_uv,
        gj,
        gw,
        gt,
        d_inner=0.0040,
        d_outer=0.0062,
        rim_uv=(0.30, 0.45),
        skin_guard=(skin_ref[0], skin_n_ref, skin_ref[3], 0.0040),
    )

    r_leg_idx = joint_names.index("J_Bip_R_UpperLeg")
    buckles = []
    for sx in (0.072, 0.114):
        for sy in (0.712, 0.668):
            c_pts = gp[(np.abs(gp[:, 0] - sx) < 0.012) & (gp[:, 2] < -0.02) & (np.abs(gp[:, 1] - sy) < 0.012)]
            if len(c_pts):
                bc = c_pts[np.argmin(c_pts[:, 2])] + np.array([0.0, 0.0, -0.0032], dtype=np.float32)
                buckles.append(make_3d_box(bc, (0.0075, 0.0065, 0.0018), (0.88, 0.88, 0.96, 0.96), r_leg_idx))

    if buckles:
        bp_b, bn_b, bu_b, _, _, bt_b = concat_skinned_parts(buckles)
        _, bj_b, bw_b = reproject_onto_skin_and_transfer_weights(bp_b, skin_ref[0], skin_ref[1], skin_ref[2], skin_ref[3], snap_positions=False)
        return concat_skinned_parts([shell, (bp_b, bn_b, bu_b, bj_b, bw_b, bt_b)])
    return shell


# ---------------------------------------------------------------------------
# 7. TALL GLOSSY BLACK CHUNKY PLATFORM COMBAT BOOTS (`M_Ai_Boots_3D`) & SLEEVES
# ---------------------------------------------------------------------------

def build_3d_combat_boots_and_sleeves(
    vivi_gltf: dict,
    vivi_bin: bytes,
    pos_all: np.ndarray,
    uv_all: np.ndarray,
    j0_all: np.ndarray,
    w0_all: np.ndarray,
    p0_tris: np.ndarray,
    p1_tris: np.ndarray,
    canon_skin_joints: list[str],
) -> dict[str, tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray]]:
    """Build:
      - `boots`: Tall Glossy Black Platform Combat Boots (`Y = 0.00..0.245m`, 100% solid `OPAQUE` closed-toe
        `Vivi` lace-up vamp + chunky lugged platform sole + sculpted mid-calf leather shaft + 6 silver buckles!)
      - `sleeves`: Detachable solid gothic leather/lace arm warmers (`100% OPAQUE`, zero alpha holes!)
    """
    canon_j_map = {nm: idx for idx, nm in enumerate(canon_skin_joints)}

    # --- A. Platform Combat Boots (`M_Ai_Boots_3D`) ---
    vbody = vivi_gltf["meshes"][1]
    vskin = [vivi_gltf["skins"][n["skin"]] for n in vivi_gltf["nodes"] if n.get("mesh") == 1][0]
    vjoints = [vivi_gltf["nodes"][ji]["name"] for ji in vskin["joints"]]

    p5 = vbody["primitives"][5]
    vp_all = read_accessor(vivi_gltf, vivi_bin, p5["attributes"]["POSITION"])
    vn_all = read_accessor(vivi_gltf, vivi_bin, p5["attributes"]["NORMAL"])
    vu_all = read_accessor(vivi_gltf, vivi_bin, p5["attributes"]["TEXCOORD_0"])
    vj_all = read_accessor(vivi_gltf, vivi_bin, p5["attributes"]["JOINTS_0"])
    vw_all = read_accessor(vivi_gltf, vivi_bin, p5["attributes"]["WEIGHTS_0"])
    idx5 = read_accessor(vivi_gltf, vivi_bin, p5["indices"]).reshape(-1, 3)

    bp, bn, bu, vj5, vw5, bt5 = compact_submesh(vp_all, vn_all, vu_all, vj_all, vw_all, idx5)
    # Remap Vivi foot/leg joints -> canonical skin joints
    fb_foot = canon_j_map["J_Bip_L_Foot"]
    cj5 = np.zeros_like(vj5, dtype=np.uint16)
    cw5 = np.zeros_like(vw5, dtype=np.float32)
    for i in range(len(vj5)):
        acc: dict[int, float] = {}
        for k in range(4):
            wt = float(vw5[i, k])
            if wt > 1e-5:
                vname = vjoints[int(vj5[i, k])]
                target = canon_j_map.get(vname, fb_foot)
                acc[target] = acc.get(target, 0.0) + wt
        top = sorted(acc.items(), key=lambda kv: -kv[1])[:4] or [(fb_foot, 1.0)]
        s = sum(v for _, v in top) or 1.0
        for k, (ji, wt) in enumerate(top):
            cj5[i, k] = ji
            cw5[i, k] = wt / s

    # Inflate closed-toe boot vamp & thicken chunky platform sole (`Y = 0.00..0.145m`) cleanly outside stockings & feet!
    lower_leg_tris = np.vstack([
        p0_tris[pos_all[p0_tris].mean(axis=1)[:, 1] <= 0.285],
        p1_tris,
    ])
    ll_p, _, _, _, _, ll_t = compact_submesh(pos_all, np.zeros_like(pos_all), uv_all, j0_all, w0_all, lower_leg_tris)
    ll_n = merge_topological_seams_and_normals(ll_p, ll_t)

    bn_s = merge_topological_seams_and_normals(bp, bt5)
    sole_w = np.clip((0.038 - bp[:, 1]) / 0.038, 0.0, 1.0)
    bp_chunky = bp.copy()
    bp_chunky[:, 0] += bn_s[:, 0] * (0.0062 + 0.0045 * sole_w)
    bp_chunky[:, 2] += bn_s[:, 2] * (0.0062 + 0.0050 * sole_w)
    bp_chunky[:, 1] = np.where(bp[:, 1] < 0.012, 0.0, bp[:, 1] + 0.0035)
    bp_chunky = enforce_positive_skin_clearance(bp_chunky, ll_p, ll_n, 0.0052, skin_tris=ll_t)
    bn_chunky = merge_topological_seams_and_normals(bp_chunky, bt5)
    bu_vamp = np.full((len(bp_chunky), 2), 0.45, dtype=np.float32)
    bu_vamp[bp_chunky[:, 1] < 0.026, 1] = 0.12  # Chunky platform sole dark crimson-piped welt!

    # Sculpt mid-calf combat boot shaft (`Y = 0.118..0.248m`) directly from `Body_00_SKIN` lower shins!
    tc0 = pos_all[p0_tris].mean(axis=1)
    shin_mask = (tc0[:, 1] >= 0.115) & (tc0[:, 1] <= 0.265)
    sp, _, su, sj, sw, st = compact_submesh(pos_all, np.zeros_like(pos_all), uv_all, j0_all, w0_all, p0_tris[shin_mask])
    shin_ref = (sp.copy(), sj.copy(), sw.copy(), st.copy())
    sp, sn, su, sj, sw, st = weld_coincident_vertices(sp, np.zeros_like(sp), su, sj, sw, st)
    sp, sn, su, sj, sw, st = subdivide_skinned_once(sp, sn, su, sj, sw, st)

    sp, sn, su, sj, sw, st = slice_and_snap_isosurface(
        sp, sn, su, sj, sw, st, lambda pts: np.minimum(pts[:, 1] - 0.120, 0.246 - pts[:, 1]), skin_ref=shin_ref, fair_passes=5
    )
    shaft_uv = np.full((len(sp), 2), 0.45, dtype=np.float32)
    # Front silver lace-up column (`|x_local| < 0.014, z < -0.02`)
    leg_cx = np.where(sp[:, 0] >= 0, 0.080, -0.080)
    is_lace_front = (np.abs(sp[:, 0] - leg_cx) < 0.013) & (sp[:, 2] < -0.015)
    shaft_uv[is_lace_front, 0] = 0.90
    shaft_uv[is_lace_front, 1] = 0.90
    shin_n_ref = merge_topological_seams_and_normals(shin_ref[0], shin_ref[3])
    shaft_shell = solidify_3d_shell(
        sp,
        sn,
        shaft_uv,
        sj,
        sw,
        st,
        d_inner=0.0052,
        d_outer=0.0085,
        rim_uv=(0.30, 0.45),
        skin_guard=(shin_ref[0], shin_n_ref, shin_ref[3], 0.0052),
    )

    # Add 3 horizontal buckle straps + 6 metallic silver buckles on outer sides (`ai_fullbody_concept.png`!)
    boot_buckles = []
    l_leg_j = canon_j_map["J_Bip_L_LowerLeg"]
    r_leg_j = canon_j_map["J_Bip_R_LowerLeg"]
    for sgn, lj in ((-1.0, l_leg_j), (1.0, r_leg_j)):
        for by_lvl in (0.158, 0.194, 0.230):
            cand = sp[(sp[:, 0] * sgn > 0.045) & (np.abs(sp[:, 1] - by_lvl) < 0.015)]
            if len(cand):
                outer_pt = cand[np.argmax(cand[:, 0] * sgn)] + np.array([sgn * 0.0078, 0.0, -0.004], dtype=np.float32)
                boot_buckles.append(make_3d_box(outer_pt, (0.0028, 0.0075, 0.0098), (0.88, 0.88, 0.96, 0.96), lj))

    bp_bk, bn_bk, bu_bk, _, _, bt_bk = concat_skinned_parts(boot_buckles)
    _, bj_bk, bw_bk = reproject_onto_skin_and_transfer_weights(bp_bk, shin_ref[0], shin_ref[1], shin_ref[2], shin_ref[3], snap_positions=False)

    boots_full = concat_skinned_parts([
        (bp_chunky.astype(np.float32), bn_chunky.astype(np.float32), bu_vamp, cj5, cw5, bt5),
        shaft_shell,
        (bp_bk, bn_bk, bu_bk, bj_bk, bw_bk, bt_bk),
    ])

    # --- B. Solid Gothic Arm-Warmer Sleeves (`M_Ai_Sleeves_3D`, zero alpha holes!) ---
    arm_mask = (tc0[:, 1] >= 1.150) & (np.abs(tc0[:, 0]) >= 0.195) & (np.abs(tc0[:, 0]) <= 0.510)
    ap, _, au, aj, aw, at = compact_submesh(pos_all, np.zeros_like(pos_all), uv_all, j0_all, w0_all, p0_tris[arm_mask])
    arm_ref = (ap.copy(), aj.copy(), aw.copy(), at.copy())
    ap, an, au, aj, aw, at = weld_coincident_vertices(ap, np.zeros_like(ap), au, aj, aw, at)
    ap, an, au, aj, aw, at = subdivide_skinned_once(ap, an, au, aj, aw, at)
    ap, an, au, aj, aw, at = slice_and_snap_isosurface(
        ap, an, au, aj, aw, at, lambda pts: np.minimum(np.abs(pts[:, 0]) - 0.210, 0.498 - np.abs(pts[:, 0])), skin_ref=arm_ref, fair_passes=5
    )
    a_t = np.clip((np.abs(ap[:, 0]) - 0.210) / 0.288, 0.0, 1.0)
    flare = (0.004 + 0.014 * (a_t ** 2.2)).astype(np.float32)
    ap_f = ap + an * flare[:, None]
    an_f = merge_topological_seams_and_normals(ap_f, at)
    au_f = np.zeros((len(ap_f), 2), dtype=np.float32)
    au_f[:, 0] = 0.45
    au_f[:, 1] = np.where((a_t < 0.08) | (a_t > 0.88), 0.10, 0.45)
    arm_n_ref = merge_topological_seams_and_normals(arm_ref[0], arm_ref[3])
    sleeves_full = solidify_3d_shell(
        ap_f,
        an_f,
        au_f,
        aj,
        aw,
        at,
        d_inner=0.0022,
        d_outer=0.0046,
        rim_uv=(0.12, 0.10),
        skin_guard=(arm_ref[0], arm_n_ref, arm_ref[3], 0.0036),
    )

    return {"boots": boots_full, "sleeves": sleeves_full}


# ---------------------------------------------------------------------------
# Bespoke 1024x1024 Gothic-Rock PBR/MToon Texture Generators
# ---------------------------------------------------------------------------

def generate_crimson_croptop_texture(size: int = 1024) -> Image.Image:
    """Rich dark-crimson ribbed knit crop top texture (`ai_fullbody_concept.png`)."""
    yy, xx = np.mgrid[0:size, 0:size].astype(np.float32) / float(size)
    arr = np.zeros((size, size, 4), dtype=np.uint8)
    arr[:, :, 3] = 255

    rib = 0.90 + 0.10 * np.sin(xx * 180.0 * math.pi)
    fold = 0.88 + 0.14 * np.cos((yy - 0.45) * 4.0 * math.pi)
    base_rgb = np.array([138, 16, 44], dtype=np.float32)[None, None, :] * (rib * fold)[:, :, None]

    # Darker ruby double-ribbed elastic hem at `yy <= 0.14`
    hem = yy <= 0.14
    hem_rgb = np.array([96, 10, 32], dtype=np.float32)[None, None, :] * (0.86 + 0.16 * np.sin(xx * 240.0 * math.pi))[:, :, None]
    base_rgb[hem] = hem_rgb[hem]

    arr[:, :, :3] = np.clip(base_rgb, 0, 255).astype(np.uint8)
    return Image.fromarray(arr, "RGBA")


def generate_black_leather_hardware_texture(size: int = 1024) -> Image.Image:
    """Glossy jet-black biker leather / combat boot leather + brushed silver hardware quadrant (`xx>=0.82, yy>=0.82`)."""
    yy, xx = np.mgrid[0:size, 0:size].astype(np.float32) / float(size)
    arr = np.zeros((size, size, 4), dtype=np.uint8)
    arr[:, :, 3] = 255

    # Fine pebble leather grain + specular sheen
    grain = 0.92 + 0.08 * np.sin(xx * 210.0 * math.pi + np.cos(yy * 190.0 * math.pi))
    sheen = 1.0 + 0.35 * np.exp(-(((xx - 0.48) / 0.18) ** 2))
    leather = np.array([20, 18, 24], dtype=np.float32)[None, None, :] * (grain * sheen)[:, :, None]

    # Subtle crimson outsole welt stripe at `yy <= 0.16`
    welt = (yy >= 0.08) & (yy <= 0.13)
    leather[welt] = np.array([128, 18, 46], dtype=np.float32)

    # Brushed silver metal quadrant (`xx >= 0.82, yy >= 0.82`) for zippers, studs, buckles, O-ring & heart chain!
    hw = (xx >= 0.82) & (yy >= 0.82)
    spec = 0.86 + 0.16 * np.cos((xx - yy) * 55.0 * math.pi)
    leather[hw] = (np.array([224, 228, 238], dtype=np.float32)[None, None, :] * spec[:, :, None])[hw]

    arr[:, :, :3] = np.clip(leather, 0, 255).astype(np.uint8)
    return Image.fromarray(arr, "RGBA")


def generate_sheer_black_stocking_texture(size: int = 1024) -> Image.Image:
    """True sheer black nylon thigh-high stocking texture (`u -> 0.50` = warm skin sheen, `u -> 0.08` = black edge,
    `yy >= 0.80` = solid opaque black top welt band — matches `ai_fullbody_concept.png` 1:1!)."""
    yy, xx = np.mgrid[0:size, 0:size].astype(np.float32) / float(size)
    arr = np.zeros((size, size, 4), dtype=np.uint8)
    arr[:, :, 3] = 255

    # Center (`xx = 0.50`) lets 54% warm porcelain-mocha skin glow through smoky black nylon!
    sheer_t = np.clip((xx - 0.10) / 0.40, 0.0, 1.0) ** 1.35
    edge_black = np.array([18, 14, 20], dtype=np.float32)
    center_sheer = np.array([96, 68, 74], dtype=np.float32)
    col = edge_black[None, None, :] * (1.0 - sheer_t[:, :, None]) + center_sheer[None, None, :] * sheer_t[:, :, None]

    # Solid jet-black top welt band (`yy >= 0.78`)
    welt = yy >= 0.78
    col[welt] = np.array([16, 13, 19], dtype=np.float32)

    # Silver hardware quadrant (`xx >= 0.82, yy >= 0.82`)
    hw = (xx >= 0.82) & (yy >= 0.82)
    col[hw] = np.array([220, 224, 235], dtype=np.float32)

    arr[:, :, :3] = np.clip(col, 0, 255).astype(np.uint8)
    return Image.fromarray(arr, "RGBA")


def generate_gothic_lace_garment_texture(
    size: int = 1024,
    lace_rgb: tuple[int, int, int] = (16, 12, 20),
    satin_rgb: tuple[int, int, int] = (146, 20, 52),
    metal_rgb: tuple[int, int, int] = (220, 222, 234),
) -> Image.Image:
    yy, xx = np.mgrid[0:size, 0:size].astype(np.float32) / float(size)
    arr = np.zeros((size, size, 4), dtype=np.uint8)
    arr[:, :, 3] = 255

    silk_luster = 0.90 + 0.12 * np.cos((xx - 0.5) * 3.5 * math.pi) + 0.06 * np.sin(yy * 18.0 * math.pi)
    silk_col = np.array(lace_rgb, dtype=np.float32)[None, None, :] * silk_luster[:, :, None]

    wing_w = np.clip((np.abs(xx - 0.5) - 0.22) / 0.06, 0.0, 1.0)
    lace_zone = wing_w[:, :, None]
    ang1 = xx * 34.0 * math.pi + 1.8 * np.sin(yy * 22.0 * math.pi)
    ang2 = yy * 30.0 * math.pi + 1.8 * np.cos(xx * 26.0 * math.pi)
    vine = np.clip(0.5 + 0.5 * np.sin(ang1) * np.sin(ang2), 0.0, 1.0)
    tulle_bg = np.array([34, 24, 38], dtype=np.float32)[None, None, :]
    emb_fg = np.array([11, 8, 15], dtype=np.float32)[None, None, :]
    lace_panel = tulle_bg * (1.0 - (vine ** 1.6)[:, :, None]) + emb_fg * ((vine ** 1.6)[:, :, None])

    body_col = silk_col * (1.0 - lace_zone) + lace_panel * lace_zone
    arr[:, :, :3] = np.clip(body_col, 0, 255).astype(np.uint8)

    satin_band = yy <= 0.20
    sheen = 0.82 + 0.22 * np.sin(yy * 32.0 * math.pi)
    s_col = np.clip(np.array(satin_rgb, dtype=np.float32)[None, None, :] * sheen[:, :, None], 0, 255)
    arr[satin_band, :3] = s_col[satin_band].astype(np.uint8)

    hw_mask = (xx >= 0.82) & (yy >= 0.82)
    spec = 0.84 + 0.18 * np.cos((xx - yy) * 50.0 * math.pi)
    m_col = np.clip(np.array(metal_rgb, dtype=np.float32)[None, None, :] * spec[:, :, None], 0, 255)
    arr[hw_mask, :3] = m_col[hw_mask].astype(np.uint8)
    return Image.fromarray(arr, "RGBA")


def export_standalone_garment_glb(out_path: Path, mesh_name: str, mat_name: str, tex_im: Image.Image, geom):
    pos, nrm, uv, _, _, tris = geom
    buf = io.BytesIO()
    tex_im.resize((512, 512), Image.Resampling.LANCZOS).save(buf, format="PNG", optimize=True)
    png_b = buf.getvalue()

    bin_chunks = bytearray()
    bvs, accs = [], []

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
        "asset": {"version": "2.0", "generator": "Ai-3D-Garment-Sculptor-v12.0"},
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": [{"name": mesh_name, "mesh": 0}],
        "meshes": [{"name": mesh_name, "primitives": [{"attributes": {"POSITION": i_pos, "NORMAL": i_nrm, "TEXCOORD_0": i_uv}, "indices": i_idx, "material": 0}]}],
        "materials": [{"name": mat_name, "doubleSided": True, "pbrMetallicRoughness": {"baseColorTexture": {"index": 0}, "metallicFactor": 0.08, "roughnessFactor": 0.65}}],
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
