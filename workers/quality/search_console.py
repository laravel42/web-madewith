"""Search Console reads for the quality pipeline: Search Analytics rows (paged past the 25,000-row
limit) and the sitemaps the property knows. Signs in the way workers/utils/gsc_report.py does
("Connect with Google" in the admin, else the service account in .env).

    sc = SearchConsole.connect()           # None when Search Console is not set up
    sc.rows(start, end, ["page"])          # [{"page": …, "clicks", "impressions", "ctr", "position"}]
    sc.sitemaps()

Also the URL grouping every analysis uses: page_type("/react/project/next-js/") → "project".
"""
from __future__ import annotations

import json
import re
import sys
import urllib.parse
from datetime import date
from urllib.parse import urlsplit

from . import paths

PAGE_ROWS = 25000

# Queries that name the site. GSC hides rare queries, so query totals are lower than page totals.
BRAND = re.compile(r"made\s*with\s*what|madewithwhat|madewith\.?what|madewith\s*what", re.I)


class SearchConsole:
    def __init__(self, token: str, site: str):
        self.token, self.site = token, site
        self.base = f"https://www.googleapis.com/webmasters/v3/sites/{urllib.parse.quote(site, safe='')}"

    @classmethod
    def connect(cls) -> "SearchConsole | None":
        sys.path.insert(0, str(paths.WORKERS / "utils"))
        import gsc_report  # noqa: PLC0415
        gsc_report.load_env()
        cred = gsc_report.credentials()
        return cls(*cred) if cred else None

    def _call(self, url: str, body: dict | None = None) -> dict:
        from notify_search import _post_json  # noqa: PLC0415  (workers/utils, on sys.path after connect)
        status, text = _post_json(url, body, {"Authorization": f"Bearer {self.token}"}, method="POST" if body is not None else "GET")
        if status != 200:
            raise RuntimeError(f"Search Console HTTP {status}: {text[:300]}")
        return json.loads(text or "{}")

    def rows(self, start: date, end: date, dimensions: list[str], filters: list[dict] | None = None,
             max_rows: int = 200_000, search_type: str = "web") -> list[dict]:
        out: list[dict] = []
        while True:
            body: dict = {"startDate": start.isoformat(), "endDate": end.isoformat(), "dimensions": dimensions,
                          "rowLimit": PAGE_ROWS, "startRow": len(out), "type": search_type, "dataState": "final"}
            if filters:
                body["dimensionFilterGroups"] = [{"filters": filters}]
            got = self._call(f"{self.base}/searchAnalytics/query", body).get("rows", [])
            out += [{**dict(zip(dimensions, r.get("keys", []))), "clicks": int(r["clicks"]),
                     "impressions": int(r["impressions"]), "position": r["position"]} for r in got]
            if len(got) < PAGE_ROWS or len(out) >= max_rows:
                return out

    def sitemaps(self) -> list[dict]:
        return self._call(f"{self.base}/sitemaps").get("sitemap", [])

    def inspect(self, url: str) -> dict:
        """URL Inspection API (2,000 a day per property): Google's index status for one URL."""
        res = self._call("https://searchconsole.googleapis.com/v1/urlInspection/index:inspect",
                         {"inspectionUrl": url, "siteUrl": self.site})
        return res.get("inspectionResult", {}).get("indexStatusResult", {})


def totals(rows: list[dict]) -> dict:
    clicks = sum(r["clicks"] for r in rows)
    imps = sum(r["impressions"] for r in rows)
    pos = sum(r["position"] * r["impressions"] for r in rows) / imps if imps else None
    return {"clicks": clicks, "impressions": imps, "ctr": round(clicks / imps * 100, 2) if imps else 0.0,
            "position": round(pos, 1) if pos else None}


RESERVED = {"blog", "video", "llm", "newsletter", "submit", "author", "about", "search", "admin", "api", "insights"}


def page_type(url: str, galleries: set[str] | None = None) -> str:
    """The route group a URL belongs to (see docs/seo/SEO-INDEXATION-POLICY.md)."""
    u = urlsplit(url)
    if u.query:
        return "query-url"
    parts = [p for p in u.path.split("/") if p]
    if not parts:
        return "home"
    first = parts[0]
    if first == "blog":
        return "blog-index" if len(parts) == 1 else ("blog-rss" if parts[1] == "rss" else "article")
    if first == "video":
        return "video-index" if len(parts) == 1 else "video"
    if first == "author":
        return "old-author"
    if first in RESERVED or "." in first:
        return "utility"
    if galleries is not None and first not in galleries:
        return "unknown-gallery"
    if len(parts) == 1:
        return "gallery"
    if parts[1] == "project":
        return "project"
    if parts[1] == "page":
        return "gallery-page"
    if parts[1] in ("categories", "cards", "llm"):
        return "gallery-" + parts[1]
    return "category" if len(parts) == 2 else "other"


def gallery_of(url: str) -> str | None:
    parts = [p for p in urlsplit(url).path.split("/") if p]
    return parts[0] if parts and parts[0] not in RESERVED else None
