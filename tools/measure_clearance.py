#!/usr/bin/env python3
"""
Geometric clearance / interpenetration audit for posed dumps (tools/dump_posed_vrm.mjs output).

Metrics per dump (millimetres):
  armR/armL  vs torso  : min dist, #arm verts < 5mm, #arm verts INSIDE torso (nearest-body-surface
                         signed depth < 0), max penetration depth
  legL       vs legR   : min dist, #verts INSIDE opposite leg, max penetration
  panties    vs body   : #panties verts INSIDE body, max penetration depth, min dist

Usage: measure_clearance.py dump.json dump.bin [dump2.json dump2.bin ...]
"""
import json, struct, sys, re
import numpy as np
from scipy.spatial import cKDTree

GLB = "/home/user/live2d/preview/assets/vrm/Ai_Canonical_3D.vrm"
raw = open(GLB, "rb").read()
c0 = struct.unpack_from("<I", raw, 12)[0]
GLTF = json.loads(raw[20:20 + c0])
BIN_START = 20 + c0 + 8
NODES = GLTF["nodes"]
SKINS = GLTF["skins"]
ACCESSORS = GLTF["accessors"]
BUFFERS = GLTF["bufferViews"]
BUFFER = BIN_START  # single .bin chunk


def read_accessor(ai):
    a = ACCESSORS[ai]
    bv = BUFFERS[a["bufferView"]]
    off = BUFFER + bv.get("byteOffset", 0) + a.get("byteOffset", 0)
    n = a["count"]
    t = a["type"]
    ctype = a["componentType"]
    comp = {5126: np.float32, 5123: np.uint16, 5125: np.uint32, 5121: np.uint8}[ctype]
    size = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}[t]
    return np.frombuffer(raw, dtype=comp, count=n * size, offset=off).reshape(n, size).copy()


# Body node -> skin index
body_skin = next(n["skin"] for n in NODES if n.get("name") == "Body")
joint_names = [NODES[j].get("name", "?") for j in SKINS[body_skin]["joints"]]

body_mesh = GLTF["meshes"][1]
prim0 = body_mesh["primitives"][0]
JOINTS = read_accessor(prim0["attributes"]["JOINTS_0"]).astype(np.int64)
WEIGHTS = read_accessor(prim0["attributes"]["WEIGHTS_0"]).astype(np.float32)
assert JOINTS.shape[0] == 7796

JOINT_SET = {name: i for i, name in enumerate(joint_names)}


def side_of(name):
    if re.search(r"J_(Bip|Sec)_R_", name):
        return "R"
    if re.search(r"J_(Bip|Sec)_L_", name):
        return "L"
    return "C"


def dom_joint(v):
    best_w, best_name = -1.0, None
    for k in range(4):
        w = WEIGHTS[v, k]
        if w > best_w:
            best_w, best_name = w, joint_names[JOINTS[v, k]]
    return best_name


def classify():
    armL = np.zeros(7796, bool); armR = np.zeros(7796, bool)
    legL = np.zeros(7796, bool); legR = np.zeros(7796, bool)
    for v in range(7796):
        jn = dom_joint(v)
        if jn is None:
            continue
        side = side_of(jn)
        if re.search(r"(Shoulder|UpperArm|LowerArm|Hand)", jn):
            if side == "L": armL[v] = True
            elif side == "R": armR[v] = True
        elif re.search(r"(UpperLeg|LowerLeg|Foot|ToeBase)", jn):
            if side == "L": legL[v] = True
            elif side == "R": legR[v] = True
    return armL, armR, legL, legR


ARML, ARMR, LEGL, LEGR = classify()
TORSO = ~(ARML | ARMR | LEGL | LEGR)
print(f"verts: armL={ARML.sum()} armR={ARMR.sum()} legL={LEGL.sum()} legR={LEGR.sum()} torso+other={TORSO.sum()}", flush=True)


