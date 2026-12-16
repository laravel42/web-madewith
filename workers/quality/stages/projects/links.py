"""projects.links: internal links in project texts and in gallery copy (all three of its stores:
gallery_copy.py) that lead through a redirect or to a missing page (linking.py)."""
from __future__ import annotations

from ... import gallery_copy
from ...catalog import TEXT_FIELDS
from ...linking import Linker
from ..base import Context, Result

DESCRIPTION = "internal links in project texts and gallery copy"
WRITES = True


def run(ctx: Context) -> Result:
    r = Result("projects.links")
    linker = Linker(ctx.catalog)
    cat = ctx.catalog
    for e in cat.entries():
        for field in TEXT_FIELDS:
            changes: list[str] = []
            new = linker.fix(cat.text(e, field), changes)
            if changes:
                cat.set_text(e, field, new)
                r.add("project_text", repo=e.repo, gallery=e.gallery, field=field, changes=changes)
    copy_changes: list[str] = []
    for store, slugs in gallery_copy.apply_everywhere(lambda t: linker.fix(t, copy_changes), ctx.apply).items():
        for slug in slugs:
            r.add("gallery_copy", store=store, gallery=slug)
    r.summary = f"{r.counts.get('project_text', 0)} project texts and {r.counts.get('gallery_copy', 0)} gallery copies with links to fix"
    return r
