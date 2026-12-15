#!/usr/bin/env python3
"""Search Console report for the admin's Search Console page.

Reads Google Search Console (Search Analytics API) and saves workers/logs/seo/gsc/report-<days>.json.
It signs in with "Connect with Google" from the admin's Search Console page when that is set up
(~/.config/madewith/gsc-oauth.json: OAuth client, refresh token and property), otherwise with the
service account in GSC_SERVICE_ACCOUNT_FILE for GSC_SITE (both in .env). The report holds:

- totals for the period and the one before it (clicks, impressions, CTR, average position)
- clicks and impressions by day
- queries, pages, countries and devices (with the previous period's numbers for changes)
- opportunities: queries on page 1 bottom / page 2 (position 8-20) with real impressions
- edits: pages changed in the admin (project overrides, articles, gallery settings) in the
  last 60 days, with their clicks and position over the 14 days before and after the change

    workers/.venv/bin/python workers/utils/gsc_report.py --days 28
    ... --check                     # only say whether Search Console is reachable

Google's data lags two to three days, so periods end three days ago.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(Path(__file__).resolve().parent))
OUT = ROOT / "workers" / "logs" / "seo" / "gsc"
LAG_DAYS = 3


def load_env() -> None:
    env = ROOT / ".env"
    if env.exists():
        for line in env.read_text().splitlines():
            if "=" in line and not line.lstrip().startswith("#"):
                k, v = line.split("=", 1)
                os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


OAUTH_FILE = Path.home() / ".config" / "madewith" / "gsc-oauth.json"


def oauth_token(o: dict) -> str:
    """Access token from the "Connect with Google" refresh token (src/admin/api/gsc-oauth.mjs)."""
    body = urllib.parse.urlencode({"client_id": o["clientId"], "client_secret": o["clientSecret"],
                                   "refresh_token": o["refreshToken"], "grant_type": "refresh_token"}).encode()
    req = urllib.request.Request("https://oauth2.googleapis.com/token", data=body, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            return json.loads(resp.read())["access_token"]
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode(errors="replace")
        if "invalid_grant" in detail:
            raise RuntimeError("Google ended the sign-in (expired or revoked): press Connect with Google on the Search Console page again") from exc
        raise RuntimeError(f"Google sign-in HTTP {exc.code}: {detail[:200]}") from exc


def credentials() -> tuple[str, str] | None:
    """(access token, property): the Google sign-in first, else the service account."""
    try:
        o = json.loads(OAUTH_FILE.read_text())
    except (OSError, ValueError):
        o = {}
    if o.get("refreshToken") and o.get("site"):
        return oauth_token(o), o["site"]
    key = os.getenv("GSC_SERVICE_ACCOUNT_FILE", "").strip()
    site = os.getenv("GSC_SITE", "").strip()
    if not key or not site or not Path(key).expanduser().is_file():
        return None
    from notify_search import _google_token  # noqa: PLC0415
    return _google_token(Path(key).expanduser()), site


class Gsc:
    def __init__(self, token: str, site: str):
        self.token = token
        self.site = site
        self.url = f"https://www.googleapis.com/webmasters/v3/sites/{urllib.parse.quote(site, safe='')}/searchAnalytics/query"

    def query(self, start: date, end: date, dimensions: list[str], limit: int = 1000, filters: list[dict] | None = None) -> list[dict]:
        from notify_search import _post_json  # noqa: PLC0415
        body: dict = {"startDate": start.isoformat(), "endDate": end.isoformat(), "dimensions": dimensions, "rowLimit": limit}
        if filters:
            body["dimensionFilterGroups"] = [{"filters": filters}]
        status, text = _post_json(self.url, body, {"Authorization": f"Bearer {self.token}"})
        if status != 200:
            raise RuntimeError(f"Search Console HTTP {status}: {text[:300]}")
        return [{**{d: k for d, k in zip(dimensions, r.get("keys", []))}, "clicks": int(r["clicks"]), "impressions": int(r["impressions"]),
                 "ctr": round(r["ctr"] * 100, 2), "position": round(r["position"], 1)} for r in json.loads(text).get("rows", [])]


def totals(rows: list[dict]) -> dict:
    clicks = sum(r["clicks"] for r in rows)
    imps = sum(r["impressions"] for r in rows)
    pos = sum(r["position"] * r["impressions"] for r in rows) / imps if imps else None
    return {"clicks": clicks, "impressions": imps, "ctr": round(clicks / imps * 100, 2) if imps else 0, "position": round(pos, 1) if pos else None}


def with_previous(cur: list[dict], prev: list[dict], key: str) -> list[dict]:
    before = {r[key]: r for r in prev}
    return [{**r, "prevClicks": before.get(r[key], {}).get("clicks"), "prevPosition": before.get(r[key], {}).get("position")} for r in cur]


def edits(since: date) -> list[dict]:
    """Pages changed in the admin since `since`: (path, label, day)."""
    out: list[dict] = []
    overrides = json.loads((ROOT / "src" / "config" / "project-overrides.json").read_text())
    paths: dict[str, str] = {}
    for f in (ROOT / "src" / "data").glob("*.json"):
        try:
            d = json.loads(f.read_text())
        except (OSError, json.JSONDecodeError):
            continue
        if isinstance(d, dict) and isinstance(d.get("projects"), list):
            for p in d["projects"]:
                paths.setdefault((p.get("fullName") or "").lower(), f"/{f.stem}/project/{p.get('slug')}/")
    for repo, o in overrides.items():
        at = str(o.get("editedAt") or "")[:10]
        if at and date.fromisoformat(at) >= since and repo.lower() in paths:
            what = "AI rewrite" if o.get("seoTitle") and o.get("descriptionMd") else "Edited in the admin"
            out.append({"path": paths[repo.lower()], "label": f"{repo} · {what}", "day": at})
    for f in (ROOT / "src" / "data" / "config").glob("*.json"):
        day = datetime.fromtimestamp(f.stat().st_mtime, timezone.utc).date()
        if day >= since:
            out.append({"path": f"/{f.stem}/", "label": f"/{f.stem}/ gallery · title, hero and footer", "day": day.isoformat()})
    return sorted(out, key=lambda e: e["day"], reverse=True)


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--days", type=int, default=28, choices=[7, 28, 90, 365])
    ap.add_argument("--check", action="store_true")
    args = ap.parse_args()
    load_env()
    try:
        creds = credentials()
    except RuntimeError as exc:
        print(str(exc), file=sys.stderr)
        return 2
    if not creds:
        print("Search Console is not connected: press Connect with Google on the admin's Search Console page "
              "(or set GSC_SERVICE_ACCOUNT_FILE and GSC_SITE in .env for a service account).", file=sys.stderr)
        return 2
    gsc = Gsc(*creds)
    end = date.today() - timedelta(days=LAG_DAYS)
    start = end - timedelta(days=args.days - 1)
    prev_end = start - timedelta(days=1)
    prev_start = prev_end - timedelta(days=args.days - 1)
    if args.check:
        gsc.query(end, end, ["date"], 1)
        print(f"Search Console reachable for {gsc.site}")
        return 0

    by_day = gsc.query(start, end, ["date"], 500)
    prev_day = gsc.query(prev_start, prev_end, ["date"], 500)
    queries = with_previous(gsc.query(start, end, ["query"], 5000), gsc.query(prev_start, prev_end, ["query"], 5000), "query")
    pages = with_previous(gsc.query(start, end, ["page"], 5000), gsc.query(prev_start, prev_end, ["page"], 5000), "page")
    top_page: dict[str, str] = {}
    for r in sorted(gsc.query(start, end, ["query", "page"], 5000), key=lambda r: -r["clicks"]):
        top_page.setdefault(r["query"], r["page"])
    for q in queries:
        q["page"] = top_page.get(q["query"])
    opportunities = sorted((q for q in queries if 8 <= q["position"] <= 20 and q["impressions"] >= 50),
                           key=lambda q: -q["impressions"])[:500]

    edit_rows = []
    site_root = "https://madewithwhat.net" if gsc.site.startswith("sc-domain:") else gsc.site.rstrip("/")
    for e in edits(date.today() - timedelta(days=60))[:60]:
        day = date.fromisoformat(e["day"])
        url = site_root + e["path"]
        flt = [{"dimension": "page", "operator": "equals", "expression": url}]
        before = totals(gsc.query(day - timedelta(days=14), day - timedelta(days=1), ["date"], 100, flt))
        after_end = min(day + timedelta(days=14), end)
        after = totals(gsc.query(day, after_end, ["date"], 100, flt)) if after_end >= day else None
        edit_rows.append({**e, "url": url, "before": before, "after": after, "daysAfter": max(0, (after_end - day).days + 1)})

    report = {
        "site": gsc.site, "fetchedAt": datetime.now(timezone.utc).isoformat(), "days": args.days,
        "period": {"start": start.isoformat(), "end": end.isoformat()}, "previous": {"start": prev_start.isoformat(), "end": prev_end.isoformat()},
        "totals": totals(by_day), "previousTotals": totals(prev_day),
        "byDay": sorted(by_day, key=lambda r: r["date"]),
        "queries": sorted(queries, key=lambda r: -r["clicks"]), "pages": sorted(pages, key=lambda r: -r["clicks"]),
        "countries": gsc.query(start, end, ["country"], 250), "devices": gsc.query(start, end, ["device"], 10),
        "opportunities": opportunities, "edits": edit_rows,
    }
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / f"report-{args.days}.json").write_text(json.dumps(report))
    t = report["totals"]
    print(f"{gsc.site}, {start} to {end}: {t['clicks']} clicks, {t['impressions']} impressions, "
          f"{len(queries)} queries, {len(pages)} pages, {len(edit_rows)} edits compared")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
