"""WP43 §A12, fix-cyclus 1 bevinding 5 (audit WP43a): één run.

`run.run_once(config, detector, send) -> int`. `send(method, url, headers, body)`
is de enige weg naar buiten en geeft `(status, body)` (bytes). Hier speelt een
nep-Convex de vijf routes van A7.

- Elk verzoek gaat naar het Convex-adres, met `X-Faces-Secret`.
- 409 bij het beginnen: niets doen, exitcode 0.
- Per foto: het beeld, dan het resultaat. Een foto die niet lukt (hier: bytes
  die geen beeld zijn) wordt een resultaat van precies `{ runId, photoId, error }`,
  en de run gaat door.
- Een gelukte foto: `{ runId, photoId, model, faces }`, met het model van A2.
- Daarna afmelden; exitcode 0.
- 403 bij het beginnen: exitcode niet 0, en het geheim staat nergens in wat er
  gelogd of teruggegeven wordt.
"""

import json
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from faces_service.config import load_config
from faces_service.run import run_once

FIXTURES = Path(__file__).resolve().parent / "fixtures"
SECRET = "0f3a9c7e51b2d84a6e9f0c1b7d3a5e28c4f6a1b9e07d2c5a8f3b6e1d4c9a7f02"  # verzonnen
URL = "https://voorbeeld-123.eu-west-1.convex.site"
MODEL = "yunet-2023mar+sface-2021dec"


class FakeFace:
    def __init__(self):
        self.box = {"x": 0.1, "y": 0.2, "w": 0.2, "h": 0.25}
        self.score = 0.9
        self.embedding = [0.0] * 127 + [1.0]


class FakeDetector:
    def __init__(self):
        self.calls = []

    def faces(self, pixels, orientation):
        self.calls.append((getattr(pixels, "shape", None), orientation))
        return [FakeFace()]


class FakeConvex:
    def __init__(self, photos, start_status=200):
        self.photos = dict(photos)  # photoId -> bytes
        self.start_status = start_status
        self.requests = []
        self.results = []
        self.finished = False
        self._claimed = False

    def send(self, method, url, headers, body):
        self.requests.append((method, url, dict(headers)))
        parsed = urlparse(url)
        path = parsed.path
        data = json.loads(body) if body else None
        if method == "POST" and path == "/faces/runs":
            if self.start_status != 200:
                return self.start_status, json.dumps({"error": "x"}).encode()
            return 200, json.dumps({"runId": "run-1"}).encode()
        if method == "POST" and path == "/faces/claim":
            assert data["runId"] == "run-1"
            if self._claimed:
                return 200, json.dumps({"photos": []}).encode()
            self._claimed = True
            items = [{"photoId": p, "orientation": 1} for p in self.photos]
            return 200, json.dumps({"photos": items}).encode()
        if method == "GET" and path == "/faces/image":
            q = parse_qs(parsed.query)
            assert q["run"] == ["run-1"]
            return 200, self.photos[q["photo"][0]]
        if method == "POST" and path == "/faces/result":
            self.results.append(data)
            return 200, json.dumps({"result": "stored"}).encode()
        if method == "POST" and path == "/faces/finish":
            self.finished = True
            return 200, b'{"ok":true}'
        return 404, b"geen route"


def cfg():
    return load_config({"CONVEX_SITE_URL": URL, "FACES_SECRET": SECRET})


def test_een_run_met_een_goede_en_een_kapotte_foto():
    good = (FIXTURES / "obama.jpg").read_bytes()
    convex = FakeConvex({"foto-goed": good, "foto-kapot": b"dit is geen beeld"})
    detector = FakeDetector()
    code = run_once(cfg(), detector, convex.send)
    assert code == 0
    assert convex.finished
    by_photo = {r["photoId"]: r for r in convex.results}
    assert set(by_photo) == {"foto-goed", "foto-kapot"}
    bad = by_photo["foto-kapot"]
    assert set(bad) == {"runId", "photoId", "error"}
    assert bad["runId"] == "run-1"
    assert isinstance(bad["error"], str) and 0 < len(bad["error"]) <= 200
    ok = by_photo["foto-goed"]
    assert set(ok) == {"runId", "photoId", "model", "faces"}
    assert ok["model"] == MODEL
    assert ok["faces"] == [{"box": FakeFace().box, "score": 0.9, "embedding": FakeFace().embedding}]
    assert len(detector.calls) == 1 and detector.calls[0][1] == 1


def test_elk_verzoek_naar_convex_met_het_geheim():
    convex = FakeConvex({"foto-kapot": b"x"})
    run_once(cfg(), FakeDetector(), convex.send)
    assert convex.requests
    for method, url, headers in convex.requests:
        assert url.startswith(URL + "/faces/"), url
        assert headers.get("X-Faces-Secret") == SECRET
        assert "Authorization" not in headers


def test_er_loopt_al_een_run():
    convex = FakeConvex({"foto": b"x"}, start_status=409)
    assert run_once(cfg(), FakeDetector(), convex.send) == 0
    assert [r[1] for r in convex.requests] == [URL + "/faces/runs"]


def test_geweigerd_bij_het_beginnen(capsys):
    convex = FakeConvex({"foto": b"x"}, start_status=403)
    assert run_once(cfg(), FakeDetector(), convex.send) != 0
    out = capsys.readouterr()
    assert SECRET not in out.out + out.err
    assert [r[1] for r in convex.requests] == [URL + "/faces/runs"]
