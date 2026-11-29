"""`python -m faces_service`: één run, dan stoppen (invariant 2).

Exitcode 0: klaar, of er liep al een run. Niet 0: de instellingen kloppen
niet, of de run kon niet beginnen of stopte halverwege (§A12).
"""

import os
import sys
from pathlib import Path

from .config import ConfigError, load_config

TIMEOUT_S = 60


def _send(method, url, headers, body):
    """De enige weg naar buiten. Een redirect wordt niet gevolgd: het 3xx-antwoord is het antwoord (A12)."""
    import urllib.error
    import urllib.request

    class NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, req, fp, code, msg, headers, newurl):
            return None

    opener = urllib.request.build_opener(NoRedirect)
    req = urllib.request.Request(url, data=body, headers=headers, method=method)
    try:
        with opener.open(req, timeout=TIMEOUT_S) as res:
            return res.status, res.read()
    except urllib.error.HTTPError as err:
        return err.code, err.read()


def main() -> int:
    try:
        config = load_config(os.environ)
    except ConfigError as err:
        print(f"[faces] instellingen: {err}", file=sys.stderr)
        return 2
    from .detect import Detector
    from .run import run_once

    models = Path(os.environ.get("FACES_MODELS_DIR", Path(__file__).resolve().parent.parent / "models"))
    try:
        detector = Detector(models)
    except FileNotFoundError as err:
        print(f"[faces] {err}", file=sys.stderr)
        return 3

    # Alleen het Convex-adres (invariant 5): elk verzoek gaat naar config.site_url.
    def send(method, url, headers, body):
        if not url.startswith(config.site_url + "/"):
            raise ValueError("adres buiten Convex")
        return _send(method, url, headers, body)

    return run_once(config, detector, send)


if __name__ == "__main__":
    sys.exit(main())
