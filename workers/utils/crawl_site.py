#!/usr/bin/env python3
"""
Site crawler for technical SEO checks: every built page (dist/) parsed once, the link graph walked
from the home page, and the result checked against the sitemap. Writes a machine-readable report
(workers/logs/seo/crawl/<mode>-<date>.json) and prints a summary.

  python3 workers/utils/crawl_site.py                       # crawl dist/ (run after `bun run build`)
  python3 workers/utils/crawl_site.py --live --sample 300   # HTTP checks against https://madewithwhat.net
  python3 workers/utils/crawl_site.py --live --urls urls.txt --concurrency 4 --rate 8
  python3 workers/utils/crawl_site.py --check               # exit 1 when a sitemap/canonical/link rule fails

dist mode reads files, so it costs production nothing and covers every page. Live mode checks what
only HTTP shows (status codes, X-Robots-Tag, real redirects, response times) for a sample or a URL
list, with a concurrency cap, a request rate limit and retries. Both modes collect the same page
facts: status, redirect target, canonical, meta robots, title, meta description, H1s, heading
order, internal links, JSON-LD types (and parse errors), Open Graph/Twitter tags, a content hash
and the text length.
"""
from __future__ import annotations

import argparse
import hashlib
import html
import json
import os
import re
import sys
import time
import urllib.request
from collections import Counter, defaultdict, deque
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DIST = ROOT / "dist"
SITE = "https://madewithwhat.net"
OUT_DIR = ROOT / "workers" / "logs" / "seo" / "crawl"

RX = {
    "title": re.compile(r"<title[^>]*>(.*?)</title>", re.S | re.I),
    "canonical": re.compile(r'<link[^>]+rel="canonical"[^>]*href="([^"]*)"', re.I),
    "robots": re.compile(r'<meta[^>]+name="robots"[^>]*content="([^"]*)"', re.I),
    "desc": re.compile(r'<meta[^>]+name="description"[^>]*content="([^"]*)"', re.I),
    "refresh": re.compile(r'<meta[^>]+http-equiv="refresh"[^>]*content="\d+;\s*url=([^"]+)"', re.I),
    "heading": re.compile(r"<h([1-6])\b[^>]*>(.*?)</h\1>", re.S | re.I),
    "href": re.compile(r'<a\b([^>]*?)href="([^"#?][^"]*|/[^"]*)"([^>]*)>', re.I),
    "jsonld": re.compile(r'<script[^>]+type="application/ld\+json"[^>]*>(.*?)</script>', re.S | re.I),
    "og": re.compile(r'<meta[^>]+property="(og:[a-z:_]+)"[^>]*content="([^"]*)"', re.I),
    "tw": re.compile(r'<meta[^>]+name="(twitter:[a-z:_]+)"[^>]*content="([^"]*)"', re.I),
    "main": re.compile(r"<main\b[^>]*>(.*?)</main>", re.S | re.I),
    "tags": re.compile(r"<script\b.*?</script>|<style\b.*?</style>|<[^>]+>", re.S | re.I),
}


def text_of(fragment: str) -> str:
    return re.sub(r"\s+", " ", html.unescape(RX["tags"].sub(" ", fragment))).strip()


def jsonld_types(blocks: list[str]) -> tuple[list[str], int]:
    types, errors = [], 0
    def walk(o):
        if isinstance(o, dict):
            t = o.get("@type")
            if t:
                types.extend(t if isinstance(t, list) else [t])
            for v in o.values():
                walk(v)
        elif isinstance(o, list):
            for v in o:
                walk(v)
    for b in blocks:
        try:
            walk(json.loads(b))
        except json.JSONDecodeError:
            errors += 1
    return sorted(set(types)), errors


