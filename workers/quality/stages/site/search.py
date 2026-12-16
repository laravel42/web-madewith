"""search: Search Console performance, read-only. Daily totals for the whole history the property
has (Google keeps 16 months), equivalent 7/28/90-day comparisons, the split by page type and by
gallery, branded vs non-branded queries, the pages and queries that lost the most between two
periods, the sitemaps Google knows and (with --inspect N) the index status of the N pages that lost
the most clicks. Writes nothing; the result log holds every table.

  quality run site.search                       # last 28 days against the 28 before
  quality run site.search --baseline 2026-09-26:2026-10-15 --inspect 20
"""
from __future__ import annotations

import json
from collections import defaultdict
from datetime import date, timedelta

from ... import search_console as gsc
from ..base import Context, Result

DESCRIPTION = "Search Console performance by period, page type, gallery and brand"
WRITES = False
LAG = 3  # Google's data is final after about three days


def group(rows: list[dict], key) -> dict[str, dict]:
    out: dict[str, list] = defaultdict(list)
    for r in rows:
        out[key(r)].append(r)
    return {k: {**gsc.totals(v), "urls": len(v)} for k, v in sorted(out.items(), key=lambda kv: -sum(r["impressions"] for r in kv[1]))}


def compare(cur: dict[str, dict], prev: dict[str, dict]) -> list[dict]:
    keys = set(cur) | set(prev)
    rows = [{"key": k, "clicks": cur.get(k, {}).get("clicks", 0), "prevClicks": prev.get(k, {}).get("clicks", 0),
             "impressions": cur.get(k, {}).get("impressions", 0), "prevImpressions": prev.get(k, {}).get("impressions", 0),
             "position": cur.get(k, {}).get("position"), "prevPosition": prev.get(k, {}).get("position")} for k in keys]
    return sorted(rows, key=lambda r: -(r["prevImpressions"] + r["impressions"]))


def period(spec: str | None, end: date, days: int) -> tuple[date, date]:
    if spec:
        a, b = spec.split(":")
        return date.fromisoformat(a), date.fromisoformat(b)
    return end - timedelta(days=days - 1), end


def run(ctx: Context) -> Result:
    sc = gsc.SearchConsole.connect()
    if sc is None:
        return Result("site.search", summary="Search Console is not connected (admin → Search Console → Connect with Google)", ok=False)
    o = ctx.options
    end = date.today() - timedelta(days=LAG)
    r = Result("site.search")
    galleries = set(ctx.catalog.galleries)

    daily = sc.rows(end - timedelta(days=486), end, ["date"])
    r.items.append({"kind": "daily", "rows": daily})
    first = daily[0]["date"] if daily else None

    # Equivalent periods: each window against the one just before it.
    periods = {}
    for days in (7, 28, 90):
        cur = [d for d in daily if d["date"] > (end - timedelta(days=days)).isoformat()]
        prev = [d for d in daily if (end - timedelta(days=2 * days)).isoformat() < d["date"] <= (end - timedelta(days=days)).isoformat()]
        periods[f"{days}d"] = {"current": gsc.totals(cur), "previous": gsc.totals(prev), "previousComplete": bool(first and first <= (end - timedelta(days=2 * days - 1)).isoformat())}
    r.items.append({"kind": "periods", **periods})

    # Page types, galleries, pages and queries: the chosen period against a baseline period.
    cur_a, cur_b = period(o.get("current"), end, 28)
    base_a, base_b = period(o.get("baseline"), cur_a - timedelta(days=1), (cur_b - cur_a).days + 1)
    pages_now, pages_then = sc.rows(cur_a, cur_b, ["page"]), sc.rows(base_a, base_b, ["page"])
    q_now, q_then = sc.rows(cur_a, cur_b, ["query"]), sc.rows(base_a, base_b, ["query"])
    def pt(x): return gsc.page_type(x["page"], galleries)
    def gal(x): return gsc.gallery_of(x["page"]) or "(none)"
    def brand(x): return "branded" if gsc.BRAND.search(x["query"]) else "non-branded"
    r.items.append({"kind": "windows", "current": [cur_a.isoformat(), cur_b.isoformat()], "baseline": [base_a.isoformat(), base_b.isoformat()],
                    "currentTotals": gsc.totals(pages_now), "baselineTotals": gsc.totals(pages_then)})
    r.items.append({"kind": "page_types", "rows": compare(group(pages_now, pt), group(pages_then, pt))})
    r.items.append({"kind": "galleries", "rows": compare(group(pages_now, gal), group(pages_then, gal))[:100]})
    r.items.append({"kind": "brand", "rows": compare(group(q_now, brand), group(q_then, brand))})
    now = {x["page"]: x for x in pages_now}
    lost = sorted(({"page": p["page"], "type": pt(p), "prevClicks": p["clicks"], "clicks": now.get(p["page"], {}).get("clicks", 0),
                    "prevPosition": round(p["position"], 1), "position": round(now[p["page"]]["position"], 1) if p["page"] in now else None}
                   for p in pages_then), key=lambda x: x["clicks"] - x["prevClicks"])[:200]
    r.items.append({"kind": "lost_pages", "rows": lost})
    qnow = {x["query"]: x for x in q_now}
    r.items.append({"kind": "lost_queries", "rows": sorted(({"query": q["query"], "prevClicks": q["clicks"], "clicks": qnow.get(q["query"], {}).get("clicks", 0),
                                                            "prevPosition": round(q["position"], 1), "position": round(qnow[q["query"]]["position"], 1) if q["query"] in qnow else None}
                                                           for q in q_then), key=lambda x: x["clicks"] - x["prevClicks"])[:200]})
    try:
        r.items.append({"kind": "sitemaps", "rows": [{k: s.get(k) for k in ("path", "lastSubmitted", "lastDownloaded", "isPending", "errors", "warnings", "contents")} for s in sc.sitemaps()]})
    except RuntimeError as exc:
        r.items.append({"kind": "sitemaps", "error": str(exc)})

    n = int(o.get("inspect") or 0)
    if n:
        inspected = []
        for p in lost[:n]:
            try:
                ir = sc.inspect(p["page"])
            except RuntimeError as exc:
                inspected.append({"page": p["page"], "error": str(exc)[:200]})
                break
            inspected.append({"page": p["page"], **{k: ir.get(k) for k in ("verdict", "coverageState", "indexingState", "pageFetchState",
                                                                          "lastCrawlTime", "googleCanonical", "userCanonical")}})
        r.items.append({"kind": "inspected", "rows": inspected})
        for i in inspected:
            r.add("inspected_" + (i.get("coverageState") or "error").lower().replace(" ", "_").replace("-", ""))

    c, b = gsc.totals(pages_now), gsc.totals(pages_then)
    r.counts.update({"history_days": len(daily), "clicks": c["clicks"], "baseline_clicks": b["clicks"]})
    r.summary = (f"history from {first}; {cur_a}..{cur_b}: {c['clicks']} clicks, {c['impressions']} impressions, position {c['position']} "
                 f"(baseline {base_a}..{base_b}: {b['clicks']} clicks, {b['impressions']} impressions, position {b['position']})")
    if ctx.verbose:
        print(json.dumps(periods, indent=1))
    return r
