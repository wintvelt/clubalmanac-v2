"""Instellingen, alleen via twee omgevingsvariabelen (invariant 4, §A12).

Ontbreekt er een of klopt hij niet, dan een ConfigError die de naam noemt en
nooit de waarde. Geen standaardwaarde.
"""

from dataclasses import dataclass
from typing import Mapping

MIN_SECRET_LENGTH = 32


class ConfigError(Exception):
    """Een instelling ontbreekt of klopt niet. De melding noemt alleen namen."""


@dataclass(frozen=True)
class Config:
    site_url: str
    secret: str

    def __repr__(self) -> str:  # het geheim nooit in een log of traceback
        return f"Config(site_url={self.site_url!r}, secret=<verborgen>)"


def load_config(env: Mapping[str, str]) -> Config:
    problems = []
    url = env.get("CONVEX_SITE_URL", "")
    secret = env.get("FACES_SECRET", "")
    if not url:
        problems.append("CONVEX_SITE_URL ontbreekt")
    elif not url.startswith("https://") or len(url) <= len("https://"):
        problems.append("CONVEX_SITE_URL moet met https:// beginnen")
    if not secret:
        problems.append("FACES_SECRET ontbreekt")
    elif len(secret) < MIN_SECRET_LENGTH:
        problems.append(f"FACES_SECRET is korter dan {MIN_SECRET_LENGTH} tekens")
    if problems:
        raise ConfigError("; ".join(problems))
    return Config(site_url=url.rstrip("/"), secret=secret)
