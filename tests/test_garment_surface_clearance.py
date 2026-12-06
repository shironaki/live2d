import numpy as np

from tools.garment_3d_sculptor import enforce_positive_skin_clearance


def test_clearance_uses_triangle_surface_when_vertices_are_farther_than_search_radius():
    # The point lies 1 mm above the middle of the skin triangle, but is over 5 cm
    # from each corner. A nearest-vertex-only guard incorrectly leaves it in place.
    skin_pos = np.array([[0.0, 0.0, 0.0], [0.2, 0.0, 0.0], [0.0, 0.0, 0.2]], dtype=np.float32)
    skin_nrm = np.tile(np.array([[0.0, 1.0, 0.0]], dtype=np.float32), (3, 1))
    skin_tris = np.array([[0, 1, 2]], dtype=np.uint32)
    garment = np.array([[0.07, 0.001, 0.07]], dtype=np.float32)

    fixed = enforce_positive_skin_clearance(
        garment, skin_pos, skin_nrm, 0.004, skin_tris=skin_tris
    )

    assert fixed[0, 1] >= 0.004 - 1e-6
    assert fixed[0, 0] == garment[0, 0]
    assert fixed[0, 2] == garment[0, 2]


def test_clearance_leaves_points_already_outside_the_margin_unchanged():
    skin_pos = np.array([[0.0, 0.0, 0.0], [0.2, 0.0, 0.0], [0.0, 0.0, 0.2]], dtype=np.float32)
    skin_nrm = np.tile(np.array([[0.0, 1.0, 0.0]], dtype=np.float32), (3, 1))
    skin_tris = np.array([[0, 1, 2]], dtype=np.uint32)
    garment = np.array([[0.07, 0.010, 0.07]], dtype=np.float32)

    fixed = enforce_positive_skin_clearance(
        garment, skin_pos, skin_nrm, 0.004, skin_tris=skin_tris
    )

    np.testing.assert_allclose(fixed, garment)
