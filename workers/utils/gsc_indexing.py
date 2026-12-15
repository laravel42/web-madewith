#!/usr/bin/env python3
"""Search Console indexing check: sitemaps and the URL Inspection API.

Google's "Page indexing" report has no API, so this reads what the API does give:

- every submitted sitemap with its errors, warnings and submitted URL counts
- the index status of a sample of URLs (home, every gallery, every article, the most-starred
  projects): verdict, coverage state ("Crawled - currently not indexed", ...), robots and fetch
  state, last crawl, and Google's canonical when it differs from ours

    workers/.venv/bin/python workers/utils/gsc_indexing.py                 # 300 URLs
    workers/.venv/bin/python workers/utils/gsc_indexing.py --projects 50   # fewer projects

Saves workers/logs/seo/gsc/indexing.json. Uses the same sign-in as gsc_report.py ("Connect with
Google" on the admin's Search Console page, else the service account). The URL Inspection API
allows 2,000 inspections a day per property.
"""
from __future__ import annotations

import argparse
import json
import sys
import urllib.parse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from gsc_report import OUT, ROOT, credentials, load_env  # noqa: E402
from notify_search import _post_json  # noqa: E402

SITE_URL = "https://madewithwhat.net"


def get_json(url: str, token: str) -> dict:
    import urllib.request
    req = urllib.request.Request(url, headers={"Authorization": f"Bearer {token}"})
    with urllib.request.urlopen(req, timeout=60) as resp:
        return json.loads(resp.read())


def sample_urls(projects: int) -> list[str]:
    """Home, every gallery, every article, and the most-starred project pages."""
    urls = [f"{SITE_URL}/"]
    catalog = json.loads((ROOT / "src" / "config" / "domain-catalog.json").read_text())
    urls += [f"{SITE_URL}/{d['slug']}/" for d in catalog]
    for f in sorted((ROOT / "src" / "content" / "blog").rglob("*.md")):
        text = f.read_text(encoding="utf-8")
        if "\ndraft: true" in text.split("\n---", 2)[1] if text.startswith("---") else False:
            continue
        for line in text.splitlines()[1:40]:
            if line.startswith("slug:"):
                urls.append(f"{SITE_URL}/blog/{line.split(':', 1)[1].strip().strip(chr(34))}/")
                break
    best: dict[str, tuple[int, str]] = {}
    for d in catalog:
        p = ROOT / "src" / "data" / f"{d['slug']}.json"
        if not p.exists():
            continue
        for proj in json.loads(p.read_text()).get("projects", []):
            key = (proj.get("fullName") or "").lower()
            stars = int(proj.get("stars") or 0)
            if key and (key not in best or stars > best[key][0]):
                best[key] = (stars, f"{SITE_URL}/{d['slug']}/project/{proj['slug']}/")
    urls += [u for _, u in sorted(best.values(), reverse=True)[:projects]]
    return list(dict.fromkeys(urls))


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--projects", type=int, default=150)
    args = ap.parse_args()
    load_env()
    creds = credentials()
    if not creds:
        print("Search Console is not connected.", file=sys.stderr)
        return 2
    token, site = creds
    enc = urllib.parse.quote(site, safe="")

    sitemaps = get_json(f"https://www.googleapis.com/webmasters/v3/sites/{enc}/sitemaps", token).get("sitemap", [])
    print(f"{len(sitemaps)} sitemaps for {site}:")
    for s in sitemaps:
        subs = ", ".join(f"{c.get('type')} {c.get('submitted')}" for c in s.get("contents", []))
        print(f"  {s.get('path')}: last read {str(s.get('lastDownloaded', '—'))[:10]}, "
              f"{s.get('errors', 0)} errors, {s.get('warnings', 0)} warnings, pending {s.get('isPending')}; {subs}")

    urls = sample_urls(args.projects)
    print(f"\nInspecting {len(urls)} URLs…")

    def inspect(url: str) -> dict:
        status, body = _post_json("https://searchconsole.googleapis.com/v1/urlInspection/index:inspect",
                                  {"inspectionUrl": url, "siteUrl": site}, {"Authorization": f"Bearer {token}"})
        if status != 200:
            return {"url": url, "error": f"HTTP {status}: {body[:160]}"}
        r = json.loads(body).get("inspectionResult", {}).get("indexStatusResult", {})
        return {"url": url, "verdict": r.get("verdict"), "coverage": r.get("coverageState"), "robots": r.get("robotsTxtState"),
                "indexing": r.get("indexingState"), "fetch": r.get("pageFetchState"), "lastCrawl": r.get("lastCrawlTime"),
                "googleCanonical": r.get("googleCanonical"), "userCanonical": r.get("userCanonical"),
                "sitemaps": r.get("sitemap"), "referrers": (r.get("referringUrls") or [])[:3]}

    with ThreadPoolExecutor(max_workers=6) as pool:
        results = list(pool.map(inspect, urls))

    kind = lambda u: "home" if u.rstrip("/") == SITE_URL else "article" if "/blog/" in u else "project" if "/project/" in u else "gallery"
    print("\nCoverage by page type:")
    for k in ["home", "gallery", "article", "project"]:
        c = Counter(r.get("coverage") or r.get("error", "?")[:40] for r in results if kind(r["url"]) == k)
        print(f"  {k}: " + "; ".join(f"{n} {state}" for state, n in c.most_common()))
    other = [r for r in results if r.get("googleCanonical") and r.get("userCanonical") and r["googleCanonical"] != r["userCanonical"]]
    print(f"\nGoogle chose a different canonical for {len(other)} URLs" + (":" if other else "."))
    for r in other[:15]:
        print(f"  {r['url'].replace(SITE_URL, '')} → Google: {r['googleCanonical'].replace(SITE_URL, '')}")
    problems = [r for r in results if r.get("fetch") not in (None, "SUCCESSFUL") or r.get("robots") not in (None, "ALLOWED") or r.get("indexing") not in (None, "INDEXING_ALLOWED")]
    print(f"\nFetch, robots or noindex problems: {len(problems)}")
    for r in problems[:15]:
        print(f"  {r['url'].replace(SITE_URL, '')}: fetch {r.get('fetch')}, robots {r.get('robots')}, indexing {r.get('indexing')}")

    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "indexing.json").write_text(json.dumps({"site": site, "checkedAt": datetime.now(timezone.utc).isoformat(),
                                                    "sitemaps": sitemaps, "urls": results}, indent=1))
    print(f"\nSaved {OUT / 'indexing.json'}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