def load_dump(jpath, bpath):
    meta = json.loads(open(jpath).read())
    data = open(bpath, "rb").read()
    prims = []
    for p in meta["primitives"]:
        n = p["vertexCount"]
        pos = np.frombuffer(data, dtype=np.float32, count=n * 3, offset=p["posOffset"]).reshape(n, 3)
        nrm = np.frombuffer(data, dtype=np.float32, count=n * 3, offset=p["nrmOffset"]).reshape(n, 3)
        prims.append({"meshName": p["meshName"], "matName": p["matName"], "pos": pos, "nrm": nrm,
                      "vc": n})
    return prims


def analyze(jpath, bpath):
    prims = load_dump(jpath, bpath)
    body_prims = [p for p in prims if p["vc"] == 7796]
    assert body_prims, "no shared body buffer found"
    bp = body_prims[0]
    P = bp["pos"]; N = bp["nrm"]
    tree_torso = cKDTree(P[TORSO])
    tree_body = cKDTree(P)
    torso_nrm = N[TORSO]

    panties = next((p for p in prims if "Panties" in p["matName"]), None)
    out = {}

    for tag, mask in (("armL", ARML), ("armR", ARMR)):
        AP = P[mask]
        d, idx = tree_torso.query(AP, k=1)
        tn = torso_nrm[idx]
        depth = np.einsum("ij,ij->i", tn, P[mask] - P[TORSO][idx])  # >0 = p outside, along outward normal
        near = d < 0.008
        inside = near & (depth < 0)  # only trust the normal test near the surface
        out[tag] = (d.min() * 1000, int((d < 0.005).sum()), int(inside.sum()),
                    float((-depth[inside]).max() * 1000) if inside.any() else 0.0)

    for tag, a, b in (("legL_vs_R", LEGL, LEGR), ("legR_vs_L", LEGR, LEGL)):
        AL = cKDTree(P[b])
        d, idx = AL.query(P[a], k=1)
        nrm_b = N[b][idx]
        depth = np.einsum("ij,ij->i", nrm_b, P[a] - P[b][idx])
        near = d < 0.008
        inside = near & (depth < 0)
        out[tag] = (d.min() * 1000, int((d < 0.003).sum()), int(inside.sum()),
                    float((-depth[inside]).max() * 1000) if inside.any() else 0.0)

    if panties is not None:
        PP = panties["pos"]
        d, idx = tree_body.query(PP, k=1)
        nrm_b = N[idx]
        depth = np.einsum("ij,ij->i", nrm_b, PP - P[idx])
        near = d < 0.008
        inside = near & (depth < 0)
        out["panties"] = (d.min() * 1000, int((d < 0.003).sum()), int(inside.sum()),
                          float((-depth[inside]).max() * 1000) if inside.any() else 0.0)
    return out



