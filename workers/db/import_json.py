#!/usr/bin/env python3
"""Rebuild the pipeline database from the published JSON (no GitHub calls).

    bun run db:import                 # projects + videos from src/data
    bun run db:import -- vue react    # some galleries
    bun run db:import -- --videos-only

The published catalogs are what the live site is built from, so they are the
durable copy of the catalog. Each project is turned back into the GitHub
payload shape the publisher stores and written with the same
`madewith_scraper.db.upsert_repository` a crawl uses — repo row, topics,
languages, metrics, star snapshot and technology link.

Rows get a synthetic (negative) github_repository_id derived from the repo
name; the next `bun run add:projects` crawl that sees a repo swaps in the real
id. Safe to re-run: existing repos are updated, not duplicated.

What the JSON can't restore: long LLM-written READMEs (never published), star
history (only today's count), and crawl progress (the next crawl starts fresh).
"""
from __future__ import annotations

import argparse
import json
import sys
import time
from collections import Counter
from pathlib import Path

import psycopg

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(ROOT / "workers" / "projects"))

from madewith_scraper import db  # noqa: E402
from madewith_scraper.domains import load_domains  # noqa: E402


def to_github_payload(p: dict) -> dict:
    """Published project → the GitHub REST-ish dict upsert_repository expects."""
    owner, _, repo_name = (p.get("fullName") or "").partition("/")
    # Some published entries list a language twice (e.g. JavaScript 72% and
    # 20%); repository_languages keeps one row per language, so merge them.
    merged: dict[str, dict] = {}
    for l in p.get("langs") or []:
        if not l.get("name"):
            continue
        m = merged.setdefault(l["name"], {"name": l["name"], "pct": 0, "size": 0})
        m["pct"] += l.get("pct") or 0
        m["size"] += l.get("size") or 0
    langs = sorted(merged.values(), key=lambda l: l["pct"], reverse=True)
    license_ = p.get("license")
    return {
        "name": p.get("name") or repo_name,
        "full_name": p.get("fullName"),
        "description": p.get("desc"),
        "stargazers_count": int(p.get("stars") or 0),
        "forks_count": p.get("forks"),
        "open_issues": p.get("issues"),
        "subscribers_count": p.get("watchers"),
        "owner": {"login": p.get("author") or owner, "avatar_url": p.get("avatar")},
        "html_url": p.get("repoUrl"),
        "homepage": p.get("demo"),
        "topics": list(p.get("topics") or []),
        "language": langs[0]["name"] if langs else None,
        "_langs": langs,
        "license": {"spdx_id": license_} if license_ and license_ not in ("—", "-") else None,
        "pushed_at": p.get("pushedAt"),
        "_versions": list(p.get("versions") or []),  # release tags; normalise() republishes them
        "fork": False,
        "archived": False,
        "_import_source": "published-json",
    }


def stamp_discovered_at(conn, projects: list[dict]) -> int:
    """Give imported repos their real first-seen date (the published `addedAt`).

    upsert_repository stamps discovered_at = now() on insert, which would make
    every imported repo look "just discovered" to `add:projects`, whose
    description step only targets recent finds. Only rows that came from this
    import are touched; a repo a crawl has since re-found keeps its own date.
    """
    rows = [(p["addedAt"], p["fullName"]) for p in projects if p.get("addedAt") and p.get("fullName")]
    if not rows:
        return 0
    with conn.cursor() as cur:
        cur.executemany(
            """UPDATE repositories SET discovered_at = %s
               WHERE lower(full_name) = lower(%s)
                 AND metadata::jsonb ->> 'source' = 'published-json'""",
            rows,
        )
    conn.commit()
    return len(rows)


