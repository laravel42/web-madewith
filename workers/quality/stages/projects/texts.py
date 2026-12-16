"""projects.texts: mechanical repairs to About texts (repairs.py): repo-relative links point at the
file on GitHub, localhost links become text, unclosed code fences are closed."""
from __future__ import annotations

from ...repairs import repair
from ..base import Context, Result

DESCRIPTION = "repo-relative and localhost links, unclosed code fences in About texts"
WRITES = True


def run(ctx: Context) -> Result:
    cat = ctx.catalog
    r = Result("projects.texts")
    for e in cat.entries():
        new, changes = repair(cat.text(e, "descriptionMd"), e.project.get("repoUrl") or "")
        if changes:
            cat.set_text(e, "descriptionMd", new)
            r.add("repaired", repo=e.repo, gallery=e.gallery, changes=changes[:10])
    r.summary = f"{r.counts.get('repaired', 0)} texts repaired"
    return r
