"""Eén run (§A12): beginnen, foto's ophalen tot er niets meer is, afmelden.

`send(method, url, headers, body) -> (status, body)` is de enige weg naar
buiten (invariant 5): alleen het Convex-adres, met `X-Faces-Secret`. Een fout
bij één foto wordt een resultaat met `error`, en de run gaat door. De log
noemt per run alleen aantallen: nooit het geheim, een kenmerk of een plek.
"""

import json
import sys
from typing import Callable, Optional, Tuple
from urllib.parse import urlencode

import numpy as np

from . import MODEL
from .config import Config

Send = Callable[[str, str, dict, Optional[bytes]], Tuple[int, bytes]]

SECRET_HEADER = "X-Faces-Secret"
MAX_ERROR = 200
MAX_ROUNDS = 10_000  # een vangnet; een run stopt als `claim` leeg is


def log(message: str) -> None:
    print(f"[faces] {message}", file=sys.stderr, flush=True)


class _Stop(Exception):
    """De run kan niet verder (geweigerd, netwerk, onverwacht antwoord)."""


def _decode(data: bytes):
    import cv2

    pixels = cv2.imdecode(np.frombuffer(data, dtype=np.uint8), cv2.IMREAD_COLOR)
    return pixels


def run_once(config: Config, detector, send: Send) -> int:
    headers = {SECRET_HEADER: config.secret, "Content-Type": "application/json"}

    def call(method: str, path: str, body: Optional[dict] = None, query: Optional[dict] = None):
        url = f"{config.site_url}{path}"
        if query:
            url = f"{url}?{urlencode(query)}"
        data = json.dumps(body).encode() if body is not None else None
        h = headers if data is not None else {SECRET_HEADER: config.secret}
        try:
            return send(method, url, dict(h), data)
        except Exception as err:  # netwerk, time-out
            raise _Stop(f"{method} {path}: {type(err).__name__}") from None

    counts = {"fotos": 0, "gezichten": 0, "fouten": 0}
    try:
        status, body = call("POST", "/faces/runs", {})
        if status == 409:
            log("er loopt al een run; niets te doen")
            return 0
        if status != 200:
            raise _Stop(f"run niet begonnen (status {status})")
        run_id = json.loads(body)["runId"]

        for _ in range(MAX_ROUNDS):
            status, body = call("POST", "/faces/claim", {"runId": run_id})
            if status != 200:
                raise _Stop(f"claim gaf status {status}")
            photos = json.loads(body).get("photos", [])
            if not photos:
                break
            for item in photos:
                photo_id = item["photoId"]
                result = _process(call, detector, run_id, photo_id, item.get("orientation", 1))
                counts["fotos"] += 1
                if "error" in result:
                    counts["fouten"] += 1
                else:
                    counts["gezichten"] += len(result["faces"])
                status, _ = call("POST", "/faces/result", result)
                if status != 200:
                    log(f"resultaat niet aangenomen (status {status})")

        call("POST", "/faces/finish", {"runId": run_id})
        log(f"klaar: {counts['fotos']} foto's, {counts['gezichten']} gezichten, {counts['fouten']} fouten")
        return 0
    except _Stop as stop:
        log(f"gestopt: {stop}; tot dan {counts['fotos']} foto's, {counts['fouten']} fouten")
        return 1
    except (ValueError, KeyError, TypeError) as err:
        log(f"gestopt: onverwacht antwoord ({type(err).__name__})")
        return 1


def _process(call, detector, run_id: str, photo_id: str, orientation) -> dict:
    def error(reason: str) -> dict:
        return {"runId": run_id, "photoId": photo_id, "error": reason[:MAX_ERROR]}

    status, data = call("GET", "/faces/image", query={"run": run_id, "photo": photo_id})
    if status != 200:
        return error(f"beeld niet beschikbaar (status {status})")
    pixels = _decode(data) if data else None
    if pixels is None:
        return error("beeld onleesbaar")
    try:
        faces = detector.faces(pixels, int(orientation))
    except Exception as err:
        return error(f"herkenning mislukt ({type(err).__name__})")
    return {
        "runId": run_id,
        "photoId": photo_id,
        "model": MODEL,
        "faces": [{"box": f.box, "score": f.score, "embedding": list(f.embedding)} for f in faces],
    }
