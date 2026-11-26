"""WP43 fix-cyclus 3 (audit deel b, red-team), §A12.

S1  hooguit 100 gezichten (de hoogste score), kenmerken afgerond op float32,
    en een 400/413 op het resultaat wordt alsnog een fout-resultaat
    `{ runId, photoId, error }`.
S2  een time-out of netwerkfout op /faces/image en een `cv2.error` bij het
    openen worden een fout-resultaat; de run gaat door en meldt zich af. Alleen
    fouten op /faces/runs, /faces/claim en /faces/finish stoppen de run.
N1  `_send` volgt geen redirect.
N2  openen met IMREAD_IGNORE_ORIENTATION: de stand komt alleen uit claim.
"""

import http.server
import json
import threading
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import cv2
import numpy as np
import pytest

from faces_service.config import load_config
from faces_service.run import run_once

HERE = Path(__file__).resolve().parent
OBAMA = (HERE / "fixtures" / "obama.jpg").read_bytes()


def _turned_jpeg() -> bytes:
    """16 breed, 12 hoog, met een EXIF-blok dat stand 6 zegt (hier gemaakt, geen bestand)."""
    import struct

    img = np.zeros((12, 16, 3), np.uint8)
    img[:, :8] = 255
    jpg = cv2.imencode(".jpg", img)[1].tobytes()
    tiff = b"II*\x00" + struct.pack("<I", 8) + struct.pack("<H", 1) + struct.pack("<HHII", 0x0112, 3, 1, 6) + struct.pack("<I", 0)
    app1 = b"Exif\x00\x00" + tiff
    return jpg[:2] + b"\xff\xe1" + struct.pack(">H", len(app1) + 2) + app1 + jpg[2:]


TURNED = _turned_jpeg()
SECRET = "0f3a9c7e51b2d84a6e9f0c1b7d3a5e28c4f6a1b9e07d2c5a8f3b6e1d4c9a7f02"  # verzonnen
URL = "https://voorbeeld-123.eu-west-1.convex.site"
LIMIT = 256 * 1024


def cfg():
    return load_config({"CONVEX_SITE_URL": URL, "FACES_SECRET": SECRET})


class Face:
    def __init__(self, score, embedding):
        self.box = {"x": 0.1, "y": 0.1, "w": 0.05, "h": 0.05}
        self.score = score
        self.embedding = embedding


class Detector:
    def __init__(self, faces=None):
        self.faces_out = faces if faces is not None else []
        self.shapes = []

    def faces(self, pixels, orientation):
        self.shapes.append(pixels.shape)
        return list(self.faces_out)


class Convex:
    """Nep-Convex. `fail` kiest per (methode, pad) een status of een uitzondering."""

    def __init__(self, photos, fail=None, result_status=None):
        self.photos = dict(photos)
        self.fail = fail or {}
        self.result_status = result_status or {}
        self.results = []
        self.finished = False
        self.claimed = False

    def send(self, method, url, headers, body):
        u = urlparse(url)
        key = (method, u.path)
        action = self.fail.get(key)
        if isinstance(action, BaseException):
            raise action
        if isinstance(action, int):
            return action, b"{}"
        data = json.loads(body) if body else None
        if key == ("POST", "/faces/runs"):
            return 200, b'{"runId":"run-1"}'
        if key == ("POST", "/faces/claim"):
            if self.claimed:
                return 200, b'{"photos":[]}'
            self.claimed = True
            return 200, json.dumps({"photos": [{"photoId": p, "orientation": 1} for p in self.photos]}).encode()
        if key == ("GET", "/faces/image"):
            photo = parse_qs(u.query)["photo"][0]
            item = self.photos[photo]
            if isinstance(item, BaseException):
                raise item
            return 200, item
        if key == ("POST", "/faces/result"):
            self.results.append(data)
            status = self.result_status.get((data["photoId"], "error" in data))
            if status:
                return status, b'{"error":"te groot"}'
            return 200, b'{"result":"stored"}'
        if key == ("POST", "/faces/finish"):
            self.finished = True
            return 200, b'{"ok":true}'
        return 404, b""


def rng_embedding(rng):
    return [float(x) for x in rng.normal(0, 0.09, 128)]


# --- S1 -------------------------------------------------------------------------------


