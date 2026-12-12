"""Self-test for the Milestone 1.2 template fixes (limb fade, handle mask).

Run with the same venv as the extractor:  python -I test_template_fixes.py
Synthetic data only: no PSD or licensed asset is needed.
"""
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import extract_mug_template as ex  # noqa: E402


def test_limb_fade_bands():
    u = np.linspace(0, 1, 1001)
    ok = np.ones_like(u, bool)
    f = ex.limb_fade(u, ok)
    a0, a1, b1, b0 = ex.LIMB_FADE
    assert np.all(f[u <= a0] == 0) and np.all(f[u >= b0] == 0), "limbs hidden"
    assert np.all(f[(u >= a1) & (u <= b1)] == 1), "face untouched"
    mid = f[(u > a0) & (u < a1)]
    assert np.all(np.diff(mid) >= 0) and 0 < mid.min() < mid.max() < 1, "smooth ramp"
    assert np.allclose(f, f[::-1]), "symmetric"
    assert np.all(ex.limb_fade(u, ~ok) == 0)


def test_apply_limb_fade_only_inside_box_and_valid_cells():
    mask = np.full((10, 20), 0.8, np.float32)
    box = (5, 2, 15, 8)                      # x0, y0, x1, y1
    u = np.tile(np.linspace(0, 1, 10), (6, 1))
    ok = np.ones((6, 10), bool)
    ok[:, 4] = False
    out = ex.apply_limb_fade(mask, u, ok, box)
    assert np.all(out[:, :5] == 0.8) and np.all(out[:, 15:] == 0.8) and np.all(out[:2] == 0.8)
    assert np.all(out[2:8, 5] == 0) and np.all(out[2:8, 14] == 0)
    assert np.all(out[2:8, 9] == 0.8), "invalid UV cell keeps the mask"
    assert np.all(mask == 0.8), "input not modified"


def test_handle_mask_drops_body_edge_strips():
    size = (200, 120)
    mug = np.zeros((120, 200), np.float32)
    mug[20:100, 40:130] = 1                  # body silhouette
    mug[35:85, 130:170] = 1                  # handle block, 40 px wide
    body_ok = np.zeros((120, 200), bool)
    # UV-valid body is jagged: short of the silhouette by 0-12 px on the left
    for y in range(20, 100):
        body_ok[y, 40 + (y * 7) % 13:130] = True
    box = (0, 0, 200, 120)
    h = ex.handle_mask(mug, None, body_ok, box, size)
    assert h[60, 150] > 0.9, "handle kept"
    assert h[20:100, 30:60].max() == 0, "no tint on the left body edge"
    old = mug * (1 - body_ok)                # what the jagged subtraction left behind
    assert old[20:100, 40:53].sum() > 0


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)
