"""De stand (§A1.1, §A1.2, §A5).

*Groot* heeft de ruwe pixels; `exifOrientation` (1..8) zegt hoe ze rechtop
komen. `upright` zet de pixels rechtop om te zoeken; `box_to_raw` rekent een
plek (deel van breedte en hoogte, 0..1) terug naar de ruwe pixels. Een plek in
ruwe pixels blijft geldig na draaien, want draaien verandert alleen de stand.
"""

import numpy as np

VALID = range(1, 9)


def _check(orientation) -> int:
    if not isinstance(orientation, int) or isinstance(orientation, bool) or orientation not in VALID:
        raise ValueError("stand moet 1 tot en met 8 zijn")
    return orientation


def upright(pixels: np.ndarray, orientation: int) -> np.ndarray:
    """De ruwe pixels (rijen, kolommen[, kanalen]) rechtop, zoals EXIF ze bedoelt."""
    o = _check(orientation)
    a = pixels
    if o == 1:
        out = a
    elif o == 2:
        out = a[:, ::-1]
    elif o == 3:
        out = a[::-1, ::-1]
    elif o == 4:
        out = a[::-1, :]
    elif o == 5:
        out = np.swapaxes(a, 0, 1)
    elif o == 6:
        out = np.rot90(a, -1)
    elif o == 7:
        out = np.swapaxes(a[::-1, ::-1], 0, 1)
    else:
        out = np.rot90(a, 1)
    return np.ascontiguousarray(out)


def _point_to_raw(u: float, v: float, o: int):
    """Een punt (u horizontaal, v verticaal, 0..1) in het rechtop beeld, in de ruwe pixels."""
    if o == 1:
        return u, v
    if o == 2:
        return 1 - u, v
    if o == 3:
        return 1 - u, 1 - v
    if o == 4:
        return u, 1 - v
    if o == 5:
        return v, u
    if o == 6:
        return v, 1 - u
    if o == 7:
        return 1 - v, 1 - u
    return 1 - v, u  # 8


def box_to_raw(box: dict, orientation: int) -> dict:
    """Een plek `{x, y, w, h}` van het rechtop beeld naar de ruwe pixels."""
    o = _check(orientation)
    x0, y0 = box["x"], box["y"]
    x1, y1 = x0 + box["w"], y0 + box["h"]
    a = _point_to_raw(x0, y0, o)
    b = _point_to_raw(x1, y1, o)
    rx0, rx1 = min(a[0], b[0]), max(a[0], b[0])
    ry0, ry1 = min(a[1], b[1]), max(a[1], b[1])
    return {"x": rx0, "y": ry0, "w": rx1 - rx0, "h": ry1 - ry0}
