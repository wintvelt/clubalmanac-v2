"""WP43 §A1.1, §A1.2, §A5: de stand.

*Groot* heeft de ruwe pixels; `exifOrientation` zegt hoe ze rechtop komen. De
service zet de pixels rechtop om te zoeken (`upright`) en rekent elke plek terug
naar de ruwe pixels (`box_to_raw`), genormaliseerd op 0..1.

Het orakel hieronder is onafhankelijk van de code: per stand de numpy-bewerking
die van ruw naar rechtop gaat, zoals PIL `ImageOps.exif_transpose` (2 spiegel
links-rechts, 3 180°, 4 spiegel boven-onder, 5 transpose, 6 90° met de klok,
7 transverse, 8 90° tegen de klok). Een blok pixels wordt rechtop gezet en
teruggezocht; de teruggerekende plek moet het blok in de ruwe pixels zijn.
"""

import numpy as np
import pytest

from faces_service.orientation import box_to_raw, upright

TO_UPRIGHT = {
    1: lambda a: a,
    2: lambda a: a[:, ::-1],
    3: lambda a: a[::-1, ::-1],
    4: lambda a: a[::-1, :],
    5: lambda a: np.swapaxes(a, 0, 1),
    6: lambda a: np.rot90(a, -1),
    7: lambda a: np.swapaxes(a[::-1, ::-1], 0, 1),
    8: lambda a: np.rot90(a, 1),
}

H, W = 12, 20
BLOCK = (2, 5, 13, 19)  # rij 2..4, kolom 13..18 (eind exclusief)


def raw_mask():
    m = np.zeros((H, W), dtype=np.uint8)
    r0, r1, c0, c1 = BLOCK
    m[r0:r1, c0:c1] = 1
    return m


def box_of(mask):
    rows, cols = np.nonzero(mask)
    h, w = mask.shape
    return {
        "x": cols.min() / w,
        "y": rows.min() / h,
        "w": (cols.max() + 1 - cols.min()) / w,
        "h": (rows.max() + 1 - rows.min()) / h,
    }


@pytest.mark.parametrize("orientation", range(1, 9))
def test_upright_is_het_orakel(orientation):
    rng = np.random.default_rng(orientation)
    raw = rng.integers(0, 255, size=(H, W, 3), dtype=np.uint8)
    got = upright(raw, orientation)
    assert np.array_equal(got, TO_UPRIGHT[orientation](raw))


@pytest.mark.parametrize("orientation", range(1, 9))
def test_plek_terug_naar_ruwe_pixels(orientation):
    mask = raw_mask()
    up_box = box_of(TO_UPRIGHT[orientation](mask))
    got = box_to_raw(up_box, orientation)
    want = box_of(mask)
    for k in ("x", "y", "w", "h"):
        assert got[k] == pytest.approx(want[k], abs=1e-9), k


@pytest.mark.parametrize("orientation", [0, 9, None])
def test_onbekende_stand_wordt_geweigerd(orientation):
    # De backend geeft altijd 1..8 (leeg wordt 1); een andere waarde wordt niet geraden.
    raw = np.arange(H * W * 3, dtype=np.uint8).reshape(H, W, 3)
    with pytest.raises(ValueError):
        upright(raw, orientation)
