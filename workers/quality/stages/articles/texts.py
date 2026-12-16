"""articles.texts: mechanical repairs to article bodies (repairs.py): localhost links become text,
unclosed code fences are closed. Drafts included."""
from __future__ import annotations

from ... import articles
from ...repairs import repair
from ..base import Context, Result

DESCRIPTION = "localhost links and unclosed code fences in article bodies"
WRITES = True


def run(ctx: Context) -> Result:
    r = Result("articles.texts")
    for a in articles.load():
        new, changes = repair(a.body)
        if changes:
            a.body = new
            r.add("repaired", article=a.slug, changes=changes[:10])
            if ctx.apply:
                a.save()
                r.written.append(str(a.path))
    r.summary = f"{r.counts.get('repaired', 0)} articles repaired"
    return r
