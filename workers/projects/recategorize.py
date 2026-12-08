#!/usr/bin/env python3
"""Re-run the category classifier over the published catalogs, in place.

The publisher assigns each project's category from shared/classify-signals.json
at publish time. After changing that table, run this to re-categorise the
already-published src/data/<slug>.json files without a database or a re-crawl:

    python workers/projects/recategorize.py            # all galleries
    python workers/projects/recategorize.py vue react  # some galleries
    python workers/projects/recategorize.py --dry-run  # report only

It classifies from the same name / description / topics the site shows, and
writes the files back in their existing format (2-space JSON, UTF-8, no
trailing newline) so the diff is only the changed "category" lines. Projects
the AI check has a verdict for (src/config/project-categories.json) keep it.
"""
from __future__ import annotations

import argparse
import json
import sys
from collections import Counter
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
DATA_DIR = ROOT / "src" / "data"
sys.path.insert(0, str(HERE))

from madewith_scraper import ai_categories  # noqa: E402
from madewith_scraper.classify_engine import classify_detailed  # noqa: E402


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("slugs", nargs="*", help="Gallery slugs to process (default: all).")
    parser.add_argument("--dry-run", action="store_true", help="Report the changes without writing.")
    args = parser.parse_args()

    moves: Counter[tuple[str, str]] = Counter()
    files = 0
    for path in sorted(DATA_DIR.glob("*.json")):
        raw = path.read_text(encoding="utf-8")
        try:
            data = json.loads(raw)
        except json.JSONDecodeError:
            continue
        if not isinstance(data, dict) or not isinstance(data.get("projects"), list):
            continue  # video-descriptions.json and other non-catalog files
        if args.slugs and data.get("slug") not in args.slugs:
            continue

        changed = 0
        for project in data["projects"]:
            # A category the AI check confirmed or corrected (category_check.py) stays.
            new = (ai_categories.category_for(project.get("fullName"))
                   or classify_detailed(project.get("name"), project.get("desc"), project.get("topics"))["category"])
            if new != project.get("category"):
                moves[(project.get("category"), new)] += 1
                project["category"] = new
                changed += 1
        if changed:
            files += 1
            if not args.dry_run:
                out = json.dumps(data, indent=2, ensure_ascii=False)
                path.write_text(out + ("\n" if raw.endswith("\n") else ""), encoding="utf-8")
            print(f"{'·' if args.dry_run else '✓'} {data['slug']:<14} {changed} re-categorised")

    total = sum(moves.values())
    print(f"\n{total} project(s) in {files} gallery file(s) {'would change' if args.dry_run else 'changed'}.")
    for (old, new), n in moves.most_common(12):
        print(f"  {old:>14} → {new:<14} {n}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
