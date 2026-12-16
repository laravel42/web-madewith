"""report: one picture of catalog quality: what is published, license coverage, what the
classifiers decided, what published texts get wrong (rules.check) and what the last crawl found.
Every problem lists the affected records, so it can be fixed, not only counted."""
from __future__ import annotations

import json
import sys
from collections import Counter

from .. import paths, rules
from .base import Context, Result

DESCRIPTION = "catalog, database, text and crawl quality report"
WRITES = False
FIELDS = ("desc", "descriptionMd", "seoTitle", "seoDescription")


def database() -> dict:
    sys.path.insert(0, str(paths.WORKERS / "projects"))
    from madewith_scraper import db
    conn = db.connect()
    try:
        cur = conn.cursor()
        cur.execute("SELECT status, count(*) AS n FROM repository_technologies GROUP BY status")
        pairs = {r["status"]: r["n"] for r in cur.fetchall()}
        cur.execute("SELECT coalesce(override_source, 'manual') AS s, count(*) AS n FROM repository_technologies WHERE manual_override GROUP BY 1")
        overrides = {r["s"]: r["n"] for r in cur.fetchall()}
        cur.execute("""SELECT count(*) AS repositories,
                              count(*) FILTER (WHERE (metadata::jsonb -> 'github_gone') IS NOT NULL) AS gone_on_github,
                              count(*) FILTER (WHERE github_repository_id < 0) AS synthetic_ids,
                              count(*) FILTER (WHERE archived) AS archived
                       FROM repositories""")
        return {"pairs": pairs, "manualOverrides": overrides, **dict(cur.fetchone())}
    finally:
        conn.close()


def last_crawl() -> dict | None:
    runs = sorted(paths.LOGS.glob("*/*-crawl.json"))
    return json.loads(runs[-1].read_text()) if runs else None


def run(ctx: Context) -> Result:
    cat = ctx.catalog
    repos = cat.repos()
    first = {k: v[0] for k, v in repos.items()}
    r = Result("report")
    kinds = Counter(rules.license_kind(cat.effective(e).get("license")) for e in first.values())
    for key, e in first.items():
        p = cat.effective(e)
        for field in FIELDS:
            for code, detail in rules.check(p.get(field) or "", name=p.get("name") or "", license=p.get("license")):
                r.add(code, repo=e.repo, field=field, detail=detail)
    r.counts = {"repos": len(repos), "pages": sum(len(v) for v in repos.values()),
                "reposInSeveralGalleries": sum(1 for v in repos.values() if len(v) > 1),
                "license_spdx": kinds["spdx"], "license_custom": kinds["custom"], "license_none": kinds["none"],
                **{f"text_{k}": v for k, v in r.counts.items()}}
    try:
        db_stats = database()
        r.items.insert(0, {"kind": "database", **db_stats})
    except Exception as e:  # noqa: BLE001
        db_stats = {"error": str(e)[:120]}
    crawl = last_crawl()
    if crawl:
        r.items.insert(0, {"kind": "crawl", "at": crawl["at"], "summary": crawl["summary"], "counts": crawl["counts"]})
    texts = {k: v for k, v in r.counts.items() if k.startswith("text_")}
    r.summary = (f"{r.counts['repos']} repos on {r.counts['pages']} pages; licenses {kinds['spdx']} identified, "
                 f"{kinds['custom']} custom, {kinds['none']} none; text problems {texts or 'none'}")
    ctx.log(f"database: {db_stats}")
    return r
