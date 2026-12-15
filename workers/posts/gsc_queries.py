"""Search queries that could become blog articles, for the nightly writer.

    workers/.venv/bin/python workers/posts/gsc_queries.py [--days 90] [--out PATH]

Signed in to Search Console (the admin's "Connect with Google", or
GSC_SERVICE_ACCOUNT_FILE and GSC_SITE in .env for a service account), it downloads the last --days of queries and refreshes
workers/posts/data/gsc-queries.json. Without them it reuses that file (a manual
export) as long as it is under 45 days old.

It keeps the queries with article intent ("websites built with django",
"sveltekit starter", "astro vs laravel"), drops people looking for one project
by name and the "X vs pnpm" noise, and writes the ideas file the writer reads:
the queries by impressions, the titles already on the blog, and the topics
written in earlier runs.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
import urllib.parse
from datetime import date, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "workers" / "utils"))
DATA = ROOT / "workers" / "posts" / "data"
QUERIES = DATA / "gsc-queries.json"
TOPICS_LOG = DATA / "written-topics.jsonl"
SITE_BLOG = ROOT / "src" / "content" / "blog"

INTENT = re.compile(
    r"\b(vs|versus|best|top|examples?|sample|showcase|built (with|on)|made with|created with|using|use|"
    r"websites?|sites?|apps?|projects?|open[ -]?source|starter|template|boilerplate|kit|alternatives?|"
    r"how to|install|tutorial|guide|ecommerce|e-commerce|cms|admin|dashboard|integration|integrate|"
    r"migrat\w*|architecture|clean|windows|deploy\w*|self[- ]hosted|headless|ui|case study|development|"
    r"framework|chatbot|rag|agentic|evals?|marketplace|saas|apm|monitoring)\b",
    re.I,
)
PACKAGE_MANAGER_VS = re.compile(r"\b(npm|pnpm|yarn)\b.*\bvs\b|\bvs\b.*\b(npm|pnpm|yarn)\b", re.I)
SEARCH_OPERATOR = re.compile(r"^[%+\"]|site:|intitle:|github\b|\.com\b|/")


def fetch(days: int) -> dict | None:
    _load_env()
    # The admin's "Connect with Google" sign-in, else the service account (workers/utils/gsc_report.py).
    from gsc_report import credentials  # noqa: PLC0415
    from notify_search import _post_json  # noqa: PLC0415

    try:
        creds = credentials()
    except RuntimeError as exc:
        print(f"Search Console: {exc}", file=sys.stderr)
        return None
    if not creds:
        return None
    token, site = creds
    end = date.today() - timedelta(days=2)  # the last two days are incomplete
    url = f"https://www.googleapis.com/webmasters/v3/sites/{urllib.parse.quote(site, safe='')}/searchAnalytics/query"
    status, body = _post_json(url, {"startDate": (end - timedelta(days=days)).isoformat(), "endDate": end.isoformat(),
                                    "dimensions": ["query", "page"], "rowLimit": 5000},
                              {"Authorization": f"Bearer {token}"})
    if status != 200:
        print(f"Search Console: HTTP {status}: {body[:200]}", file=sys.stderr)
        return None
    best: dict[str, dict] = {}
    for row in json.loads(body).get("rows", []):
        query, page = row["keys"]
        entry = best.setdefault(query, {"query": query, "clicks": 0, "impressions": 0, "page": page, "position": None})
        entry["clicks"] += int(row["clicks"])
        entry["impressions"] += int(row["impressions"])
        if entry["position"] is None or row["position"] < entry["position"]:
            entry["position"], entry["page"] = round(row["position"], 1), page
    return {"source": f"Search Console API, {site}, last {days} days", "exported": date.today().isoformat(),
            "rows": sorted(best.values(), key=lambda r: -r["impressions"])}


def _load_env() -> None:
    try:
        from dotenv import load_dotenv  # noqa: PLC0415
        load_dotenv(ROOT / ".env")
    except ImportError:
        pass


def article_queries(rows: list[dict]) -> list[dict]:
    keep = []
    for row in rows:
        q = row["query"].strip().lower()
        if len(q.split()) < 2 or SEARCH_OPERATOR.search(q) or PACKAGE_MANAGER_VS.search(q):
            continue
        if INTENT.search(q):
            keep.append(row)
    return keep


def blog_titles() -> list[str]:
    titles = []
    for path in SITE_BLOG.rglob("*.md"):
        m = re.search(r'^title: "?(.*?)"?$', path.read_text(encoding="utf-8"), re.M)
        if m:
            titles.append(m.group(1))
    return sorted(set(titles))


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--days", type=int, default=90)
    ap.add_argument("--out", type=Path, default=DATA / "topic-ideas.json")
    args = ap.parse_args()

    DATA.mkdir(parents=True, exist_ok=True)
    fresh = fetch(args.days)
    if fresh:
        QUERIES.write_text(json.dumps(fresh, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
        data = fresh
    elif QUERIES.exists():
        data = json.loads(QUERIES.read_text(encoding="utf-8"))
        age = (date.today() - date.fromisoformat(data["exported"])).days
        if age > 45:
            print(f"Search queries are {age} days old and Search Console is not configured "
                  "(GSC_SERVICE_ACCOUNT_FILE); no ideas written.", file=sys.stderr)
            return 1
        print(f"Using saved queries from {data['exported']} ({data['source']}).")
    else:
        print("No Search Console access and no saved queries; no ideas written.", file=sys.stderr)
        return 1

    written = []
    if TOPICS_LOG.exists():
        written = [json.loads(line) for line in TOPICS_LOG.read_text(encoding="utf-8").splitlines() if line.strip()]
    ideas = {
        "source": data["source"],
        "exported": data["exported"],
        "queries": article_queries(data["rows"])[:200],
        "existing_blog_titles": blog_titles(),
        "topics_written_before": written[-60:],
    }
    args.out.write_text(json.dumps(ideas, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"{len(ideas['queries'])} article-intent queries, {len(ideas['existing_blog_titles'])} existing titles "
          f"→ {args.out.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
