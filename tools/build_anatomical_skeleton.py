#!/usr/bin/env python3
"""Build `preview/assets/vrm/Ai_Anatomical_Skeleton_3D.glb` from `Free Pack - Human Skeleton`
aligned & segmented to Аи's (`Ai_Canonical_3D.vrm`) exact 54-bone VRM0 humanoid rig!

Filters out duplicate inverted toon-outline shells (`volume < 0`), classifies all 203 true
anatomical bone components (cranium, mandible, cervical/thoracic/lumbar vertebrae, ribs, sternum,
clavicles, scapulae, humeri, radii, ulnae, carpals/phalanges, ilia/pelvis, sacrum, femurs,
patellae, tibiae, fibulae, tarsals/metatarsals) into local humanoid bone coordinates so
`VrmCharacterViewport` attaches real 3D anatomical bones directly to `vrm.humanoid`!
"""

from __future__ import annotations

import json
import math
import struct
from pathlib import Path

import numpy as np


ROOT = Path(__file__).resolve().parent.parent
OBJ_PATH = ROOT / "Free Pack - Human Skeleton" / "free_pack_human_skeleton.obj"
VRM_PATH = ROOT / "preview" / "assets" / "vrm" / "Ai_Canonical_3D.vrm"
OUT_GLB = ROOT / "preview" / "assets" / "vrm" / "Ai_Anatomical_Skeleton_3D.glb"


def load_vrm_world_bones(vrm_path: Path) -> dict[str, np.ndarray]:
    """Return VRM0 rotated world rest positions (`X_w = -X_gltf, Y_w = Y_gltf, Z_w = -Z_gltf`) of humanoid bones."""
    raw = vrm_path.read_bytes()
    jlen = struct.unpack_from("<I", raw, 12)[0]
    gltf = json.loads(raw[20 : 20 + jlen].decode("utf-8"))
    nodes = gltf["nodes"]
    parents = {c: i for i, n in enumerate(nodes) for c in n.get("children", [])}

    def wpos_gltf(ni: int) -> np.ndarray:
        p = np.array(nodes[ni].get("translation", [0.0, 0.0, 0.0]), dtype=np.float64)
        cur = ni
        while cur in parents:
            cur = parents[cur]
            p = p + np.array(nodes[cur].get("translation", [0.0, 0.0, 0.0]), dtype=np.float64)
        return p

    out: dict[str, np.ndarray] = {}
    for hb in gltf["extensions"]["VRM"]["humanoid"]["humanBones"]:
        g = wpos_gltf(hb["node"])
        # VRM0Utils.rotateVRM0 rotates scene 180 deg around Y: (x, y, z) -> (-x, y, -z)
        out[hb["bone"]] = np.array([-g[0], g[1], -g[2]], dtype=np.float64)
    return out


def rotation_between(u: np.ndarray, v: np.ndarray) -> np.ndarray:
    """3x3 rotation matrix mapping unit vector `u` onto unit vector `v`."""
    u = u / np.linalg.norm(u)
    v = v / np.linalg.norm(v)
    c = float(np.clip(np.dot(u, v), -1.0, 1.0))
    if c > 0.99999:
        return np.eye(3, dtype=np.float64)
    if c < -0.99999:
        ortho = np.array([1.0, 0.0, 0.0]) if abs(u[0]) < 0.9 else np.array([0.0, 1.0, 0.0])
        ax = np.cross(u, ortho)
        ax /= np.linalg.norm(ax)
        return 2.0 * np.outer(ax, ax) - np.eye(3)
    ax = np.cross(u, v)
    s = np.linalg.norm(ax)
    ax /= s
    K = np.array([[0, -ax[2], ax[1]], [ax[2], 0, -ax[0]], [-ax[1], ax[0], 0]], dtype=np.float64)
    return np.eye(3) + s * K + (1.0 - c) * (K @ K)


def compute_smooth_normals(pos: np.ndarray, tris: np.ndarray) -> np.ndarray:
    v0, v1, v2 = pos[tris[:, 0]], pos[tris[:, 1]], pos[tris[:, 2]]
    fn = np.cross(v1 - v0, v2 - v0)
    vn = np.zeros_like(pos, dtype=np.float64)
    np.add.at(vn, tris[:, 0], fn)
    np.add.at(vn, tris[:, 1], fn)
    np.add.at(vn, tris[:, 2], fn)
    ln = np.linalg.norm(vn, axis=1, keepdims=True)
    return np.where(ln > 1e-12, vn / np.maximum(ln, 1e-12), np.array([0.0, 1.0, 0.0])).astype(np.float32)


