"""Internal links in model-written text: each site link — a path or a full madewithwhat.net
address — is

  - pointed at its destination when the address redirects (src/lib/redirect-map.mjs),
  - kept when the page exists (a live project page, a gallery, or a page in the last build),
  - made plain text when it is a project page that is gone (a link labelled with the project to a
    gallery that no longer lists it would mislead),
  - otherwise pointed at the gallery it names ("/technologies/php" → /php/), or made plain text.

Shared by the links stages of projects, articles and videos.
"""
from __future__ import annotations

import json
import re

from . import paths
from .catalog import Catalog
from .redirects import redirect_map

SITE_LINK = re.compile(r"(?<!!)\[([^\]]+)\]\(((?:https?://(?:www\.)?madewithwhat\.net)?(/[^)\s]*))\)")


def _norm(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", "", str(s).lower())


class Linker:
    dist = paths.DIST  # the build that non-project paths are checked against

    def __init__(self, catalog: Catalog):
        self.redirects = redirect_map()
        self.projects = {e.path for e in catalog.entries()}
        self.gallery_roots = {f"/{s}/" for s in catalog.galleries}
        self.galleries: dict[str, str] = {}
        for d in json.loads(paths.DOMAIN_CATALOG.read_text()):
            for k in (d["slug"], d.get("techName"), f"{d['slug']}js", d["slug"].replace("-", "")):
                if k:
                    self.galleries[_norm(k)] = d["slug"]

    def exists(self, path: str) -> bool:
        clean = path.split("?")[0].split("#")[0]
        if clean in ("", "/") or clean in self.gallery_roots or clean in self.projects:
            return True
        if "/project/" in clean:
            return False
        if not (self.dist / "index.html").exists():
            return True  # no build to check against: leave it
        f = self.dist / clean.lstrip("/")
        return f.is_file() or (f / "index.html").exists()

    def gallery_for(self, path: str) -> str | None:
        for part in reversed([p for p in path.split("?")[0].split("/") if p]):
            if (g := self.galleries.get(_norm(part))):
                return f"/{g}/"
        return None

    def fix(self, text: str, changes: list[str]) -> str:
        """`text` with its site links fixed; each change is appended to `changes`."""
        def one(m):
            label, _, path = m.groups()
            clean = path.split("?")[0].split("#")[0]
            if (to := self.redirects.get(clean)):
                changes.append(f"{path} → {to}")
                return f"[{label}]({to})"
            if self.exists(path):
                return m.group(0)
            if "/project/" in clean:
                changes.append(f"{path} → (text)")
                return label
            if (to := self.gallery_for(path)) and self.exists(to):
                changes.append(f"{path} → {to}")
                return f"[{label}]({to})"
            changes.append(f"{path} → (text)")
            return label
        return SITE_LINK.sub(one, text or "")
