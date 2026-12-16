#!/usr/bin/env python3
"""
Repositories published twice: once under the name they had before a rename or transfer, once under
the current one (the same GitHub id, found by backfill_github_ids.py; e.g. facebook/docusaurus and
meta/docusaurus). The copy under the old name is hidden and each of its pages redirects to the
repository's page under the current name.

    workers/.venv/bin/python workers/projects/merge_renamed.py --dry-run
    workers/.venv/bin/python workers/projects/merge_renamed.py
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "workers" / "admin"))
import content_actions as ca  # noqa: E402

REPORT = ROOT / "workers" / "logs" / "seo" / "github-ids.json"


def main() -> int:
    dry = "--dry-run" in sys.argv
    dupes = json.loads(REPORT.read_text())["duplicates"]
    files = list(ca.gallery_files())
    galleries = {p: json.loads(p.read_text(encoding="utf-8")) for p in files}
    live = {pr["fullName"].lower() for d in galleries.values() for pr in d.get("projects", [])}
    # old name → current name, only when both are on the site and the names differ
    pairs = {d["row"].lower(): d["githubName"].lower() for d in dupes
             if d["row"].lower() != d["githubName"].lower() and d["row"].lower() in live and d["githubName"].lower() in live}
    redirects = ca.load(ca.PROJECT_REDIRECTS, {})
    removed = 0
    for path, data in galleries.items():
        keep = []
        for p in data.get("projects", []):
            current = pairs.get(p["fullName"].lower())
            if current:
                # repo = the current name: the build resolves it to that repo's canonical page
                redirects[f"/{data['slug']}/project/{p['slug']}/"] = {"repo": current, "to": f"/{data['slug']}/"}
                removed += 1
            else:
                keep.append(p)
        if len(keep) != len(data.get("projects", [])):
            data["projects"] = keep
            if not dry:
                path.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"{len(pairs)} repos published under an old name; {removed} pages redirect to the current name{' (dry run)' if dry else ''}")
    if not dry:
        hidden = ca.load(ca.HIDDEN_PROJECTS, [])
        ca.save_list(ca.HIDDEN_PROJECTS, [*hidden, *sorted(set(pairs) - set(hidden))])
        ca.PROJECT_REDIRECTS.write_text(json.dumps(redirects, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    return 0


if __name__ == "__main__":
    sys.exit(main())