def main() -> None:
    if not OBJ_PATH.exists():
        raise FileNotFoundError(f"Missing {OBJ_PATH}")

    ai_bones = load_vrm_world_bones(VRM_PATH)
    vs, fs = [], []
    with OBJ_PATH.open("r", errors="ignore") as f:
        for line in f:
            if line.startswith("v "):
                p = line.split()
                vs.append([float(p[1]), float(p[2]), float(p[3])])
            elif line.startswith("f "):
                idx = [int(tok.split("/")[0]) - 1 for tok in line.split()[1:]]
                for i in range(1, len(idx) - 1):
                    fs.append([idx[0], idx[i], idx[i + 1]])

    v = np.asarray(vs, dtype=np.float64)
    tris = np.asarray(fs, dtype=np.int32)

    # Scale raw skeleton to match Ai's crown height (`head + 0.145m` ~ `1.545m`)
    target_h = float(ai_bones["head"][1] + 0.135)
    s = target_h / (v[:, 1].max() - v[:, 1].min())
    vn = (v - np.array([0.0, v[:, 1].min(), 0.0])) * s

    # Connected components & signed volume check (discard inverted negative-volume outline shells!)
    parent = np.arange(len(vn))

    def find(x: int) -> int:
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    for a, b, c in tris:
        ra, rb, rc = find(int(a)), find(int(b)), find(int(c))
        parent[rb] = ra
        parent[rc] = ra

    comp_tris: dict[int, list[int]] = {}
    for ti, (a, _, _) in enumerate(tris):
        comp_tris.setdefault(find(int(a)), []).append(ti)

    kept_by_bone: dict[str, list[np.ndarray]] = {}

    # Source skeleton joint landmarks in scaled space (`+X` left, `+Y` up, `+Z` front):
    # Arms hang in A-pose: shoulder `(|x|=0.148, y=1.275, z=-0.050)` -> elbow `(|x|=0.212, y=1.018, z=-0.052)`
    # -> wrist `(|x|=0.258, y=0.795, z=-0.015)` -> fingertips `(|x|=0.285, y=0.635, z=+0.010)`
    src_joints = {
        "head": (np.array([0.0, 1.375, -0.015]), np.array([0.0, 1.545, -0.015])),
        "neck": (np.array([0.0, 1.295, -0.025]), np.array([0.0, 1.375, -0.015])),
        "upperChest": (np.array([0.0, 1.145, -0.020]), np.array([0.0, 1.295, -0.025])),
        "chest": (np.array([0.0, 1.015, -0.020]), np.array([0.0, 1.145, -0.020])),
        "spine": (np.array([0.0, 0.915, -0.025]), np.array([0.0, 1.015, -0.020])),
        "hips": (np.array([0.0, 0.855, -0.020]), np.array([0.0, 0.915, -0.025])),
        "leftShoulder": (np.array([0.025, 1.265, -0.010]), np.array([0.145, 1.275, -0.048])),
        "rightShoulder": (np.array([-0.025, 1.265, -0.010]), np.array([-0.145, 1.275, -0.048])),
        "leftUpperArm": (np.array([0.148, 1.272, -0.052]), np.array([0.212, 1.018, -0.052])),
        "rightUpperArm": (np.array([-0.148, 1.272, -0.052]), np.array([-0.212, 1.018, -0.052])),
        "leftLowerArm": (np.array([0.212, 1.018, -0.052]), np.array([0.260, 0.795, -0.012])),
        "rightLowerArm": (np.array([-0.212, 1.018, -0.052]), np.array([-0.260, 0.795, -0.012])),
        "leftHand": (np.array([0.260, 0.795, -0.012]), np.array([0.282, 0.650, +0.010])),
        "rightHand": (np.array([-0.260, 0.795, -0.012]), np.array([-0.282, 0.650, +0.010])),
        "leftUpperLeg": (np.array([0.084, 0.818, -0.022]), np.array([0.064, 0.440, -0.028])),
        "rightUpperLeg": (np.array([-0.084, 0.818, -0.022]), np.array([-0.064, 0.440, -0.028])),
        "leftLowerLeg": (np.array([0.064, 0.440, -0.028]), np.array([0.058, 0.062, -0.032])),
        "rightLowerLeg": (np.array([-0.064, 0.440, -0.028]), np.array([-0.058, 0.062, -0.032])),
        "leftFoot": (np.array([0.058, 0.062, -0.032]), np.array([0.062, 0.012, +0.085])),
        "rightFoot": (np.array([-0.058, 0.062, -0.032]), np.array([-0.062, 0.012, +0.085])),
    }

    ai_segments = {
        "head": (ai_bones["head"], ai_bones["head"] + np.array([0.0, 0.165, 0.0])),
        "neck": (ai_bones["neck"], ai_bones["head"]),
        "upperChest": (ai_bones["upperChest"], ai_bones["neck"]),
        "chest": (ai_bones["chest"], ai_bones["upperChest"]),
        "spine": (ai_bones["spine"], ai_bones["chest"]),
        "hips": (ai_bones["hips"], ai_bones["spine"]),
        "leftShoulder": (ai_bones["leftShoulder"], ai_bones["leftUpperArm"]),
        "rightShoulder": (ai_bones["rightShoulder"], ai_bones["rightUpperArm"]),
        "leftUpperArm": (ai_bones["leftUpperArm"], ai_bones["leftLowerArm"]),
        "rightUpperArm": (ai_bones["rightUpperArm"], ai_bones["rightLowerArm"]),
        "leftLowerArm": (ai_bones["leftLowerArm"], ai_bones["leftHand"]),
        "rightLowerArm": (ai_bones["rightLowerArm"], ai_bones["rightHand"]),
        "leftHand": (ai_bones["leftHand"], ai_bones["leftHand"] + np.array([0.135, 0.0, 0.0])),
        "rightHand": (ai_bones["rightHand"], ai_bones["rightHand"] + np.array([-0.135, 0.0, 0.0])),
        "leftUpperLeg": (ai_bones["leftUpperLeg"], ai_bones["leftLowerLeg"]),
        "rightUpperLeg": (ai_bones["rightUpperLeg"], ai_bones["rightLowerLeg"]),
        "leftLowerLeg": (ai_bones["leftLowerLeg"], ai_bones["leftFoot"]),
        "rightLowerLeg": (ai_bones["rightLowerLeg"], ai_bones["rightFoot"]),
        "leftFoot": (ai_bones["leftFoot"], ai_bones["leftToes"]),
        "rightFoot": (ai_bones["rightFoot"], ai_bones["rightToes"]),
    }

    kept_shell_count = 0
    for r, t_indices in comp_tris.items():
        ct = tris[t_indices]
        p0, p1, p2 = vn[ct[:, 0]], vn[ct[:, 1]], vn[ct[:, 2]]
        # Signed volume relative to component centroid eliminates inverted outline duplicates!
        cent = vn[np.unique(ct)].mean(axis=0)
        vol = float(np.sum(np.einsum("ij,ij->i", p0 - cent, np.cross(p1 - cent, p2 - cent))))
        if vol <= 0.0:
            continue
        kept_shell_count += 1

        cx, cy, cz = cent
        acx = abs(cx)
        side = "left" if cx >= 0.0 else "right"

        # Classify bone component anatomically:
        if cy >= 1.355:
            bname = "head"
        elif cy >= 1.285 and acx < 0.048:
            bname = "neck"
        elif acx >= 0.145 and cy >= 0.58:
            # Arm chain (`humerus` > 1.01, `radius/ulna` 0.79..1.01, `carpals/phalanges` < 0.79)
            if cy >= 1.02:
                bname = f"{side}UpperArm"
            elif cy >= 0.785:
                bname = f"{side}LowerArm"
            else:
                bname = f"{side}Hand"
        elif cy >= 1.225 and acx >= 0.048:
            bname = f"{side}Shoulder"
        elif cy >= 1.135:
            bname = "upperChest"
        elif cy >= 1.005:
            bname = "chest"
        elif cy >= 0.915 and acx < 0.065:
            bname = "spine"
        elif cy >= 0.765 and (acx < 0.135 and (cy >= 0.825 or cz < -0.025)):
            bname = "hips"
        elif cy >= 0.435:
            bname = f"{side}UpperLeg"
        elif cy >= 0.062:
            bname = f"{side}LowerLeg"
        else:
            bname = f"{side}Foot"

        kept_by_bone.setdefault(bname, []).append(ct)

    # Build GLB with one named child node per humanoid bone (`local coords relative to normalized bone node`)!
    bin_chunks = bytearray()
    bvs = []
    accs = []
    meshes = []
    nodes = []

    def add_acc(arr: np.ndarray, ctype: int, atype: str, target: int):
        raw = arr.tobytes()
        while len(bin_chunks) % 4 != 0:
            bin_chunks.append(0)
        off = len(bin_chunks)
        bin_chunks.extend(raw)
        bv_i = len(bvs)
        bvs.append({"buffer": 0, "byteOffset": off, "byteLength": len(raw), "target": target})
        acc_d = {"bufferView": bv_i, "componentType": ctype, "count": len(arr), "type": atype}
        if atype == "VEC3":
            acc_d["min"] = arr.min(axis=0).tolist()
            acc_d["max"] = arr.max(axis=0).tolist()
        accs.append(acc_d)
        return len(accs) - 1

    total_tris = 0
    for bname, tri_lists in sorted(kept_by_bone.items()):
        bt = np.vstack(tri_lists)
        used_v, local_tris = np.unique(bt, return_inverse=True)
        local_tris = local_tris.reshape(-1, 3).astype(np.uint32)
        pts = vn[used_v].copy()

        s0, s1 = src_joints[bname]
        d0, d1 = ai_segments[bname]
        src_vec = s1 - s0
        dst_vec = d1 - d0
        rot = rotation_between(src_vec, dst_vec)
        len_scale = float(np.linalg.norm(dst_vec) / max(np.linalg.norm(src_vec), 1e-6))
        # Proportionally slim lateral bone thickness slightly (`0.84 * len_scale`) to sit inside Ai's slender silhouette!
        radial_scale = min(len_scale, 0.92)
        rel = pts - s0
        axis_u = src_vec / np.linalg.norm(src_vec)
        along = np.outer(rel @ axis_u, axis_u)
        perp = rel - along
        local_pos = (rot @ (along * len_scale + perp * radial_scale).T).T.astype(np.float32)
        local_nrm = compute_smooth_normals(local_pos, local_tris)

        i_pos = add_acc(local_pos, 5126, "VEC3", 34962)
        i_nrm = add_acc(local_nrm, 5126, "VEC3", 34962)
        i_idx = add_acc(local_tris.reshape(-1), 5125, "SCALAR", 34963)

        m_idx = len(meshes)
        meshes.append({
            "name": f"Skel_{bname}",
            "primitives": [{"attributes": {"POSITION": i_pos, "NORMAL": i_nrm}, "indices": i_idx, "material": 0}],
        })
        nodes.append({"name": bname, "mesh": m_idx})
        total_tris += len(local_tris)

    root_idx = len(nodes)
    nodes.append({"name": "Ai_Anatomical_Skeleton_Root", "children": list(range(root_idx))})

    gltf = {
        "asset": {
            "version": "2.0",
            "generator": "Ai-Anatomical-Skeleton-Builder-v11.1 (Source: Free Pack - Human Skeleton)",
        },
        "scene": 0,
        "scenes": [{"nodes": [root_idx]}],
        "nodes": nodes,
        "meshes": meshes,
        "materials": [{
            "name": "M_Ai_Anatomical_Bone",
            "doubleSided": False,
            "pbrMetallicRoughness": {
                "baseColorFactor": [0.92, 0.95, 0.98, 1.0],
                "metallicFactor": 0.08,
                "roughnessFactor": 0.52,
            },
        }],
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
    OUT_GLB.write_bytes(bytes(out))
    print(
        f"Wrote {OUT_GLB.name} ({len(out) / 1e6:.2f} MB): {kept_shell_count} bone shells -> "
        f"{len(kept_by_bone)} articulated VRM bone groups ({total_tris} tris)"
    )


if __name__ == "__main__":
    main()
