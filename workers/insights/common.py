"""Helpers the reports share."""
from __future__ import annotations

import json

from quality import paths


def tech_names() -> dict[str, str]:
    """Gallery slug → technology name ("next" → "Next.js")."""
    try:
        return {d["slug"]: d.get("techName") or d["slug"] for d in json.loads(paths.DOMAIN_CATALOG.read_text())}
    except (OSError, ValueError, KeyError):
        return {}


def gallery_cell(slug: str, names: dict[str, str]) -> dict:
    """A table cell that names a technology and links to its gallery."""
    return {"text": names.get(slug, slug), "href": f"/{slug}/"}


def project_cell(entry) -> dict:
    """A table cell naming a repository and linking to its project page."""
    return {"text": entry.repo, "href": entry.path}


def stars(n: int) -> int:
    return int(n or 0)
