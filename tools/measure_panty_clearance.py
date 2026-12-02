#!/usr/bin/env python3
"""Ground-truth clearance of `M_Ai_Panties_3D` shell vs the body skin SURFACE (unsigned).

The vertex-normal test in measure_clearance.py is noisy in fold regions (under-butt, groin):
this script computes exact point-to-triangle distances against the full 7796-vert body triangle
soup baked in the dump. Reports: min distance, count of verts closer than `thresh` mm to skin.

Usage: measure_panty_clearance.py dump.json dump.bin [threshold_mm]
"""
import json, struct, sys
import numpy as np
from scipy.spatial import cKDTree


BODY_CENTER = None


def ptri_min_dist_signed(P, T, triN):
    """Returns (dist, signed_dist): sign via per-tri oriented normal (oriented away from body centroid)."""
    A = T[:, 0]; B = T[:, 1]; C = T[:, 2]
    AB = B - A; AC = C - A; BC = C - B
    AP = P - A
    d1 = np.einsum("nh,nh->n", AB, AP); d2 = np.einsum("nh,nh->n", AC, AP)
    BP = P - B
    d3 = np.einsum("nh,nh->n", AB, BP); d4 = np.einsum("nh,nh->n", AC, BP)
    CP = P - C
    d5 = np.einsum("nh,nh->n", AB, CP); d6 = np.einsum("nh,nh->n", AC, CP)
    out = np.empty(len(P), dtype=np.float64)
    q = np.empty_like(P)

    mA = (d1 <= 0) & (d2 <= 0)
    mB = (d3 >= 0) & (d4 <= d3)
    vc = d1 * d4 - d3 * d2
    mAB = (vc <= 0) & (d1 >= 0) & (d3 <= 0)
    mC = (d6 >= 0) & (d5 <= d6)
    vb = d5 * d2 - d1 * d6
    mAC = (vb <= 0) & (d2 >= 0) & (d6 <= 0)
    va = d3 * d6 - d5 * d4
    mBC = (va <= 0) & ((d4 - d3) >= 0) & ((d5 - d6) >= 0)
    mIn = ~(mA | mB | mAB | mC | mAC | mBC)

    out[mA] = np.linalg.norm(AP[mA], axis=1); q[mA] = A[mA]
    out[mB] = np.linalg.norm(BP[mB], axis=1); q[mB] = B[mB]
    t = (d1[mAB] / np.maximum(d1[mAB] - d3[mAB], 1e-12))[:, None]
    q[mAB] = A[mAB] + AB[mAB] * t; out[mAB] = np.linalg.norm(P[mAB] - q[mAB], axis=1)
    out[mC] = np.linalg.norm(CP[mC], axis=1); q[mC] = C[mC]
    t = (d2[mAC] / np.maximum(d2[mAC] - d6[mAC], 1e-12))[:, None]
    q[mAC] = A[mAC] + AC[mAC] * t; out[mAC] = np.linalg.norm(P[mAC] - q[mAC], axis=1)
    t = ((d4[mBC] - d3[mBC]) / np.maximum((d4[mBC] - d3[mBC]) + (d5[mBC] - d6[mBC]), 1e-12))[:, None]
    q[mBC] = B[mBC] + BC[mBC] * t; out[mBC] = np.linalg.norm(P[mBC] - q[mBC], axis=1)
    denom = np.maximum(va[mIn] + vb[mIn] + vc[mIn], 1e-12)
    v = vb[mIn] / denom; w = vc[mIn] / denom
    q[mIn] = A[mIn] + AB[mIn] * v[:, None] + AC[mIn] * w[:, None]
    out[mIn] = np.linalg.norm(P[mIn] - q[mIn], axis=1)
    sd = np.einsum("nh,nh->n", P - q, triN)
    return out, sd


def ptri_min_dist(P, T):
    A = T[:, 0]; B = T[:, 1]; C = T[:, 2]
    AB = B - A; AC = C - A
    AP = P - A
    d1 = np.einsum("nh,nh->n", AB, AP); d2 = np.einsum("nh,nh->n", AC, AP)
    BP = P - B
    d3 = np.einsum("nh,nh->n", AB, BP); d4 = np.einsum("nh,nh->n", AC, BP)
    CP = P - C
    d5 = np.einsum("nh,nh->n", AB, CP); d6 = np.einsum("nh,nh->n", AC, CP)
    BC = C - B
    out = np.empty(len(P), dtype=np.float64)

    mA = (d1 <= 0) & (d2 <= 0)
    mB = (d3 >= 0) & (d4 <= d3)
    vc = d1 * d4 - d3 * d2
    mAB = (vc <= 0) & (d1 >= 0) & (d3 <= 0)
    mC = (d6 >= 0) & (d5 <= d6)
    vb = d5 * d2 - d1 * d6
    mAC = (vb <= 0) & (d2 >= 0) & (d6 <= 0)
    va = d3 * d6 - d5 * d4
    mBC = (va <= 0) & ((d4 - d3) >= 0) & ((d5 - d6) >= 0)
    mIn = ~(mA | mB | mAB | mC | mAC | mBC)

    out[mA] = np.linalg.norm(AP[mA], axis=1)
    out[mB] = np.linalg.norm(BP[mB], axis=1)
    t = (d1[mAB] / np.maximum(d1[mAB] - d3[mAB], 1e-12))[:, None]
    out[mAB] = np.linalg.norm(P[mAB] - (A[mAB] + AB[mAB] * t), axis=1)
    out[mC] = np.linalg.norm(CP[mC], axis=1)
    t = (d2[mAC] / np.maximum(d2[mAC] - d6[mAC], 1e-12))[:, None]
    out[mAC] = np.linalg.norm(P[mAC] - (A[mAC] + AC[mAC] * t), axis=1)
    t = ((d4[mBC] - d3[mBC]) / np.maximum((d4[mBC] - d3[mBC]) + (d5[mBC] - d6[mBC]), 1e-12))[:, None]
    out[mBC] = np.linalg.norm(P[mBC] - (B[mBC] + BC[mBC] * t), axis=1)
    denom = np.maximum(va[mIn] + vb[mIn] + vc[mIn], 1e-12)
    v = vb[mIn] / denom; w = vc[mIn] / denom
    out[mIn] = np.linalg.norm(P[mIn] - (A[mIn] + AB[mIn] * v[:, None] + AC[mIn] * w[:, None]), axis=1)
    return out


