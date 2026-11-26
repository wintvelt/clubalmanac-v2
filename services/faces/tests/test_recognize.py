"""WP43 §A2, §A12: herkenning op drie foto's uit het publieke domein.

Acceptance: "dezelfde persoon valt in dezelfde groep". Twee portretten en een
foto van die twee samen (fixtures/README.md). Elk portret hoort bij precies één
gezicht van de foto samen (cosinus ≥ de drempel van A13), en niet bij het
andere; de twee personen niet bij elkaar.

De modellen staan in de image (A2). Lokaal: `FACES_MODELS_DIR`, anders
`services/faces/models` (niet in git).
"""

import os
from pathlib import Path

import cv2
import numpy as np
import pytest

from faces_service.detect import Detector
from faces_service.orientation import box_to_raw

HERE = Path(__file__).resolve().parent
FIXTURES = HERE / "fixtures"
MODELS = Path(os.environ.get("FACES_MODELS_DIR", HERE.parent / "models"))
THRESHOLD = 0.363
DIM = 128


@pytest.fixture(scope="module")
def detector():
    return Detector(MODELS)


def load(name):
    img = cv2.imread(str(FIXTURES / name), cv2.IMREAD_COLOR)
    assert img is not None, name
    return img


def cos(a, b):
    a = np.asarray(a, dtype=np.float64)
    b = np.asarray(b, dtype=np.float64)
    return float(a @ b / (np.linalg.norm(a) * np.linalg.norm(b)))


def check_face(f):
    assert len(f.embedding) == DIM
    assert all(np.isfinite(f.embedding))
    assert 0 <= f.score <= 1
    b = f.box
    assert b["w"] > 0 and b["h"] > 0
    assert 0 <= b["x"] and b["x"] + b["w"] <= 1
    assert 0 <= b["y"] and b["y"] + b["h"] <= 1


def test_aantal_gezichten(detector):
    for name, n in (("obama.jpg", 1), ("biden.jpg", 1), ("duo.jpg", 2)):
        faces = detector.faces(load(name), 1)
        assert len(faces) == n, name
        for f in faces:
            check_face(f)


def test_dezelfde_persoon_in_dezelfde_groep(detector):
    [obama] = detector.faces(load("obama.jpg"), 1)
    [biden] = detector.faces(load("biden.jpg"), 1)
    duo = detector.faces(load("duo.jpg"), 1)
    assert len(duo) == 2
    o = [cos(obama.embedding, d.embedding) for d in duo]
    b = [cos(biden.embedding, d.embedding) for d in duo]
    assert sum(s >= THRESHOLD for s in o) == 1
    assert sum(s >= THRESHOLD for s in b) == 1
    assert int(np.argmax(o)) != int(np.argmax(b))
    assert cos(obama.embedding, biden.embedding) < THRESHOLD
    assert cos(duo[0].embedding, duo[1].embedding) < THRESHOLD


@pytest.mark.parametrize("orientation, to_raw", [(6, cv2.ROTATE_90_COUNTERCLOCKWISE), (8, cv2.ROTATE_90_CLOCKWISE), (3, cv2.ROTATE_180)])
def test_liggend_beeld_met_stand(detector, orientation, to_raw):
    """De ruwe pixels liggen; met de stand vindt de service hetzelfde gezicht,
    met de plek in de ruwe pixels (A1.1, A1.2)."""
    upright_img = load("obama.jpg")
    [ref] = detector.faces(upright_img, 1)
    raw = cv2.rotate(upright_img, to_raw)
    faces = detector.faces(raw, orientation)
    assert len(faces) == 1
    check_face(faces[0])
    assert cos(ref.embedding, faces[0].embedding) >= THRESHOLD
    want = box_to_raw(ref.box, orientation)
    for k in ("x", "y", "w", "h"):
        assert faces[0].box[k] == pytest.approx(want[k], abs=0.02), k
