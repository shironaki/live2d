#!/usr/bin/env python3
"""Rest-pose point-to-skin-surface audit for every wearable in the built VRM files.

Usage: .venv/bin/python tools/audit_garment_clearance.py [--threshold-mm 0.8]
This is a geometric rest-pose check, not a substitute for animated-pose/browser QA.
"""
from __future__ import annotations

import argparse
import json
import struct
import sys
from pathlib import Path

import numpy as np
from scipy.spatial import cKDTree

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from tools.garment_3d_sculptor import closest_point_on_triangles_batch

MAIN_VRM = ROOT / "preview/assets/vrm/Ai_Canonical_3D.vrm"
DRESS_VRM = ROOT / "preview/assets/vrm/garments/Ai_Gothic_Dress_3D.vrm"
CTYPE = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
COMPONENTS = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}
WEARABLES = {
    "F00_001_01_Bottoms_01_CLOTH",
    "F00_001_01_Shoes_01_CLOTH",
    "M_Ai_CropTop_3D",
    "M_Ai_Jacket_3D",
    "M_Ai_BeltChain_3D",
    "M_Ai_Choker_3D",
    "M_Ai_Bra_3D",
    "M_Ai_Panties_3D",
    "M_Ai_Stockings_3D",
    "M_Ai_Garters_3D",
    "M_Ai_Boots_3D",
    "M_Ai_Sleeves_3D",
}


def load_primitives(path: Path):
    raw = path.read_bytes()
    offset = 12
    gltf = None
    blob = None
    while offset < len(raw):
        size, chunk_type = struct.unpack_from("<I4s", raw, offset)
        offset += 8
        chunk = raw[offset : offset + size]
        offset += size
        if chunk_type == b"JSON":
            gltf = json.loads(chunk)
        elif chunk_type == b"BIN\0":
            blob = chunk
    if gltf is None or blob is None:
        raise ValueError(f"Not a valid GLB/VRM: {path}")

    def accessor(index: int) -> np.ndarray:
        acc = gltf["accessors"][index]
        view = gltf["bufferViews"][acc["bufferView"]]
        dtype = CTYPE[acc["componentType"]]
        count = COMPONENTS[acc["type"]]
        start = view.get("byteOffset", 0) + acc.get("byteOffset", 0)
        stride = view.get("byteStride", np.dtype(dtype).itemsize * count)
        return np.ndarray(
            (acc["count"], count), dtype=dtype, buffer=blob, offset=start,
            strides=(stride, np.dtype(dtype).itemsize),
        ).copy()

    result = []
    for mesh in gltf.get("meshes", []):
        for primitive in mesh.get("primitives", []):
            material = gltf["materials"][primitive["material"]]["name"]
            positions = accessor(primitive["attributes"]["POSITION"])
            triangles = accessor(primitive["indices"]).reshape(-1, 3)
            result.append((material, positions, triangles))
    return result


def surface_distance_mm(points: np.ndarray, body_triangles: np.ndarray) -> np.ndarray:
    tree = cKDTree(body_triangles.mean(axis=1))
    k = min(48, len(body_triangles))
    _, candidate_ids = tree.query(points, k=k)
    if candidate_ids.ndim == 1:
        candidate_ids = candidate_ids[:, None]
    candidates = body_triangles[candidate_ids]
    closest, _ = closest_point_on_triangles_batch(
        points[:, None, :], candidates[:, :, 0], candidates[:, :, 1], candidates[:, :, 2]
    )
    distances = np.sqrt(np.sum((points[:, None, :] - closest) ** 2, axis=2)).min(axis=1)
    return distances * 1000.0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--threshold-mm", type=float, default=0.8)
    args = parser.parse_args()

    primitives = load_primitives(MAIN_VRM)
    body_parts = [positions[triangles] for name, positions, triangles in primitives if "SKIN" in name or name.startswith("M_Ai_Skin_")]
    if not body_parts:
        raise RuntimeError("No canonical skin surface found")
    body_triangles = np.concatenate(body_parts, axis=0)

    failures = 0
    audited = 0
    for name, positions, triangles in primitives:
        if name not in WEARABLES:
            continue
        points = positions[np.unique(triangles)]
        distances = surface_distance_mm(points, body_triangles)
        near = int(np.sum(distances < args.threshold_mm))
        failures += near
        audited += 1
        print(f"{name:30s} min={distances.min():5.2f} mm  below {args.threshold_mm:g} mm={near:4d}")

    for name, positions, triangles in load_primitives(DRESS_VRM):
        if "Onepiece" not in name and "Tops" not in name:
            continue
        points = positions[np.unique(triangles)]
        distances = surface_distance_mm(points, body_triangles)
        near = int(np.sum(distances < args.threshold_mm))
        failures += near
        audited += 1
        print(f"dress/{name:25s} min={distances.min():5.2f} mm  below {args.threshold_mm:g} mm={near:4d}")

    if not audited:
        raise RuntimeError("No wardrobe surfaces were audited")
    print(f"Audited {audited} wearable surfaces; vertices under clearance threshold: {failures}")
    return 1 if failures else 0


if __name__ == "__main__":
    raise SystemExit(main())
