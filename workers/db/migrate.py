#!/usr/bin/env python3
"""Apply the pipeline schema to DATABASE_URL (idempotent).

    bun run db:migrate

Runs workers/db/schema.sql (projects side), then the video migrations, then
makes sure every catalog technology in src/config/domain-catalog.json has its
technologies row so the crawler and importer can link repos to it.
"""
from __future__ import annotations

import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(ROOT / "workers" / "projects"))

from madewith_scraper import db  # noqa: E402  (loads .env, provides connect/ensure_technology)
from madewith_scraper.domains import load_domains  # noqa: E402

MIGRATIONS = [HERE / "schema.sql", *sorted((ROOT / "workers" / "videos" / "migrations").glob("*.sql"))]


def main() -> int:
    conn = db.connect(direct=True)  # schema changes over Neon's direct connection
    try:
        for path in MIGRATIONS:
            with conn.cursor() as cur:
                cur.execute(path.read_text(encoding="utf-8"))
            conn.commit()
            print(f"✓ {path.relative_to(ROOT)}")
        created = 0
        for domain in load_domains():
            before = db.get_technology_id(conn, domain["slug"])
            db.ensure_technology(
                conn,
                domain["slug"],
                name=domain.get("techName"),
                min_stars=domain["scrape"].get("minStars", 0),
            )
            created += before is None
        print(f"✓ technologies: {created} created, {len(load_domains()) - created} already present")
    finally:
        conn.close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
