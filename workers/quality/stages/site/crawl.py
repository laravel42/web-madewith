"""crawl: technical SEO checks on the build (dist/) or, with --live, on a sample of the live site.
With --check the stage fails when a blocking rule breaks (the pre-deploy gate): a sitemap URL that
is not a 200, indexable, self-canonical page; a canonical to a missing page or a redirect; a
redirect chain; a broken internal link; JSON-LD that does not parse."""
from __future__ import annotations

import os
import random
from pathlib import Path

from ... import crawler, paths
from ..base import Context, Result

DESCRIPTION = "technical SEO crawl of dist/ (or --live)"
WRITES = False


def run(ctx: Context) -> Result:
    o = ctx.options
    if o.get("live"):
        if o.get("urls"):
            urls = [l.strip() for l in Path(o["urls"]).read_text().splitlines() if l.strip()]
        else:
            sm = crawler.sitemap_urls(fetch=True)
            random.seed(7)
            urls = [paths.SITE + "/", paths.SITE + "/robots.txt"] + random.sample(sm, min(int(o.get("sample") or 200), len(sm)))
        rows = crawler.crawl_live(urls, int(o.get("concurrency") or 4), float(o.get("rate") or 8))
        s = crawler.live_summary(rows)
        r = Result("site.crawl", summary=f"live: {s['checked']} URLs, status {s['status']}, p50 {s['msP50']} ms, p95 {s['msP95']} ms",
                   counts=s["counts"], items=[{"kind": k, "examples": v} for k, v in s["findings"].items()])
        return r
    if not (paths.DIST / "index.html").exists():
        return Result("site.crawl", summary="no build in dist/: run `bun run build` first", ok=False)
    pages, sitemap, files = crawler.crawl_dist(os.cpu_count() or 4)
    a = crawler.analyse(pages, sitemap, files)
    failed = [k for k in crawler.CHECKS if a["counts"].get(k)]
    r = Result("site.crawl", counts={k: v for k, v in a["counts"].items() if v},
               items=[{"kind": k, "examples": v} for k, v in a["findings"].items()],
               summary=f"{a['pages']} pages ({a['redirectPages']} redirects), {a['indexablePages']} indexable, "
                       f"{a['sitemapUrls']} in the sitemap; click depth {a['clickDepth']}"
                       + (f"; FAILED: {', '.join(failed)}" if failed else ""),
               ok=not (o.get("check") and failed))
    for k, n in sorted(r.counts.items()):
        ctx.log(f"{k}: {n}")
    return r