def parse_page(path: str, body: str) -> dict:
    """The SEO facts of one HTML page. `path` is the site path ("/react/")."""
    def first(name):
        m = RX[name].search(body)
        return html.unescape(m.group(1)).strip() if m else None
    refresh = first("refresh")
    heads = [(int(l), text_of(t)) for l, t in RX["heading"].findall(body)]
    skips = sum(1 for (a, _), (b, _) in zip(heads, heads[1:]) if b > a + 1)
    links, nofollow = set(), set()
    for before, href, after in RX["href"].findall(body):
        rest = before + after
        href = html.unescape(href)
        if href.startswith(SITE):
            href = href[len(SITE):] or "/"
        if not href.startswith("/") or href.startswith("//"):
            continue
        # Only the rel attribute: a card's data-desc can contain the word "nofollow".
        is_nofollow = re.search(r'\brel="[^"]*\bnofollow\b', rest)
        (nofollow if is_nofollow else links).add(href.split("#")[0])
    main = RX["main"].search(body)
    text = text_of(main.group(1) if main else body)
    types, ld_errors = jsonld_types(RX["jsonld"].findall(body))
    og = dict(RX["og"].findall(body))
    tw = dict(RX["tw"].findall(body))
    return {
        "path": path,
        "redirect": refresh,
        "title": first("title"),
        "canonical": first("canonical"),
        "robots": (first("robots") or "").lower() or None,
        "description": first("desc"),
        "h1": [t for l, t in heads if l == 1],
        "headingSkips": skips,
        "links": sorted(links),
        "nofollowLinks": len(nofollow),
        "jsonld": types,
        "jsonldErrors": ld_errors,
        "og": {k: og.get(k) for k in ("og:title", "og:description", "og:image", "og:url")},
        "twitterCard": tw.get("twitter:card"),
        "textLength": len(text),
        "contentHash": hashlib.sha1(text.encode()).hexdigest()[:16] if text else None,
    }


def site_path(file: Path) -> str:
    rel = file.relative_to(DIST).as_posix()
    if rel == "index.html":
        return "/"
    if rel.endswith("/index.html"):
        return "/" + rel[: -len("index.html")]
    return "/" + rel


def parse_file(file: str) -> dict:
    p = Path(file)
    return parse_page(site_path(p), p.read_text(encoding="utf-8", errors="ignore"))


def sitemap_urls(base: Path | None = None, fetch: bool = False) -> list[str]:
    """Every <loc> in the sitemap (following a sitemap index)."""
    def read(name):
        if fetch:
            return urllib.request.urlopen(f"{SITE}/{name}", timeout=60).read().decode()
        f = (base or DIST) / name
        return f.read_text() if f.exists() else ""
    root = read("sitemap.xml") or read("sitemap-index.xml")
    locs = re.findall(r"<loc>([^<]+)</loc>", root)
    if "<sitemapindex" in root:
        out = []
        for loc in locs:
            out += re.findall(r"<loc>([^<]+)</loc>", read(loc.rsplit("/", 1)[-1]))
        return out
    return locs


def norm(href: str) -> str:
    """A link target as a site path that dist/ can answer: "/react" → "/react/"."""
    href = href.split("?")[0]
    if not href.endswith("/") and "." not in href.rsplit("/", 1)[-1]:
        href += "/"
    return href