def ptri_min_dist(P, T):
    """Ericson 5.1.5 ClosestPtPointTriangle (vectorized). P: (N,3) query points, T: (M,3,3) tris.
    Returns (N,) distances and (N,) closest points."""
    A = T[:, 0]; B = T[:, 1]; C = T[:, 2]
    AB = B - A; AC = C - A
    # Per-query-point vs each tri: broadcast
    AP = P[:, None, :] - A[None, :, :]
    d1 = np.einsum("nmh,nmh->nm", AB[None, :], AP)
    d2 = np.einsum("nmh,nmh->nm", AC[None, :], AP)
    BP = P[:, None, :] - B[None, :]
    d3 = np.einsum("nmh,nmh->nm", AB[None, :], BP)
    d4 = np.einsum("nmh,nmh->nm", AC[None, :], BP)
    CP = P[:, None, :] - C[None, :]
    d5 = np.einsum("nmh,nmh->nm", AB[None, :], CP)
    d6 = np.einsum("nmh,nmh->nm", AC[None, :], CP)

    # region masks (first matching wins, Ericson order)
    mA = (d1 <= 0) & (d2 <= 0)
    mB = (d3 >= 0) & (d4 <= d3)
    vc = d1 * d4 - d3 * d2
    mAB = (vc <= 0) & (d1 >= 0) & (d3 <= 0)
    mC = (d6 >= 0) & (d5 <= d6)
    vb = d5 * d2 - d1 * d6
    mAC = (vb <= 0) & (d2 >= 0) & (d6 <= 0)
    va = d3 * d6 - d5 * d4
    mBC = (va <= 0) & ((d4 - d3) >= 0) & ((d5 - d6) >= 0)

    q = np.empty_like(AP)
    # A
    q[mA] = A[None, :, :].repeat(len(P), 0)[mA]
    # B
    q[mB] = B[None, :, :].repeat(len(P), 0)[mB]
    # AB edge
    t = (d1[mAB] / np.maximum(d1[mAB] - d3[mAB], 1e-12))[:, None]
    q[mAB] = A[None, :, :].repeat(len(P), 0)[mAB] + AB[None, :, :].repeat(len(P), 0)[mAB] * t
    # C
    q[mC] = C[None, :, :].repeat(len(P), 0)[mC]
    # AC edge
    t = (d2[mAC] / np.maximum(d2[mAC] - d6[mAC], 1e-12))[:, None]
    q[mAC] = A[None, :, :].repeat(len(P), 0)[mAC] + AC[None, :, :].repeat(len(P), 0)[mAC] * t
    # BC edge
    t = ((d4[mBC] - d3[mBC]) / np.maximum((d4[mBC] - d3[mBC]) + (d5[mBC] - d6[mBC]), 1e-12))[:, None]
    q[mBC] = B[None, :, :].repeat(len(P), 0)[mBC] + (C - B)[None, :, :].repeat(len(P), 0)[mBC] * t
    # interior
    mIn = ~(mA | mB | mAB | mC | mAC | mBC)
    denom = va[mIn] + vb[mIn] + vc[mIn]
    v = vb[mIn] / np.maximum(denom, 1e-12)
    w = vc[mIn] / np.maximum(denom, 1e-12)
    q[mIn] = A[None, :, :].repeat(len(P), 0)[mIn] + AB[None, :, :].repeat(len(P), 0)[mIn] * v[:, None] + AC[None, :, :].repeat(len(P), 0)[mIn] * w[:, None]
    dist = np.linalg.norm(P[:, None, :] - q, axis=2)
    return dist, q


def surface_signed_clearance(P, Nl, tris_xyz, cand_tree, cand_xyz, k=32):
    """Signed clearance of points P to triangle soup; sign from nearest triangle's face normal."""
    d, idx = cand_tree.query(P, k=k)  # (N,k) indices into cand_xyz / tris_xyz
    best_d = np.full(len(P), np.inf)
    best_sign = np.ones(len(P))
    tri_n = np.cross(tris_xyz[:, 1] - tris_xyz[:, 0], tris_xyz[:, 2] - tris_xyz[:, 0])
    tri_n /= np.maximum(np.linalg.norm(tri_n, axis=1, keepdims=True), 1e-12)
    for j in range(idx.shape[1]):
        ti = idx[:, j]
        T = tris_xyz[ti]  # (N,3,3)
        dist, q = ptri_min_dist(P, T)
        dist = np.einsum("nm->n", dist.reshape(len(P), 1)) if dist.ndim == 2 else dist
        # sign via face normal of candidate tri
        sign = np.sign(np.einsum("nh,nh->n", P - q[:, 0], tri_n[ti]))
        upd = dist < best_d
        best_d = np.where(upd, dist, best_d)
        best_sign = np.where(upd, sign, best_sign)
    return best_d, best_sign


def fmt(r):
    return f"min={r[0]:.1f}mm  near<3/5mm={r[1]}  inside={r[2]}  maxPen={r[3]:.1f}mm"


if __name__ == "__main__":
    args = sys.argv[1:]
    for jpath, bpath in zip(args[::2], args[1::2]):
        print("=" * 88)
        print(jpath)
        res = analyze(jpath, bpath)
        for k in ("armR", "armL", "legL_vs_R", "legR_vs_L", "panties"):
            if k in res:
                print(f"  {k:10s} {fmt(res[k])}")
