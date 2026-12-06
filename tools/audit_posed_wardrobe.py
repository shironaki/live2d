#!/usr/bin/env python3
"""Measure animated outer garment surface clearance from posed skin triangles."""
from __future__ import annotations
import json
import sys
from pathlib import Path
import numpy as np
from scipy.spatial import cKDTree

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from tools.garment_3d_sculptor import closest_point_on_triangles_batch


def nearest(points: np.ndarray, skin_triangles: np.ndarray, tree: cKDTree) -> tuple[np.ndarray, np.ndarray]:
    k = min(48, len(skin_triangles))
    _, candidates = tree.query(points, k=k)
    if candidates.ndim == 1:
        candidates = candidates[:, None]
    nearby = skin_triangles[candidates]
    closest, _ = closest_point_on_triangles_batch(
        points[:, None, :], nearby[:, :, 0], nearby[:, :, 1], nearby[:, :, 2]
    )
    delta = points[:, None, :] - closest
    d2 = np.sum(delta * delta, axis=2)
    best = np.argmin(d2, axis=1)
    rows = np.arange(len(points))
    return closest[rows, best], np.sqrt(d2[rows, best])


def main() -> int:
    if len(sys.argv) < 2:
        print("usage: audit_posed_wardrobe.py dump.json [minimum-clearance-mm]", file=sys.stderr)
        return 2
    path = Path(sys.argv[1])
    threshold_mm = float(sys.argv[2]) if len(sys.argv) > 2 else 0.8
    data = json.loads(path.read_text("utf-8"))
    skins, garments = [], []
    for prim in data["primitives"]:
        pos = np.asarray(prim["positions"], dtype=np.float32).reshape(-1, 3)
        idx = np.asarray(prim["indices"], dtype=np.uint32).reshape(-1, 3)
        if prim["kind"] == "skin":
            skins.append(pos[idx])
        else:
            garments.append((prim["name"], pos, idx))
    if not skins:
        raise RuntimeError("pose dump contains no skin primitives")
    skin_triangles = np.concatenate(skins, axis=0)
    tree = cKDTree(skin_triangles.mean(axis=1))
    failures = 0
    for name, positions, triangles in garments:
        tri = positions[triangles]
        centers = tri.mean(axis=1)
        normals = np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0])
        lengths = np.linalg.norm(normals, axis=1)
        valid = lengths > 1e-12
        normals[valid] /= lengths[valid, None]
        nearest_skin, center_dist = nearest(centers, skin_triangles, tree)
        # Solid wardrobe shells intentionally have a thin inward-facing wall. Use the
        # garment-to-skin direction to select the visible outer wall, then measure its
        # Euclidean clearance. This does not claim signed penetration or continuous
        # triangle-triangle collision detection.
        outward = np.sum(normals * (centers - nearest_skin), axis=1) > 0.2 * np.maximum(center_dist, 1e-9)
        surface_vertices = np.unique(triangles[outward]) if np.any(outward) else np.unique(triangles)
        points = positions[surface_vertices]
        _, distances = nearest(points, skin_triangles, tree)
        distances_mm = distances * 1000.0
        near = int((distances_mm < threshold_mm).sum())
        failures += near
        print(
            f"{name:30s} min={distances_mm.min():5.2f} mm  "
            f"below {threshold_mm:g} mm={near:4d}  outer verts={len(points):5d}"
        )
    print(f"{data['outfit']}/{data['clipId']}@{data['time']:.3f}s: outward garment vertices below threshold={failures}")
    return 1 if failures else 0


if __name__ == "__main__":
    raise SystemExit(main())