def import_videos(conn, slugs: list[str]) -> None:
    """src/data/videos/<slug>.json → youtube_videos.

    Videos whose AI-structured transcript is already published
    (src/data/transcripts/<id>.json) are marked transcribed, so `add:videos`
    only transcribes the ones that still lack one.
    """
    sys.path.insert(0, str(ROOT / "workers" / "videos"))
    from madewith_youtube import youtube_db  # noqa: E402

    done = {p.stem for p in (ROOT / "src" / "data" / "transcripts").glob("*.json")}
    total = marked = 0
    for slug in slugs:
        path = ROOT / "src" / "data" / "videos" / f"{slug}.json"
        if not path.exists():
            continue
        videos = json.loads(path.read_text(encoding="utf-8")).get("videos") or []
        for v in videos:
            channel_url = v.get("channelUrl") or ""
            youtube_db.upsert_video(conn, slug, {
                "youtube_video_id": v["id"],
                "title": v.get("title") or "",
                "description": v.get("description"),
                "channel_id": channel_url.rstrip("/").rsplit("/", 1)[-1] or "unknown",
                "channel_title": v.get("channel") or "",
                "published_at": v.get("publishedAt"),
                "duration_seconds": v.get("durationSeconds"),
                "view_count": v.get("views"),
                "like_count": v.get("likes"),
                "definition": v.get("definition"),
                "thumbnail_url": v.get("thumbnail"),
                "video_url": v.get("url") or f"https://www.youtube.com/watch?v={v['id']}",
                "quality_score": v.get("qualityScore"),
            })
        ids = [v["id"] for v in videos if v.get("id") in done]
        if ids:
            with conn.cursor() as cur:
                cur.execute(
                    """UPDATE youtube_videos SET transcript_status = 'fetched',
                              transcript_fetched_at = COALESCE(transcript_fetched_at, now())
                       WHERE youtube_video_id = ANY(%s)""",
                    (ids,),
                )
            conn.commit()
        total += len(videos)
        marked += len(ids)
        print(f"✓ {slug:<14} {len(videos):>4} videos ({len(ids)} already transcribed)")
    print(f"\nVideos: {total} imported, {marked} marked transcribed, {total - marked} left for add:videos")


def main() -> int:
    parser = argparse.ArgumentParser(description="Rebuild the pipeline DB from src/data/*.json")
    parser.add_argument("slugs", nargs="*", help="Gallery slugs (default: every catalog gallery).")
    only = parser.add_mutually_exclusive_group()
    only.add_argument("--projects-only", action="store_true")
    only.add_argument("--videos-only", action="store_true")
    only.add_argument("--dates-only", action="store_true",
                      help="Only reset imported repos' discovered_at to their published addedAt.")
    args = parser.parse_args()

    catalog = {d["slug"] for d in load_domains()}
    slugs = [s for s in (args.slugs or sorted(catalog)) if s in catalog]
    conn = db.connect()
    totals: Counter[str] = Counter()
    started = time.monotonic()
    if args.videos_only:
        try:
            import_videos(conn, slugs)
        finally:
            conn.close()
        return 0
    try:
        for slug in slugs:
            path = ROOT / "src" / "data" / f"{slug}.json"
            if not path.exists():
                print(f"· {slug:<14} no published JSON")
                continue
            if db.get_technology_id(conn, slug) is None:
                print(f"✗ {slug:<14} no technologies row — run `bun run db:migrate` first")
                return 1
            projects = json.loads(path.read_text(encoding="utf-8")).get("projects") or []
            if args.dates_only:
                print(f"✓ {slug:<14} {stamp_discovered_at(conn, projects):>5} dates")
                continue
            counts: Counter[str] = Counter()
            for p in projects:
                if not p.get("fullName"):
                    counts["skipped"] += 1
                    continue
                try:
                    counts[db.upsert_repository(conn, slug, to_github_payload(p))] += 1
                except psycopg.errors.UniqueViolation:
                    # Two names hashing to the same synthetic id; the next crawl
                    # brings this repo back with its real id.
                    conn.rollback()
                    counts["id-collision"] += 1
            stamp_discovered_at(conn, projects)
            totals.update(counts)
            detail = ", ".join(f"{k} {v}" for k, v in sorted(counts.items()))
            print(f"✓ {slug:<14} {len(projects):>5} projects  ({detail})")
        if not args.projects_only and not args.dates_only:
            print()
            import_videos(conn, slugs)
    finally:
        conn.close()
    print(f"\nDone in {time.monotonic() - started:.0f}s: " + ", ".join(f"{k} {v}" for k, v in sorted(totals.items())))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
