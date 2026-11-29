"""Gezichten zoeken (YuNet) en kenmerken uitrekenen (SFace), op de CPU (§A2).

De modellen zitten in de image (invariant 5); lokaal in `services/faces/models`
of `FACES_MODELS_DIR`. Een plek komt terug in de ruwe pixels (A6).
"""

from dataclasses import dataclass, field
from pathlib import Path
from typing import List

import cv2
import numpy as np

from .orientation import box_to_raw, upright

DETECTOR_FILE = "face_detection_yunet_2023mar.onnx"
RECOGNIZER_FILE = "face_recognition_sface_2021dec.onnx"
SCORE_THRESHOLD = 0.9
NMS_THRESHOLD = 0.3
TOP_K = 5000
DIM = 128


@dataclass
class Face:
    box: dict
    score: float
    embedding: List[float] = field(repr=False)


def _clamp01(x: float) -> float:
    return min(1.0, max(0.0, float(x)))


class Detector:
    def __init__(self, models_dir):
        models = Path(models_dir)
        det = models / DETECTOR_FILE
        rec = models / RECOGNIZER_FILE
        for p in (det, rec):
            if not p.is_file():
                raise FileNotFoundError(f"model ontbreekt: {p.name}")
        self._detector = cv2.FaceDetectorYN.create(str(det), "", (320, 320), SCORE_THRESHOLD, NMS_THRESHOLD, TOP_K)
        self._recognizer = cv2.FaceRecognizerSF.create(str(rec), "")

    def faces(self, raw_pixels: np.ndarray, orientation: int) -> List[Face]:
        """Per gezicht de plek (ruw, 0..1), de score en 128 kenmerken."""
        img = upright(raw_pixels, orientation)
        if img.ndim == 2:
            img = cv2.cvtColor(img, cv2.COLOR_GRAY2BGR)
        h, w = img.shape[:2]
        self._detector.setInputSize((w, h))
        _, found = self._detector.detect(img)
        out: List[Face] = []
        if found is None:
            return out
        for row in found:
            x, y, bw, bh = (float(v) for v in row[:4])
            x0, y0 = _clamp01(x / w), _clamp01(y / h)
            x1, y1 = _clamp01((x + bw) / w), _clamp01((y + bh) / h)
            if x1 <= x0 or y1 <= y0:
                continue
            aligned = self._recognizer.alignCrop(img, row)
            feature = self._recognizer.feature(aligned).reshape(-1)
            embedding = [float(v) for v in feature[:DIM]]
            if len(embedding) != DIM or not all(np.isfinite(embedding)):
                continue
            raw = box_to_raw({"x": x0, "y": y0, "w": x1 - x0, "h": y1 - y0}, orientation)
            raw = {k: _clamp01(v) for k, v in raw.items()}
            raw["w"] = min(raw["w"], 1.0 - raw["x"])
            raw["h"] = min(raw["h"], 1.0 - raw["y"])
            out.append(Face(box=raw, score=_clamp01(row[14]), embedding=embedding))
        return out
