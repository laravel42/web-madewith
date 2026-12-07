#!/usr/bin/env python3
"""Weekly check: flag catalog repos that GitHub no longer has.

The crawler only works from GitHub search results, so a repo deleted (or made
private, or DMCA-blocked) after it joined the catalog keeps its row and stays
on the site. This asks GitHub about every published repo, 100 per GraphQL
query (one rate-limit point each), and:

  - flags a repo GitHub can't resolve with metadata.github_gone, after
    confirming it through the REST API (404 or 451); publish.py leaves
    flagged rows out of every gallery and redirect-moved.mjs points the old
    page at its gallery;
  - clears the flag from a repo that resolves again.

Renamed and transferred repos resolve under their new name, so they are not
flagged. Nothing is deleted from the database. The galleries change at the
next publish; this script doesn't publish or deploy.

If more than MAX_GONE_SHARE of the repos come back missing at once, it
assumes something is wrong (token, API outage) and writes nothing.

  workers/.venv/bin/python workers/projects/check_gone.py [--dry-run]
"""
from __future__ import annotations

import argparse
import json
import logging
import os
import sys
import time
from datetime import UTC, datetime
from pathlib import Path

import requests
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent
REPO_ROOT = BASE_DIR.parent.parent
sys.path.insert(0, str(BASE_DIR))
from madewith_scraper import db  # noqa: E402

load_dotenv(REPO_ROOT / ".env")
load_dotenv(REPO_ROOT / "workers" / ".env")

GRAPHQL = "https://api.github.com/graphql"
REST = "https://api.github.com/repos/"
BATCH = 100
MAX_GONE_SHARE = 0.02

log = logging.getLogger("check_gone")


def published_names() -> set[str]:
    """Every repo in a published gallery (src/data/<slug>.json)."""
    names: set[str] = set()
    catalog = json.loads((REPO_ROOT / "src/config/domain-catalog.json").read_text(encoding="utf-8"))
    for d in catalog:
        path = REPO_ROOT / "src" / "data" / f"{d['slug']}.json"
        if path.exists():
            for p in json.loads(path.read_text(encoding="utf-8")).get("projects") or []:
                if p.get("fullName"):
                    names.add(p["fullName"])
    return names


def flagged_names(conn) -> set[str]:
    with conn.cursor() as cur:
        cur.execute("SELECT full_name FROM repositories WHERE metadata::jsonb ? 'github_gone'")
        return {r["full_name"] for r in cur.fetchall()}


def post_graphql(session: requests.Session, query: str) -> dict:
    for attempt in range(6):
        r = session.post(GRAPHQL, json={"query": query}, timeout=90)
        if r.status_code in (403, 429, 502, 503, 504):
            time.sleep(min(120, 5 * 2 ** attempt))
            continue
        r.raise_for_status()
        return r.json()
    raise RuntimeError("GitHub GraphQL kept failing")


def unresolved(session: requests.Session, names: list[str]) -> set[str]:
    """Names GraphQL answers NOT_FOUND for. Any other error stops the run."""
    missing: set[str] = set()
    for start in range(0, len(names), BATCH):
        chunk = names[start:start + BATCH]
        fields = " ".join(
            f"r{i}: repository(owner: {json.dumps(n.split('/', 1)[0])}, name: {json.dumps(n.split('/', 1)[1])}) {{ id }}"
            for i, n in enumerate(chunk)
        )
        body = post_graphql(session, f"query {{ {fields} }}")
        data = body.get("data") or {}
        for err in body.get("errors") or []:
            if err.get("type") != "NOT_FOUND":
                raise RuntimeError(f"GitHub GraphQL error: {err.get('type')}: {err.get('message')}")
        for i, n in enumerate(chunk):
            if data.get(f"r{i}") is None:
                missing.add(n)
        if (start // BATCH) % 50 == 49:
            log.info("checked %d/%d", start + len(chunk), len(names))
    return missing


def confirm_gone(session: requests.Session, name: str) -> int | None:
    """REST status if the repo is really gone (404/451), else None."""
    for attempt in range(4):
        r = session.get(REST + name, timeout=30)
        if r.status_code in (404, 451):
            return r.status_code
        if r.status_code in (403, 429) or r.status_code >= 500:
            time.sleep(min(60, 5 * 2 ** attempt))
            continue
        return None
    return None


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--dry-run", action="store_true", help="report only, write nothing")
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")

    token = os.getenv("GITHUB_TOKEN")
    if not token:
        log.error("GITHUB_TOKEN is missing from .env")
        return 2
    session = requests.Session()
    session.headers.update({"Authorization": f"Bearer {token}", "Accept": "application/vnd.github+json"})

    conn = db.connect()
    try:
        flagged = flagged_names(conn)
        published = published_names()
        names = sorted({n for n in published} | flagged, key=str.lower)
        log.info("checking %d repos (%d published, %d already flagged)", len(names), len(published), len(flagged))

        missing = unresolved(session, names)
        flagged_lower = {n.lower() for n in flagged}
        new_gone: dict[str, int] = {}
        for n in sorted(missing):
            if n.lower() in flagged_lower:
                continue
            status = confirm_gone(session, n)
            if status:
                new_gone[n] = status
        back = sorted(n for n in flagged if n not in missing)

        if published and len(new_gone) > MAX_GONE_SHARE * len(published):
            log.error("%d of %d published repos look gone (over %.0f%%); writing nothing — check the token or GitHub",
                      len(new_gone), len(published), MAX_GONE_SHARE * 100)
            return 1

        for n, status in new_gone.items():
            log.info("gone (%d): %s", status, n)
        for n in back:
            log.info("back on GitHub: %s", n)
        if args.dry_run:
            log.info("dry run: %d would be flagged, %d unflagged", len(new_gone), len(back))
            return 0

        now = datetime.now(UTC).isoformat()
        with conn.cursor() as cur:
            for n, status in new_gone.items():
                cur.execute(
                    """UPDATE repositories
                          SET metadata = (COALESCE(metadata::jsonb, '{}'::jsonb) || %s::jsonb)::json
                        WHERE lower(full_name) = lower(%s)""",
                    (json.dumps({"github_gone": {"at": now, "status": status}}), n),
                )
            for n in back:
                cur.execute(
                    """UPDATE repositories
                          SET metadata = (metadata::jsonb - 'github_gone')::json
                        WHERE lower(full_name) = lower(%s)""",
                    (n,),
                )
        conn.commit()
        log.info("done: %d newly gone, %d back; galleries change at the next publish", len(new_gone), len(back))
        return 0
    finally:
        conn.close()


if __name__ == "__main__":
    raise SystemExit(main())