def test_hooguit_100_gezichten_met_de_hoogste_score():
    rng = np.random.default_rng(1)
    faces = [Face(score=float(i) / 200, embedding=rng_embedding(rng)) for i in range(120)]
    convex = Convex({"p": OBAMA})
    assert run_once(cfg(), Detector(faces), convex.send) == 0
    [res] = convex.results
    assert len(res["faces"]) == 100
    assert min(f["score"] for f in res["faces"]) >= 20 / 200


def test_kenmerken_afgerond_op_float32_en_onder_de_grens():
    rng = np.random.default_rng(2)
    originals = [rng_embedding(rng) for _ in range(100)]
    faces = [Face(score=0.9, embedding=e) for e in originals]
    convex = Convex({"p": OBAMA})
    run_once(cfg(), Detector(faces), convex.send)
    [res] = convex.results
    body = json.dumps(res).encode()
    assert len(body) < LIMIT
    for sent, orig in zip(sorted(res["faces"], key=lambda f: f["embedding"][0]), sorted(originals, key=lambda e: e[0])):
        for a, b in zip(sent["embedding"], orig):
            assert np.float32(a) == np.float32(b)
            assert len(json.dumps(a)) <= 16


@pytest.mark.parametrize("status", [400, 413])
def test_400_of_413_op_het_resultaat_wordt_een_fout_resultaat(status):
    convex = Convex({"p": OBAMA, "q": OBAMA}, result_status={("p", False): status})
    assert run_once(cfg(), Detector([Face(0.9, [0.0] * 128)]), convex.send) == 0
    errors = [r for r in convex.results if "error" in r]
    assert len(errors) == 1
    assert set(errors[0]) == {"runId", "photoId", "error"}
    assert errors[0]["photoId"] == "p"
    assert {r["photoId"] for r in convex.results if "faces" in r} == {"p", "q"}
    assert convex.finished


# --- S2 -------------------------------------------------------------------------------


@pytest.mark.parametrize("exc", [TimeoutError("time-out"), OSError("netwerk"), ConnectionResetError("weg")])
def test_fout_op_het_beeld_wordt_een_fout_resultaat_en_de_run_gaat_door(exc):
    convex = Convex({"p": exc, "q": OBAMA})
    assert run_once(cfg(), Detector(), convex.send) == 0
    by = {r["photoId"]: r for r in convex.results}
    assert set(by["p"]) == {"runId", "photoId", "error"}
    assert "faces" in by["q"]
    assert convex.finished


def test_cv2_error_bij_openen_wordt_een_fout_resultaat(monkeypatch):
    def broken(*args, **kwargs):
        raise cv2.error("kapot")

    monkeypatch.setattr(cv2, "imdecode", broken)
    convex = Convex({"p": OBAMA})
    assert run_once(cfg(), Detector(), convex.send) == 0
    [res] = convex.results
    assert set(res) == {"runId", "photoId", "error"}
    assert convex.finished


@pytest.mark.parametrize(
    "key",
    [("POST", "/faces/runs"), ("POST", "/faces/claim"), ("POST", "/faces/finish")],
)
@pytest.mark.parametrize("how", ["status", "exception"])
def test_fout_op_runs_claim_of_finish_stopt_de_run(key, how):
    fail = {key: 500 if how == "status" else OSError("netwerk")}
    convex = Convex({"p": OBAMA}, fail=fail)
    assert run_once(cfg(), Detector(), convex.send) != 0


# --- N2 -------------------------------------------------------------------------------


def test_de_stand_uit_het_bestand_telt_niet():
    convex = Convex({"p": TURNED})
    det = Detector()
    run_once(cfg(), det, convex.send)
    # Ruwe pixels: 16 breed, 12 hoog. Met de EXIF-stand toegepast zou het 12×16 zijn.
    assert det.shapes == [(12, 16, 3)]


# --- N1 -------------------------------------------------------------------------------


def test_send_volgt_geen_redirect():
    from faces_service.__main__ import _send

    hits = []

    class Handler(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            hits.append(self.path)
            if self.path.startswith("/faces/image"):
                self.send_response(302)
                self.send_header("Location", "/elders")
                self.end_headers()
            else:
                self.send_response(200)
                self.end_headers()
                self.wfile.write(b"elders")

        def log_message(self, *args):
            pass

    server = http.server.HTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        url = f"http://127.0.0.1:{server.server_port}/faces/image?run=r&photo=p"
        status, _ = _send("GET", url, {"X-Faces-Secret": SECRET}, None)
    finally:
        server.shutdown()
    assert status == 302
    assert hits == ["/faces/image?run=r&photo=p"]