def analyse(pages: dict[str, dict], sitemap: list[str], files: set[str]) -> dict:
    """Checks over the whole crawl: sitemap eligibility, link health, duplicates, orphans, depth."""
    def exists(path):
        return path in pages or path.lstrip("/") in files
    findings = defaultdict(list)
    html_pages = {p: d for p, d in pages.items() if not d["redirect"]}
    redirects = {p: d["redirect"] for p, d in pages.items() if d["redirect"]}

    def indexable(d):
        return (not d["redirect"] and "noindex" not in (d["robots"] or "")
                and d["canonical"] in (SITE + d["path"], None))

    # Sitemap: every URL a 200, indexable, self-canonical page; no redirects or filter URLs.
    in_sitemap = set()
    for url in sitemap:
        path = url[len(SITE):] if url.startswith(SITE) else url
        in_sitemap.add(path)
        d = pages.get(path)
        if d is None:
            findings["sitemap_missing_page"].append(url)
        elif d["redirect"]:
            findings["sitemap_redirect"].append(url)
        elif "noindex" in (d["robots"] or ""):
            findings["sitemap_noindex"].append(url)
        elif d["canonical"] != url:
            findings["sitemap_non_canonical"].append(f"{url} -> {d['canonical']}")
        if "?" in url:
            findings["sitemap_query_url"].append(url)
    if len(sitemap) > 50000:
        findings["sitemap_over_50k_urls"].append(str(len(sitemap)))
    if len(set(sitemap)) != len(sitemap):
        findings["sitemap_duplicate_url"] += [u for u, n in Counter(sitemap).items() if n > 1]

    # Indexable pages missing from the sitemap (pagination excluded: discovered by links).
    for p, d in html_pages.items():
        if indexable(d) and p not in in_sitemap and not re.search(r"/page/\d+/$", p) and p != "/404.html":
            findings["indexable_not_in_sitemap"].append(p)

    # Canonicals: must point at an existing, non-redirecting page of this site.
    for p, d in html_pages.items():
        c = d["canonical"]
        if not c:
            if "noindex" not in (d["robots"] or ""):  # a noindex page needs no canonical
                findings["missing_canonical"].append(p)
            continue
        cp = c[len(SITE):] if c.startswith(SITE) else None
        if cp is None:
            findings["canonical_offsite"].append(f"{p} -> {c}")
        elif cp not in pages:
            findings["canonical_to_missing"].append(f"{p} -> {c}")
        elif pages[cp]["redirect"]:
            findings["canonical_to_redirect"].append(f"{p} -> {c}")

    # Redirect chains (a redirect page pointing at another redirect page).
    for p, to in redirects.items():
        to_path = norm(to[len(SITE):] if to.startswith(SITE) else to)
        if to_path in redirects:
            findings["redirect_chain"].append(f"{p} -> {to_path} -> {redirects[to_path]}")
        elif to_path.startswith("/") and not exists(to_path):
            findings["redirect_to_missing"].append(f"{p} -> {to_path}")

    # Links: broken targets and links that pass through a redirect.
    inbound = Counter()
    broken, via_redirect = Counter(), Counter()
    for p, d in html_pages.items():
        for href in d["links"]:
            t = norm(href)
            inbound[t] += 1
            if t in redirects:
                via_redirect[t] += 1
            elif not exists(t) and not exists(href.split("?")[0]):
                broken[t] += 1
    findings["broken_link_targets"] = [f"{t} ({n} links)" for t, n in broken.most_common()]
    findings["links_via_redirect"] = [f"{t} ({n} links)" for t, n in via_redirect.most_common()]

    # On-page basics.
    for p, d in html_pages.items():
        if not indexable(d):
            continue
        if len(d["h1"]) == 0:
            findings["missing_h1"].append(p)
        elif len(d["h1"]) > 1:
            findings["multiple_h1"].append(p)
        if not d["title"]:
            findings["missing_title"].append(p)
        elif len(d["title"]) > 70:
            findings["long_title"].append(f"{p} ({len(d['title'])})")
        if not d["description"]:
            findings["missing_description"].append(p)
        if d["jsonldErrors"]:
            findings["jsonld_parse_error"].append(p)
        if not d["og"].get("og:image"):
            findings["missing_og_image"].append(p)
        if d["textLength"] < 400:
            findings["thin_or_soft404_candidate"].append(f"{p} ({d['textLength']} chars)")

    # Duplicates among indexable pages.
    by = defaultdict(lambda: defaultdict(list))
    for p, d in html_pages.items():
        if indexable(d):
            for k in ("title", "description", "contentHash"):
                if d[k]:
                    by[k][d[k]].append(p)
    for k, name in (("title", "duplicate_title"), ("description", "duplicate_description"), ("contentHash", "duplicate_content")):
        findings[name] = [" | ".join(ps[:4]) + (f" (+{len(ps) - 4})" if len(ps) > 4 else "") for ps in by[k].values() if len(ps) > 1]

    # Orphans and click depth: breadth-first from the home page over crawlable links.
    depth = {"/": 0}
    q = deque(["/"])
    while q:
        cur = q.popleft()
        d = pages.get(cur)
        if not d or d["redirect"]:
            continue
        for href in d["links"]:
            t = norm(href)
            if t in pages and t not in depth:
                depth[t] = depth[cur] + 1
                q.append(t)
    for p, d in html_pages.items():
        if indexable(d) and p not in depth and p != "/404.html":
            findings["orphan_indexable"].append(p)
    depth_hist = Counter(min(v, 10) for p, v in depth.items() if p in html_pages)

    kinds = Counter(page_kind(p) for p in html_pages)
    return {
        "pages": len(pages), "htmlPages": len(html_pages), "redirectPages": len(redirects),
        "indexablePages": sum(1 for d in html_pages.values() if indexable(d)),
        "sitemapUrls": len(sitemap), "pageKinds": dict(kinds),
        "clickDepth": {str(k): v for k, v in sorted(depth_hist.items())},
        "counts": {k: len(v) for k, v in findings.items()},
        "findings": {k: v[:200] for k, v in findings.items() if v},
    }


