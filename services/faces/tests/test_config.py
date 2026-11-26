"""WP43 §A12, invariant 4: instellingen alleen via twee omgevingsvariabelen.

Ontbreekt er een of klopt hij niet, dan stopt het proces meteen met een
niet-nul exitcode en een melding die de naam noemt, nooit de waarde. Geen
standaardwaarde.
"""

import os
import subprocess
import sys
from pathlib import Path

import pytest

from faces_service.config import ConfigError, load_config

SERVICE_DIR = Path(__file__).resolve().parent.parent
SECRET = "0f3a9c7e51b2d84a6e9f0c1b7d3a5e28c4f6a1b9e07d2c5a8f3b6e1d4c9a7f02"  # verzonnen
URL = "https://voorbeeld-123.eu-west-1.convex.site"


def test_geldig():
    cfg = load_config({"CONVEX_SITE_URL": URL, "FACES_SECRET": SECRET})
    assert cfg.site_url.rstrip("/") == URL
    assert cfg.secret == SECRET


def test_andere_variabelen_doen_er_niet_toe():
    cfg = load_config({"CONVEX_SITE_URL": URL, "FACES_SECRET": SECRET, "HOME": "/x", "PATH": "/bin"})
    assert cfg.secret == SECRET


@pytest.mark.parametrize(
    "env, missing",
    [
        ({}, ["CONVEX_SITE_URL", "FACES_SECRET"]),
        ({"FACES_SECRET": SECRET}, ["CONVEX_SITE_URL"]),
        ({"CONVEX_SITE_URL": URL}, ["FACES_SECRET"]),
        ({"CONVEX_SITE_URL": "", "FACES_SECRET": SECRET}, ["CONVEX_SITE_URL"]),
        ({"CONVEX_SITE_URL": URL, "FACES_SECRET": ""}, ["FACES_SECRET"]),
    ],
)
def test_ontbreekt(env, missing):
    with pytest.raises(ConfigError) as err:
        load_config(env)
    for name in missing:
        assert name in str(err.value)


def test_te_kort_geheim_noemt_de_naam_niet_de_waarde():
    short = SECRET[:31]
    with pytest.raises(ConfigError) as err:
        load_config({"CONVEX_SITE_URL": URL, "FACES_SECRET": short})
    assert "FACES_SECRET" in str(err.value)
    assert short not in str(err.value)
    assert short[:8] not in str(err.value)


@pytest.mark.parametrize("url", ["http://voorbeeld.convex.site", "voorbeeld.convex.site", "ftp://x"])
def test_adres_moet_https_zijn(url):
    with pytest.raises(ConfigError) as err:
        load_config({"CONVEX_SITE_URL": url, "FACES_SECRET": SECRET})
    assert "CONVEX_SITE_URL" in str(err.value)
    assert SECRET not in str(err.value)


def _run_module(env):
    clean = {"PATH": os.environ.get("PATH", ""), "PYTHONPATH": str(SERVICE_DIR), **env}
    return subprocess.run(
        [sys.executable, "-m", "faces_service"],
        cwd=SERVICE_DIR,
        env=clean,
        capture_output=True,
        text=True,
        timeout=60,
    )


def test_proces_stopt_meteen_zonder_omgeving():
    proc = _run_module({})
    assert proc.returncode != 0
    out = proc.stdout + proc.stderr
    assert "CONVEX_SITE_URL" in out
    assert "FACES_SECRET" in out


def test_proces_lekt_het_geheim_niet():
    short = SECRET[:20]
    proc = _run_module({"CONVEX_SITE_URL": "http://geen-https.example", "FACES_SECRET": short})
    assert proc.returncode != 0
    out = proc.stdout + proc.stderr
    assert short not in out
