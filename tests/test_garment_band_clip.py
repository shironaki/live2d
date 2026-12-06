import numpy as np

from tools.garment_3d_sculptor import clip_mesh_to_y_band


def test_clip_mesh_to_y_band_creates_exact_non_degenerate_cut_edges():
    # One triangle crosses both sides of the band; a second lies wholly inside.
    positions = np.array([
        [0.0, 0.0, 0.0],
        [1.0, 2.0, 0.0],
        [0.0, 2.0, 1.0],
        [2.0, 1.4, 0.0],
        [3.0, 1.6, 0.0],
        [2.0, 1.5, 1.0],
    ], dtype=np.float32)
    uv = positions[:, :2].copy()
    joints = np.zeros((6, 4), dtype=np.uint16)
    joints[1:, 0] = 1
    weights = np.zeros((6, 4), dtype=np.float32)
    weights[:, 0] = 1.0
    weights[1:, 1] = 0.0
    triangles = np.array([[0, 1, 2], [3, 4, 5]], dtype=np.uint32)

    p, tex, j, w, tris = clip_mesh_to_y_band(
        positions, uv, joints, weights, triangles, 1.3, 1.7
    )

    assert p[:, 1].min() >= 1.3 - 1e-6
    assert p[:, 1].max() <= 1.7 + 1e-6
    assert np.any(np.isclose(p[:, 1], 1.3, atol=1e-6))
    assert np.any(np.isclose(p[:, 1], 1.7, atol=1e-6))
    assert np.allclose(w.sum(axis=1), 1.0)
    assert np.all(np.linalg.norm(np.cross(
        p[tris[:, 1]] - p[tris[:, 0]], p[tris[:, 2]] - p[tris[:, 0]]
    ), axis=1) > 1e-6)
    assert len(tris) >= 3


def test_clip_mesh_to_y_band_rejects_invalid_bounds():
    with np.testing.assert_raises(ValueError):
        clip_mesh_to_y_band(
            np.zeros((3, 3)), np.zeros((3, 2)), np.zeros((3, 4), dtype=np.uint16),
            np.ones((3, 4), dtype=np.float32) / 4, np.array([[0, 1, 2]]), 1.0, 1.0
        )
