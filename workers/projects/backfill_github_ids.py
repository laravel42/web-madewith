#!/usr/bin/env python3
"""
Real GitHub ids for repositories stored with a synthetic one (a negative hash of the name, written
when a repo was imported from published JSON). The numeric id never changes when a repo is renamed
or transferred, so it is what tells "same repo, new name" from "new repo, recycled name".

    workers/.venv/bin/python workers/projects/backfill_github_ids.py --dry-run
    workers/.venv/bin/python workers/projects/backfill_github_ids.py

For each synthetic row, GitHub (GraphQL through `gh`, 50 names per call) is asked for the repo by
its stored name:
  - found, id unused       → github_repository_id set; when GitHub now reports another name,
                             metadata.github_name records it (full_name is left as is: overrides,
                             hidden projects and categories are keyed by it)
  - found, id already used → another row is the same repository (a rename imported twice): left
                             alone, listed in the report for a person to merge
  - not found              → left alone (deleted or private; check_gone.py handles those)
Report: workers/logs/seo/github-ids.json.
"""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from madewith_scraper import db  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
REPORT = ROOT / "workers" / "logs" / "seo" / "github-ids.json"


def lookup(names: list[str]) -> dict[str, tuple[int, str] | None]:
    q = "query{" + " ".join(
        f'r{i}: repository(owner:{json.dumps(n.split("/")[0])}, name:{json.dumps(n.split("/", 1)[1])}){{databaseId nameWithOwner}}'
        for i, n in enumerate(names)) + "}"
    r = subprocess.run(["gh", "api", "graphql", "-f", f"query={q}"], capture_output=True, text=True)
    try:
        data = json.loads(r.stdout or "{}").get("data") or {}
    except json.JSONDecodeError:
        data = {}
    if not data and r.returncode:
        raise RuntimeError(r.stderr.strip()[:300])
    return {n: ((v["databaseId"], v["nameWithOwner"]) if (v := data.get(f"r{i}")) else None) for i, n in enumerate(names)}


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--limit", type=int, default=0)
    args = ap.parse_args()
    conn = db.connect()
    cur = conn.cursor()
    cur.execute("SELECT id, full_name FROM repositories WHERE github_repository_id < 0 ORDER BY stars DESC NULLS LAST")
    rows = cur.fetchall()[: args.limit or None]
    cur.execute("SELECT github_repository_id FROM repositories WHERE github_repository_id > 0")
    used = {r["github_repository_id"] for r in cur.fetchall()}
    print(f"{len(rows)} repositories with a synthetic id", flush=True)
    set_ids, renamed, duplicates, missing = 0, [], [], []
    for i in range(0, len(rows), 50):
        chunk = rows[i:i + 50]
        found = lookup([r["full_name"] for r in chunk])
        for r in chunk:
            hit = found.get(r["full_name"])
            if not hit:
                missing.append(r["full_name"])
                continue
            gid, name = hit
            if gid in used:
                duplicates.append({"row": r["full_name"], "githubId": gid, "githubName": name})
                continue
            used.add(gid)
            set_ids += 1
            if name.lower() != r["full_name"].lower():
                renamed.append({"stored": r["full_name"], "github": name})
            if not args.dry_run:
                cur.execute("""UPDATE repositories SET github_repository_id = %s,
                                 metadata = CASE WHEN %s THEN (COALESCE(metadata::jsonb, '{}'::jsonb)
                                            || jsonb_build_object('github_name', %s::text))::json ELSE metadata END,
                                 updated_at = now()
                               WHERE id = %s""", (gid, name.lower() != r["full_name"].lower(), name, r["id"]))
        if not args.dry_run:
            conn.commit()
        if (i // 50) % 20 == 19:
            print(f"  {i + len(chunk)}/{len(rows)}", flush=True)
    conn.close()
    REPORT.parent.mkdir(parents=True, exist_ok=True)
    REPORT.write_text(json.dumps({"set": set_ids, "renamed": renamed, "duplicates": duplicates, "notFound": missing}, indent=1))
    print(f"{set_ids} ids set{' (dry run)' if args.dry_run else ''}; {len(renamed)} renamed on GitHub; "
          f"{len(duplicates)} duplicate rows of one repository; {len(missing)} not found. Report: {REPORT}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