def main():
    jpath, bpath = sys.argv[1], sys.argv[2]
    thresh_mm = float(sys.argv[3]) if len(sys.argv) > 3 else 3.0
    meta = json.loads(open(jpath).read())
    data = open(bpath, "rb").read()
    prims = []
    for p in meta["primitives"]:
        n = p["vertexCount"]
        base = {"matName": p["matName"], "vc": n}
        base["pos"] = np.frombuffer(data, dtype=np.float32, count=n * 3, offset=p["posOffset"]).reshape(n, 3).astype(np.float64)
        base["idx"] = np.frombuffer(data, dtype=np.uint32, count=p["indexCount"], offset=p["idxOffset"])
        prims.append(base)

    body_prims = [p for p in prims if p["vc"] == 7796]
    assert body_prims, "no body buffer"
    ref = body_prims[0]["pos"]
    tri_list = []
    for p in body_prims:
        tri_list.append(p["idx"].reshape(-1, 3))
    body_tris = np.vstack(tri_list)
    # world positions are identical across the 7796-vert copies (same vertex order)
    cent = ref[body_tris].mean(axis=1)
    tree = cKDTree(cent)

    pant = next(p for p in prims if "Panties" in p["matName"])
    PP = pant["pos"]
    tris_xyz = ref[body_tris]
    # orient face normals outward: compare against body centroid per triangle
    bc = ref.mean(axis=0)
    tn = np.cross(tris_xyz[:, 1] - tris_xyz[:, 0], tris_xyz[:, 2] - tris_xyz[:, 0])
    tn /= np.maximum(np.linalg.norm(tn, axis=1, keepdims=True), 1e-12)
    outward_ref = tris_xyz.mean(axis=1) - bc
    flip = np.einsum("nh,nh->n", tn, outward_ref) < 0
    tn[flip] *= -1.0
    best = np.full(len(PP), np.inf)
    best_sd = np.zeros(len(PP))
    k = 24
    _, cand = tree.query(PP, k=k)
    for j in range(cand.shape[1]):
        ti = cand[:, j]
        d, sd = ptri_min_dist_signed(PP, tris_xyz[ti], tn[ti])
        upd = d < best
        best_sd = np.where(upd, sd, best_sd)
        best = np.minimum(best, d)
    outer = best_sd >= 0
    print(f"panty verts          : {len(PP)}  (outer {int(outer.sum())} / inner {int((~outer).sum())})")
    o = best[outer]
    print(f"OUTER min dist       : {o.min()*1000:.2f} mm")
    for t in (1.0, 2.0, 3.0, 4.0, 5.0):
        print(f"OUTER verts < {t:.1f}mm    : {int((o < t/1000).sum())}")
    # localize worst outer verts
    o_idx = np.where(outer)[0]
    bo = best[outer]
    po = PP[o_idx]
    ybot, ytop = 0.8455, 0.913
    for t in (1.0, 2.0):
        sel = bo < t/1000
        if sel.sum():
            ys = po[sel, 1]; zs = po[sel, 2]; xs = po[sel, 0]
            near_open = ((np.abs(ys - ybot) < 0.012) | (np.abs(ys - ytop) < 0.012)).mean()
            print(f"OUTER<{t}mm n={int(sel.sum())}  y[{ys.min():.3f}..{ys.max():.3f}] z[{zs.min():.3f}..{zs.max():.3f}] x|.|max={np.abs(xs).max():.3f}  frac near rim openings={near_open:.2f}")
    inn = best[~outer]
    print(f"INNER min dist       : {inn.min()*1000:.2f} mm (hidden under skin by design)")
    OUTER_MIN = o.min()*1000
    print(f"panty verts          : {len(PP)}")
    print(f"min dist to skin     : {best.min()*1000:.2f} mm")
    for t in (1.0, 2.0, 3.0, 4.0, 5.0):
        print(f"verts < {t:.1f}mm         : {int((best < t/1000).sum())}")
    print(f"verts < thresh {thresh_mm}mm : {int((best < thresh_mm/1000).sum())}")


if __name__ == "__main__":
    main()
