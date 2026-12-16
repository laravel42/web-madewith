"""articles.links: internal links in article bodies that lead through a redirect or to a missing
page (linking.py)."""
from __future__ import annotations

from ... import articles
from ...linking import Linker
from ..base import Context, Result

DESCRIPTION = "internal links in article bodies"
WRITES = True


def run(ctx: Context) -> Result:
    r = Result("articles.links")
    linker = Linker(ctx.catalog)
    for a in articles.load():
        changes: list[str] = []
        new = linker.fix(a.body, changes)
        if changes:
            a.body = new
            r.add("article", article=a.slug, changes=changes)
            if ctx.apply:
                a.save()
                r.written.append(str(a.path))
    r.summary = f"{r.counts.get('article', 0)} articles with links to fix"
    return r
