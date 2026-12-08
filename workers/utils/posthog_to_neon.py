#!/usr/bin/env python3
"""Copy the newsletter signups and project submissions recorded in PostHog into Neon.

    workers/.venv/bin/python workers/utils/posthog_to_neon.py --dry-run
    workers/.venv/bin/python workers/utils/posthog_to_neon.py

Since August 2026 the newsletter forms sent signups only to PostHog (the
`newsletter_subscription_recorded` event), and submissions were mirrored there
as `project_submission_recorded`; the Postgres tables in Neon are where the
Neon Functions (functions/newsletter.ts, functions/submissions.ts) now store
them. This reads every such event with a HogQL query and inserts what Neon
does not have yet, keeping each record's original time:

- newsletter_subscribers: one row per (email, scope, slug), dated by the first
  signup; an address already there is left as it is.
- submissions: one row per event, status from the event (pending by default);
  a submission with the same gallery, repository and time is skipped.

Safe to re-run. Reading PostHog needs a personal API key with query:read
(PostHog → Settings → Personal API keys) in .env as POSTHOG_PERSONAL_API_KEY;
the site's project token can only send events. POSTHOG_API_HOST defaults to
https://us.posthog.com and POSTHOG_PROJECT_ID to the key's current project.
"""
from __future__ import annotations

import argparse
import os
import re
import sys
from pathlib import Path

import psycopg
import requests
from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parents[2]
load_dotenv(ROOT / ".env")

API_HOST = (os.getenv("POSTHOG_API_HOST") or "https://us.posthog.com").rstrip("/")
PROJECT = os.getenv("POSTHOG_PROJECT_ID") or "@current"
EMAIL = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")

NEWSLETTER_QUERY = """
SELECT lower(trim(toString(properties.email))) AS email,
       coalesce(nullIf(toString(properties.scope), ''), 'network') AS scope,
       coalesce(lower(toString(properties.slug)), '') AS slug,
       min(timestamp) AS first_at
FROM events
WHERE event = 'newsletter_subscription_recorded' AND properties.email IS NOT NULL
GROUP BY email, scope, slug
ORDER BY first_at
LIMIT 100000
"""

SUBMISSIONS_QUERY = """
SELECT toString(properties.slug), toString(properties.repo_url), toString(properties.name),
       toString(properties.description), toString(properties.category), toString(properties.demo_url),
       toString(properties.submission_status), timestamp
FROM events
WHERE event = 'project_submission_recorded' AND properties.repo_url IS NOT NULL
ORDER BY timestamp
LIMIT 100000
"""


def hogql(key: str, query: str) -> list[list]:
    r = requests.post(f"{API_HOST}/api/projects/{PROJECT}/query/",
                      headers={"Authorization": f"Bearer {key}"},
                      json={"query": {"kind": "HogQLQuery", "query": query}}, timeout=120)
    if r.status_code in (401, 403):
        sys.exit(f"PostHog refused the key ({r.status_code}): it needs the query:read scope. {r.text[:200]}")
    r.raise_for_status()
    return r.json().get("results") or []


def iso(value) -> str:
    """PostHog timestamps in the same ISO shape the app stores (…T…Z)."""
    s = str(value).replace(" ", "T")
    s = re.sub(r"(\.\d{3})\d*", r"\1", s)
    return re.sub(r"(\+00:00|Z)?$", "Z", s, count=1)


def clean(value) -> str | None:
    s = (str(value).strip() if value is not None else "")
    return None if s in ("", "None", "null") else s


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--dry-run", action="store_true", help="read PostHog and report, write nothing")
    args = ap.parse_args()

    key = os.getenv("POSTHOG_PERSONAL_API_KEY")
    if not key:
        sys.exit("POSTHOG_PERSONAL_API_KEY is missing from .env (see the note at the top of this script).")
    db_url = os.getenv("DATABASE_URL_UNPOOLED") or os.getenv("DATABASE_URL")
    if not db_url:
        sys.exit("DATABASE_URL_UNPOOLED is missing from .env.")

    signups = [r for r in hogql(key, NEWSLETTER_QUERY) if r[0] and EMAIL.match(r[0])]
    submissions = [r for r in hogql(key, SUBMISSIONS_QUERY) if clean(r[1])]
    print(f"PostHog: {len(signups)} newsletter signup(s), {len(submissions)} project submission(s)")

    added_signups = added_submissions = 0
    with psycopg.connect(db_url) as conn, conn.cursor() as cur:
        for email, scope, slug, first_at in signups:
            scope = scope if scope in ("network", "domain") else "network"
            if scope == "network":
                slug = ""
            cur.execute(
                """INSERT INTO newsletter_subscribers (email, scope, slug, status, created_at)
                   VALUES (%s, %s, %s, 'active', %s) ON CONFLICT (email, scope, slug) DO NOTHING""",
                (email, scope, slug, iso(first_at)))
            added_signups += cur.rowcount
        for slug, repo_url, name, description, category, demo_url, status, at in submissions:
            created = iso(at)
            cur.execute("SELECT 1 FROM submissions WHERE slug = %s AND repo_url = %s AND created_at = %s",
                        (clean(slug) or "", clean(repo_url), created))
            if cur.fetchone():
                continue
            cur.execute(
                """INSERT INTO submissions (slug, repo_url, name, description, category, demo_url, status, created_at)
                   VALUES (%s, %s, %s, %s, %s, %s, %s, %s)""",
                (clean(slug) or "", clean(repo_url), clean(name) or clean(repo_url), clean(description),
                 clean(category), clean(demo_url),
                 clean(status) if clean(status) in ("pending", "approved", "rejected") else "pending", created))
            added_submissions += 1
        if args.dry_run:
            conn.rollback()
        else:
            conn.commit()

    verb = "would add" if args.dry_run else "added"
    print(f"Neon: {verb} {added_signups} newsletter subscriber(s) and {added_submissions} submission(s); "
          f"the rest were already there.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
