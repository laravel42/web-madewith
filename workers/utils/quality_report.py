#!/usr/bin/env python3
"""
One quality report over the catalog: what is published, what the classifiers decided, what the
published texts claim, and what the last crawl found. Each problem lists the affected records so
it can be fixed, not just counted. Written to workers/logs/seo/quality-<date>.json.

  workers/.venv/bin/python workers/utils/quality_report.py            # full report (needs the local DB)
  workers/.venv/bin/python workers/utils/quality_report.py --no-db    # published data and crawl only

Sections:
  catalog      repos and pages published, duplicates across galleries, license coverage
  database     discovered / verified / uncertain / rejected pairs, manual overrides, deleted repos
  content      content_checks over every published text (license, leaks, links, repetition, markdown)
  crawl        the counts from the latest crawl_site.py report
"""
from __future__ import annotations

import argparse
import glob
import json
import os
import sys
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(Path(__file__).resolve().parent))
import content_checks  # noqa: E402

OUT = ROOT / "workers" / "logs" / "seo"
TEXT_FIELDS = ("desc", "descriptionMd", "seoTitle", "seoDescription")


def published() -> tuple[dict[str, dict], dict[str, list[str]]]:
    overrides = json.loads((ROOT / "src" / "config" / "project-overrides.json").read_text())
    by_repo, galleries = {}, defaultdict(list)
    for f in sorted(glob.glob(str(ROOT / "src" / "data" / "*.json"))):
        try:
            d = json.loads(Path(f).read_text())
        except (json.JSONDecodeError, OSError):
            continue
        if not isinstance(d, dict) or "projects" not in d:
            continue
        for p in d["projects"]:
            key = p["fullName"].lower()
            galleries[key].append(d["slug"])
            by_repo.setdefault(key, {**p, **overrides.get(p["fullName"], {}), **overrides.get(key, {})})
    return by_repo, galleries


def catalog_section(by_repo, galleries) -> dict:
    lic = Counter("none" if (p.get("license") or "—").strip() in ("—", "-", "NOASSERTION", "") else "spdx" for p in by_repo.values())
    return {
        "repos": len(by_repo),
        "pages": sum(len(v) for v in galleries.values()),
        "reposInSeveralGalleries": sum(1 for v in galleries.values() if len(v) > 1),
        "license": {"detected": lic["spdx"], "none": lic["none"],
                    "detectedShare": round(lic["spdx"] / max(1, len(by_repo)), 3)},
        "withAboutText": sum(1 for p in by_repo.values() if (p.get("descriptionMd") or "").strip()),
    }


def content_section(by_repo) -> dict:
    counts, examples = Counter(), defaultdict(list)
    for key, p in by_repo.items():
        for field in TEXT_FIELDS:
            for code, detail in content_checks.check(p.get(field) or "", name=p.get("name") or "", license=p.get("license")):
                counts[code] += 1
                if len(examples[code]) < 25:
                    examples[code].append({"repo": p["fullName"], "field": field, "detail": detail})
    return {"problems": dict(counts), "examples": dict(examples)}


def database_section() -> dict:
    sys.path.insert(0, str(ROOT / "workers" / "projects"))
    from madewith_scraper import db  # noqa: E402
    conn = db.connect()
    try:
        cur = conn.cursor()
        cur.execute("SELECT status, count(*) AS n FROM repository_technologies GROUP BY status ORDER BY 2 DESC")
        statuses = {r["status"]: r["n"] for r in cur.fetchall()}
        cur.execute("SELECT override_source, count(*) AS n FROM repository_technologies WHERE manual_override GROUP BY 1")
        overrides = {r["override_source"] or "manual": r["n"] for r in cur.fetchall()}
        cur.execute("""SELECT count(*) AS n,
                              count(*) FILTER (WHERE (metadata::jsonb -> 'github_gone') IS NOT NULL) AS gone,
                              count(*) FILTER (WHERE github_repository_id < 0) AS synthetic_ids,
                              count(*) FILTER (WHERE fork) AS forks, count(*) FILTER (WHERE archived) AS archived,
                              count(*) FILTER (WHERE license_spdx IS NULL OR license_spdx IN ('NOASSERTION','')) AS no_license
                       FROM repositories""")
        repos = dict(cur.fetchone())
        cur.execute("""SELECT r.github_repository_id AS id, count(*) AS n, array_agg(r.full_name) AS names
                       FROM repositories r WHERE r.github_repository_id > 0
                       GROUP BY 1 HAVING count(*) > 1 LIMIT 25""")
        dup_ids = [dict(r) for r in cur.fetchall()]
    finally:
        conn.close()
    return {"pairStatus": statuses, "manualOverrides": overrides, "repositories": repos, "duplicateGithubIds": dup_ids}


def crawl_section() -> dict | None:
    reports = sorted(glob.glob(str(OUT / "crawl" / "dist-*.json")))
    if not reports:
        return None
    r = json.loads(Path(reports[-1]).read_text())
    return {"report": os.path.relpath(reports[-1], ROOT), "pages": r["pages"], "indexable": r["indexablePages"],
            "sitemapUrls": r["sitemapUrls"], "clickDepth": r["clickDepth"], "counts": {k: v for k, v in r["counts"].items() if v}}


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--no-db", action="store_true")
    args = ap.parse_args()
    by_repo, galleries = published()
    report = {"at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
              "catalog": catalog_section(by_repo, galleries), "content": content_section(by_repo),
              "crawl": crawl_section()}
    if not args.no_db:
        try:
            report["database"] = database_section()
        except Exception as e:  # noqa: BLE001 — the rest of the report is still useful
            report["database"] = {"error": str(e)[:200]}
    out = OUT / f"quality-{datetime.now(timezone.utc):%Y-%m-%d}.json"
    out.write_text(json.dumps(report, indent=1, default=str))
    c = report["catalog"]
    print(f"catalog: {c['repos']} repos on {c['pages']} pages; {c['reposInSeveralGalleries']} in several galleries; "
          f"license detected for {c['license']['detected']} ({c['license']['detectedShare']:.0%})")
    print("content problems:", report["content"]["problems"])
    if report.get("database"):
        d = report["database"]
        print("database:", {k: d[k] for k in d if k != "duplicateGithubIds"}, "| duplicate GitHub ids:", len(d.get("duplicateGithubIds", [])))
    if report["crawl"]:
        print("crawl:", report["crawl"]["counts"])
    print(f"report: {out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
