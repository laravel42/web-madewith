"""JSON snapshots from the local Postgres for the dev-only admin panel.

    workers/.venv/bin/python workers/admin/dev_status.py videos
    workers/.venv/bin/python workers/admin/dev_status.py projects

videos   — transcript status counts, and the videos with no English captions
           (hidden from the site) or still waiting to be transcribed.
projects — repos found by the crawl that the new-project bar holds back
           (under NEW_PROJECT_MIN_STARS stars with no website, or no description).
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "workers" / "projects"))
sys.path.insert(0, str(ROOT / "workers" / "videos"))


def videos() -> dict:
    import transcribe_youtube as t  # noqa: PLC0415

    conn = t.db_connect()
    with t._dict_cursor(conn) as cur:  # noqa: SLF001
        cur.execute("SELECT coalesce(transcript_status, 'pending') AS status, count(*) AS n "
                    "FROM youtube_videos GROUP BY 1 ORDER BY 2 DESC")
        counts = {r["status"]: r["n"] for r in cur.fetchall()}
        cur.execute("""SELECT youtube_video_id AS id, catalog_slug AS gallery, title, view_count AS views,
                              coalesce(transcript_status, 'pending') AS status
                       FROM youtube_videos
                       WHERE coalesce(transcript_status, 'pending') IN ('unavailable', 'pending', 'failed')
                       ORDER BY view_count DESC NULLS LAST LIMIT 300""")
        rows = cur.fetchall()
    return {"counts": counts, "videos": rows}


def projects() -> dict:
    import publish  # noqa: PLC0415
    from madewith_scraper import db  # noqa: PLC0415
    from madewith_scraper.domains import load_domains  # noqa: PLC0415
    from madewith_scraper.normalize import filter_repos  # noqa: PLC0415

    live = publish._live_anywhere()  # noqa: SLF001
    held: dict[str, dict] = {}
    conn = db.connect()
    try:
        for domain in load_domains():
            for repo in filter_repos(domain, db.load_repos_for_slug(conn, domain["slug"])):
                name = (repo.get("full_name") or "").lower()
                if not name or name in live or name in held or publish.passes_new_bar(repo):
                    continue
                held[name] = {"repo": repo.get("full_name"), "gallery": domain["slug"],
                              "stars": int(repo.get("stars") or repo.get("stargazers_count") or 0),
                              "website": bool((repo.get("homepage_url") or "").strip()),
                              "description": bool((repo.get("description") or "").strip())}
    finally:
        conn.close()
    rows = sorted(held.values(), key=lambda r: -r["stars"])
    return {"min_stars": publish.NEW_MIN_STARS, "count": len(rows), "projects": rows[:300]}


if __name__ == "__main__":
    part = sys.argv[1] if len(sys.argv) > 1 else ""
    if part not in {"videos", "projects"}:
        print(json.dumps({"error": "usage: dev_status.py videos|projects"}))
        sys.exit(2)
    try:
        print(json.dumps(videos() if part == "videos" else projects(), default=str))
    except Exception as exc:  # noqa: BLE001 - the panel shows the message
        print(json.dumps({"error": f"{type(exc).__name__}: {exc}"}))
        sys.exit(1)
