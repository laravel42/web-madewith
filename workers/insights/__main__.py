"""Original research reports from the catalog (MadeWithWhat Insights, /insights/ on the site).

    workers/.venv/bin/python workers/insights list
    workers/.venv/bin/python workers/insights build open-source-licenses

Each report module computes everything from the published catalog and the database and returns the
report: findings, tables, methodology, limitations and the per-repository data behind it. `build`
writes src/data/insights/<slug>.json (what the page shows) and public/insights/<slug>.csv (the
per-repository rows behind it); the site renders the report at /insights/<slug>/.
"""
from __future__ import annotations

import argparse
import csv
import json
import sys
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # workers/: the quality package

from insights import combinations, licenses, maintenance  # noqa: E402
from quality import paths  # noqa: E402
from quality.catalog import Catalog  # noqa: E402

REPORTS = {m.SLUG: m for m in (licenses, combinations, maintenance)}
OUT = paths.DATA / "insights"
CSV_DIR = paths.ROOT / "public" / "insights"  # served as /insights/<slug>.csv


def main() -> int:
    ap = argparse.ArgumentParser(prog="insights", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("list")
    b = sub.add_parser("build")
    b.add_argument("slugs", nargs="+", help="report slugs, or all")
    args = ap.parse_args()
    if args.cmd == "list":
        for slug, mod in REPORTS.items():
            print(f"{slug:<28} {mod.TITLE}")
        return 0
    slugs = list(REPORTS) if args.slugs == ["all"] else args.slugs
    cat = Catalog.load()
    OUT.mkdir(parents=True, exist_ok=True)
    for slug in slugs:
        report = REPORTS[slug].build(cat, date.today().isoformat())
        data = report.pop("data")
        # A table with no rows (creation years before projects.created has run) is left out.
        report["sections"] = [x for x in report["sections"] if not x.get("table") or x["table"]["rows"]]
        report["keyFindings"] = [f for f in report["keyFindings"] if f]
        CSV_DIR.mkdir(parents=True, exist_ok=True)
        with (CSV_DIR / f"{slug}.csv").open("w", newline="", encoding="utf-8") as f:
            w = csv.writer(f)
            w.writerow(data["columns"])
            w.writerows(data["rows"])
        report["dataFile"] = {"path": f"/insights/{slug}.csv", "columns": data["columns"], "describe": data.get("describe", {}), "rows": len(data["rows"])}
        path = OUT / f"{slug}.json"
        path.write_text(json.dumps(report, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
        print(f"{slug}: {report['snapshot']['uniqueRepositories']} repositories, snapshot {report['snapshot']['id']} → {path}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