def page_kind(p: str) -> str:
    if p == "/":
        return "home"
    if p.startswith("/blog/"):
        return "article"
    if p.startswith("/video/"):
        return "video"
    if "/project/" in p:
        return "project"
    if re.search(r"/page/\d+/$", p):
        return "pagination"
    if re.fullmatch(r"/[a-z0-9-]+/", p):
        return "gallery"
    return "other"


def crawl_dist(workers: int) -> tuple[dict, list[str], set[str]]:
    files = [str(f) for f in DIST.rglob("*.html")]
    with ProcessPoolExecutor(max_workers=workers) as pool:
        pages = {d["path"]: d for d in pool.map(parse_file, files, chunksize=200)}
    all_files = {f.relative_to(DIST).as_posix() for f in DIST.rglob("*") if f.is_file()}
    return pages, sitemap_urls(), all_files


def fetch(url: str, retries: int = 2) -> dict:
    """One live GET without following redirects: status, Location, X-Robots-Tag, timing, body."""
    class NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, *a, **k):
            return None
    opener = urllib.request.build_opener(NoRedirect)
    for attempt in range(retries + 1):
        t0 = time.monotonic()
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "MadeWithWhat-SEO-crawler/1.0"})
            with opener.open(req, timeout=30) as r:
                body = r.read().decode("utf-8", "ignore")
                return {"url": url, "status": r.status, "ms": round((time.monotonic() - t0) * 1000),
                        "xRobots": r.headers.get("X-Robots-Tag"), "location": None, "body": body,
                        "cache": r.headers.get("X-Cache"), "bytes": len(body)}
        except urllib.error.HTTPError as e:
            if e.code in (301, 302, 307, 308) or e.code < 500 or attempt == retries:
                return {"url": url, "status": e.code, "ms": round((time.monotonic() - t0) * 1000),
                        "xRobots": e.headers.get("X-Robots-Tag"), "location": e.headers.get("Location"), "body": ""}
        except Exception as e:  # noqa: BLE001
            if attempt == retries:
                return {"url": url, "status": None, "error": str(e)[:200], "body": ""}
        time.sleep(1.5 * (attempt + 1))


def crawl_live(urls: list[str], concurrency: int, rate: float) -> list[dict]:
    """GET each URL with at most `concurrency` in flight and `rate` requests a second overall."""
    gap = 1.0 / rate if rate > 0 else 0
    next_at = [time.monotonic()]
    import threading
    lock = threading.Lock()

    def one(url):
        with lock:
            wait = next_at[0] - time.monotonic()
            next_at[0] = max(next_at[0], time.monotonic()) + gap
        if wait > 0:
            time.sleep(wait)
        r = fetch(url)
        if r.get("body"):
            facts = parse_page(url[len(SITE):] or "/", r.pop("body"))
            facts.pop("links", None)
            r.update(facts)
        else:
            r.pop("body", None)
        return r
    with ThreadPoolExecutor(max_workers=concurrency) as pool:
        return list(pool.map(one, urls))


