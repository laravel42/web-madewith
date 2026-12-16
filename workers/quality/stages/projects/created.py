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
CHUNK = 1000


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
        conn.commit()  # end the read: lookups take minutes and Postgres ends idle transactions
        for i in range(0, len(rows), CHUNK):  # saved per chunk, so an interruption keeps the work done
            chunk = rows[i:i + CHUNK]
            found = github.lookup([x["full_name"] for x in chunk], "createdAt", workers=4)
            dates = []
            for row in chunk:
                hit = found.get(row["full_name"])
                if not hit or not hit.get("createdAt"):
                    r.add("not_found", repo=row["full_name"])
                    continue
                dates.append((hit["createdAt"], row["id"]))
            cur.executemany("UPDATE repositories SET github_created_at = %s WHERE id = %s AND github_created_at IS NULL", dates)
            r.counts["filled"] = r.counts.get("filled", 0) + len(dates)
            conn.commit()
            ctx.log(f"{min(i + CHUNK, len(rows))}/{len(rows)}")
    finally:
        conn.close()
    r.summary = f"{r.counts.get('filled', 0)} creation dates stored; {r.counts.get('not_found', 0)} repositories not found on GitHub"
    return r
