"""created: the date each published repository was created on GitHub (createdAt), stored in
repositories.github_created_at where it is empty. It is the repository's age, not the date
MadeWithWhat discovered it (discovered_at), and feeds the Insights reports and project pages.
Only empty values are filled; nothing is overwritten."""
from __future__ import annotations

import sys

from ... import github, paths
from ..base import Context, Result

DESCRIPTION = "GitHub creation dates for published repositories (fills empty values only)"
WRITES = True


def run(ctx: Context) -> Result:
    sys.path.insert(0, str(paths.WORKERS / "projects"))
    from madewith_scraper import db
    r = Result("projects.created")
    live = ctx.catalog.live()
    conn = db.connect()
    try:
        cur = conn.cursor()
        cur.execute("SELECT id, full_name FROM repositories WHERE github_created_at IS NULL ORDER BY stars DESC NULLS LAST")
        rows = [x for x in cur.fetchall() if x["full_name"].lower() in live][: ctx.limit or None]
        ctx.log(f"{len(rows)} published repositories without a creation date")
        if not ctx.apply:
            r.counts["missing"] = len(rows)
            r.summary = f"{len(rows)} published repositories have no creation date (run with --apply to fetch them from GitHub)"
            return r
        found = github.lookup([x["full_name"] for x in rows], "createdAt",
                              progress=lambda i, n: ctx.log(f"{i}/{n}") if i % 2500 == 0 else None)
        for row in rows:
            hit = found.get(row["full_name"])
            if not hit or not hit.get("createdAt"):
                r.add("not_found", repo=row["full_name"])
                continue
            cur.execute("UPDATE repositories SET github_created_at = %s WHERE id = %s AND github_created_at IS NULL",
                        (hit["createdAt"], row["id"]))
            r.counts["filled"] = r.counts.get("filled", 0) + 1
        conn.commit()
    finally:
        conn.close()
    r.summary = f"{r.counts.get('filled', 0)} creation dates stored; {r.counts.get('not_found', 0)} repositories not found on GitHub"
    return r