def live_summary(rows: list[dict]) -> dict:
    status = Counter(str(r.get("status")) for r in rows)
    ms = sorted(r["ms"] for r in rows if r.get("ms") is not None)
    pct = lambda q: ms[min(len(ms) - 1, int(len(ms) * q))] if ms else None
    issues = defaultdict(list)
    for r in rows:
        if r.get("status") != 200:
            issues["non_200"].append(f"{r['url']} {r.get('status')} {r.get('location') or r.get('error') or ''}".strip())
        if r.get("xRobots") and "noindex" in r["xRobots"].lower():
            issues["x_robots_noindex"].append(r["url"])
        if r.get("status") == 200 and r.get("redirect"):
            issues["meta_refresh_redirect"].append(f"{r['url']} -> {r['redirect']}")
        if r.get("status") == 200 and r.get("canonical") and r["canonical"] != r["url"] and not r.get("redirect"):
            issues["non_self_canonical"].append(f"{r['url']} -> {r['canonical']}")
    return {"checked": len(rows), "status": dict(status), "msP50": pct(0.5), "msP95": pct(0.95),
            "counts": {k: len(v) for k, v in issues.items()}, "findings": {k: v[:200] for k, v in issues.items()}}


CHECKS = ["sitemap_missing_page", "sitemap_redirect", "sitemap_noindex", "sitemap_non_canonical", "sitemap_query_url",
          "sitemap_duplicate_url", "sitemap_over_50k_urls", "canonical_to_missing", "canonical_to_redirect", "redirect_chain",
          "broken_link_targets", "jsonld_parse_error"]


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--live", action="store_true", help="check over HTTP instead of reading dist/")
    ap.add_argument("--urls", help="with --live: file of URLs (one per line); default: a sample of the sitemap")
    ap.add_argument("--sample", type=int, default=200, help="with --live and no --urls: how many sitemap URLs")
    ap.add_argument("--concurrency", type=int, default=4)
    ap.add_argument("--rate", type=float, default=8, help="with --live: requests per second, overall")
    ap.add_argument("--workers", type=int, default=os.cpu_count() or 4)
    ap.add_argument("--check", action="store_true", help="exit 1 if a blocking check fails")
    args = ap.parse_args()
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H%M")

    if args.live:
        if args.urls:
            urls = [l.strip() for l in Path(args.urls).read_text().splitlines() if l.strip()]
        else:
            import random
            sm = sitemap_urls(fetch=True)
            random.seed(7)
            urls = [SITE + "/", SITE + "/robots.txt"] + random.sample(sm, min(args.sample, len(sm)))
        rows = crawl_live(urls, args.concurrency, args.rate)
        report = {"mode": "live", "at": stamp, "summary": live_summary(rows), "rows": rows}
        out = OUT_DIR / f"live-{stamp}.json"
        out.write_text(json.dumps(report, indent=1))
        s = report["summary"]
        print(f"live: {s['checked']} URLs, status {s['status']}, p50 {s['msP50']} ms, p95 {s['msP95']} ms")
        for k, n in s["counts"].items():
            print(f"  {k}: {n}")
        print(f"report: {out}")
        return 0

    if not (DIST / "index.html").exists():
        print("No build in dist/: run `bun run build` first.", file=sys.stderr)
        return 2
    t0 = time.monotonic()
    pages, sitemap, files = crawl_dist(args.workers)
    summary = analyse(pages, sitemap, files)
    summary["seconds"] = round(time.monotonic() - t0)
    out = OUT_DIR / f"dist-{stamp}.json"
    out.write_text(json.dumps(summary, indent=1))
    print(f"dist: {summary['pages']} pages ({summary['redirectPages']} redirect pages), {summary['indexablePages']} indexable, "
          f"{summary['sitemapUrls']} sitemap URLs, {summary['seconds']}s")
    print(f"  kinds: {summary['pageKinds']}")
    print(f"  click depth: {summary['clickDepth']}")
    for k, n in sorted(summary["counts"].items()):
        if n:
            print(f"  {k}: {n}")
    print(f"report: {out}")
    failed = [k for k in CHECKS if summary["counts"].get(k)]
    if args.check and failed:
        print(f"FAILED: {', '.join(failed)}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
