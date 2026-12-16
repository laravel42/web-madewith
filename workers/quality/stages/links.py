"""links: internal links in model-written texts (project texts, blog articles, gallery copy) that
lead nowhere or through a redirect. Each site link — a path or a full madewithwhat.net address — is:

  - pointed at its destination when the address redirects (src/lib/redirect-map.mjs),
  - kept when the page exists (a live project page, or a page in the last build),
  - made plain text when it is a project page that is gone (a link labelled with the project to a
    gallery that no longer lists it would mislead),
  - otherwise pointed at the gallery it names ("/technologies/php" → /php/), or made plain text.

Gallery copy is fixed in all three of its stores (gallery_copy.py)."""
from __future__ import annotations

import json
import re

from .. import gallery_copy, paths
from ..catalog import TEXT_FIELDS
from ..redirects import redirect_map
from .base import Context, Result

DESCRIPTION = "internal links through redirects or to missing pages"
WRITES = True
SITE_LINK = re.compile(r"(?<!!)\[([^\]]+)\]\(((?:https?://(?:www\.)?madewithwhat\.net)?(/[^)\s]*))\)")


def norm(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", "", str(s).lower())


class Linker:
    def __init__(self, ctx: Context):
        self.redirects = redirect_map()
        self.projects = {e.path for e in ctx.catalog.entries()}
        domains = json.loads(paths.DOMAIN_CATALOG.read_text())
        self.galleries: dict[str, str] = {}
        for d in domains:
            for k in (d["slug"], d.get("techName"), f"{d['slug']}js", d["slug"].replace("-", "")):
                if k:
                    self.galleries[norm(k)] = d["slug"]
        self.gallery_roots = {f"/{s}/" for s in ctx.catalog.galleries}

    def exists(self, path: str) -> bool:
        clean = path.split("?")[0].split("#")[0]
        if clean in ("", "/") or clean in self.gallery_roots or clean in self.projects:
            return True
        if "/project/" in clean:
            return False
        if not (paths.DIST / "index.html").exists():
            return True  # no build to check against: leave it
        f = paths.DIST / clean.lstrip("/")
        return f.is_file() or (f / "index.html").exists()

    def gallery_for(self, path: str) -> str | None:
        for part in reversed([p for p in path.split("?")[0].split("/") if p]):
            if (g := self.galleries.get(norm(part))):
                return f"/{g}/"
        return None

    def fix(self, text: str, changes: list[str]) -> str:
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


def run(ctx: Context) -> Result:
    r = Result("links")
    linker = Linker(ctx)
    cat = ctx.catalog
    for e in cat.entries():
        for field in TEXT_FIELDS:
            changes: list[str] = []
            new = linker.fix(cat.text(e, field), changes)
            if changes:
                cat.set_text(e, field, new)
                r.add("project_text", repo=e.repo, gallery=e.gallery, field=field, changes=changes)
    for f in sorted(paths.BLOG.rglob("*.md")):
        text = f.read_text(encoding="utf-8")
        changes = []
        new = linker.fix(text, changes)
        if changes:
            r.add("article", file=str(f.relative_to(paths.ROOT)), changes=changes)
            if ctx.apply:
                f.write_text(new, encoding="utf-8")
                r.written.append(str(f))
    copy_changes: list[str] = []
    stores = gallery_copy.apply_everywhere(lambda t: linker.fix(t, copy_changes), ctx.apply)
    for store, slugs in stores.items():
        for slug in slugs:
            r.add("gallery_copy", store=store, gallery=slug)
    r.summary = (f"{r.counts.get('project_text', 0)} project texts, {r.counts.get('article', 0)} articles and "
                 f"{r.counts.get('gallery_copy', 0)} gallery copies with links to fix")
    return r
