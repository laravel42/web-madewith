"""metrics: today's GitHub counters for every published repository, stored as history.

One row per repository and day in repository_star_snapshots (stars) and one in repository_metrics
(stars, forks). Growth and trending need these daily observations: the
Insights reports and rankings only use what was observed, never interpolated values. Saved every
1,000 repositories, so an interrupted run keeps what it fetched; running twice a day updates the
same day's row.
"""
from __future__ import annotations

import json
import sys

from ... import github, paths
from ..base import Context, Result

DESCRIPTION = "daily star and fork counts for published repos (history for growth rankings)"
WRITES = True
CHUNK = 1000
FIELDS = "stargazerCount forkCount isArchived"  # issue and watcher counts make each call several times slower


def run(ctx: Context) -> Result:
    sys.path.insert(0, str(paths.WORKERS / "projects"))
    from madewith_scraper import db
    r = Result("projects.metrics")
    live = ctx.catalog.live()
    conn = db.connect()
    try:
        cur = conn.cursor()
        cur.execute("SELECT id, full_name FROM repositories ORDER BY stars DESC NULLS LAST")
        rows = [x for x in cur.fetchall() if x["full_name"].lower() in live][: ctx.limit or None]
        conn.commit()
        if not ctx.apply:
            r.counts["repositories"] = len(rows)
            r.summary = f"{len(rows)} published repositories would get today's counts (run with --apply)"
            return r
        for i in range(0, len(rows), CHUNK):
            chunk = rows[i:i + CHUNK]
            found = github.lookup([x["full_name"] for x in chunk], FIELDS, workers=int(ctx.options.get("workers") or 4))
            snaps, metrics = [], []
            for row in chunk:
                hit = found.get(row["full_name"])
                if not hit:
                    r.add("not_found", repo=row["full_name"])
                    continue
                snaps.append((row["id"], hit["stargazerCount"]))
                metrics.append((row["id"], hit["stargazerCount"], hit["forkCount"],
                                json.dumps({"source": "projects.metrics", "archived": hit["isArchived"]})))
            # executemany sends the batch in one pipeline (psycopg 3): one round trip, not 2,000.
            cur.executemany("""INSERT INTO repository_star_snapshots (repository_id, snapshot_date, stars, created_at)
                               VALUES (%s, CURRENT_DATE, %s, now())
                               ON CONFLICT (repository_id, snapshot_date) DO UPDATE SET stars = EXCLUDED.stars""", snaps)
            cur.executemany("""INSERT INTO repository_metrics (repository_id, captured_at, stars, forks, source_payload, created_at, updated_at)
                               VALUES (%s, date_trunc('day', now()), %s, %s, %s, now(), now())
                               ON CONFLICT (repository_id, captured_at) DO UPDATE SET stars = EXCLUDED.stars, forks = EXCLUDED.forks,
                                 source_payload = EXCLUDED.source_payload, updated_at = now()""", metrics)
            r.counts["stored"] = r.counts.get("stored", 0) + len(snaps)
            conn.commit()
            ctx.log(f"{min(i + CHUNK, len(rows))}/{len(rows)}")
    finally:
        conn.close()
    r.summary = f"{r.counts.get('stored', 0)} repositories' counts stored for today; {r.counts.get('not_found', 0)} not found on GitHub"
    return r
