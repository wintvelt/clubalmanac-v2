#!/usr/bin/env python3
"""WP43 §A9, gate-stap 1: de steekproef. Alleen op dev.

Schrijft *groot* van de nieuwste foto's van één lid, rechtop en met het vak
van zijn gezicht erop, naar scripts/.data/wp43/<lid-id>/ (in .gitignore).
Leest via `npx convex run faces:sample` (een interne action, dashboard-rechten):
de bytes komen mee in het antwoord, er is geen storage-link (besluit 17). Geen
kenmerken. Gooi de map daarna weg.

    services/faces/.venv/bin/python scripts/wp43/steekproef.py <lid-id> [aantal]

Weigert met een prod-sleutel of prod-deployment (CONVEX_DEPLOY_KEY of
CONVEX_DEPLOYMENT die met `prod:` begint, of `--prod`).
"""

import base64
import json
import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "services" / "faces"))

import cv2  # noqa: E402
import numpy as np  # noqa: E402

from faces_service.orientation import upright  # noqa: E402


def deployment_from_env_local() -> str:
    env_local = ROOT / ".env.local"
    if not env_local.is_file():
        return ""
    for line in env_local.read_text().splitlines():
        if line.startswith("CONVEX_DEPLOYMENT="):
            return line.split("=", 1)[1].split("#", 1)[0].strip()
    return ""


def refuse_prod(argv) -> None:
    key = os.environ.get("CONVEX_DEPLOY_KEY", "")
    deployment = os.environ.get("CONVEX_DEPLOYMENT", "") or deployment_from_env_local()
    if "--prod" in argv or key.startswith("prod:") or deployment.startswith("prod:"):
        sys.exit("steekproef: alleen op dev; geweigerd voor prod")
    if not key.startswith("dev:") and not deployment.startswith("dev:"):
        sys.exit("steekproef: geen dev-deployment gevonden (CONVEX_DEPLOYMENT=dev:… in .env.local of CONVEX_DEPLOY_KEY=dev:…)")


def main(argv) -> int:
    args = [a for a in argv if not a.startswith("--")]
    refuse_prod(argv)
    if not args:
        print(__doc__, file=sys.stderr)
        return 2
    user_id = args[0]
    limit = int(args[1]) if len(args) > 1 else 10
    payload = json.dumps({"userId": user_id, "limit": limit})
    proc = subprocess.run(
        ["npx", "convex", "run", "faces:sample", payload],
        cwd=ROOT,
        capture_output=True,
        text=True,
    )
    if proc.returncode != 0:
        print(proc.stderr, file=sys.stderr)
        return proc.returncode
    items = json.loads(proc.stdout)
    out_dir = ROOT / "scripts" / ".data" / "wp43" / user_id
    out_dir.mkdir(parents=True, exist_ok=True)
    for item in items:
        if not item["image"]:
            print(f"{item['photoId']}: geen groot", file=sys.stderr)
            continue
        data = base64.b64decode(item["image"])
        flags = cv2.IMREAD_COLOR | cv2.IMREAD_IGNORE_ORIENTATION
        raw = cv2.imdecode(np.frombuffer(data, dtype=np.uint8), flags)
        if raw is None:
            print(f"{item['photoId']}: onleesbaar", file=sys.stderr)
            continue
        box = item["box"]
        if box:
            h, w = raw.shape[:2]
            p0 = (int(box["x"] * w), int(box["y"] * h))
            p1 = (int((box["x"] + box["w"]) * w), int((box["y"] + box["h"]) * h))
            cv2.rectangle(raw, p0, p1, (0, 255, 0), max(2, w // 300))
        img = upright(raw, item["orientation"])
        path = out_dir / f"{item['photoId']}-{item['how']}.jpg"
        cv2.imwrite(str(path), img)
        print(path.relative_to(ROOT))
    print(f"klaar; gooi {out_dir.relative_to(ROOT)} weg na het nalopen", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
