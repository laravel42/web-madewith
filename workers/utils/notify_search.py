#!/usr/bin/env python3
"""Tell search engines what a deploy changed. Called by deploy_s3.py.

- IndexNow (Bing, plus Yandex, Seznam, Naver): the exact page URLs that were
  uploaded or deleted. Needs INDEXNOW_KEY in .env and public/<key>.txt holding
  the key (the engines fetch it to verify the site is ours).
- Google: re-submits the sitemap through the Search Console API (Google retired
  its sitemap "ping" URL in 2023). Needs GSC_SERVICE_ACCOUNT_FILE pointing at a
  service-account JSON key whose e-mail is an Owner of the Search Console
  property, and GSC_SITE (e.g. "sc-domain:madewithwhat.net" or
  "https://madewithwhat.net/"). Skipped, with a note, until both are set.

Run alone to re-notify by hand:
    workers/.venv/bin/python workers/utils/notify_search.py [url ...]
With no URLs it only re-submits the sitemap to Google and pings IndexNow with
the home page.
"""
from __future__ import annotations

import base64
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]

INDEXNOW_ENDPOINT = "https://api.indexnow.org/indexnow"
INDEXNOW_BATCH = 10_000  # protocol maximum per request
# Per deploy. Bing's daily URL quota is about 10k, and flooding it gets a site
# throttled; a full-site deploy sends the shallowest pages (galleries,
# categories) first and the rest is found through the sitemap.
INDEXNOW_MAX = int(os.getenv("INDEXNOW_MAX", "10000"))
GSC_SCOPE = "https://www.googleapis.com/auth/webmasters"


def _load_env() -> None:
    try:
        from dotenv import load_dotenv
        load_dotenv(ROOT / ".env")
    except ImportError:
        pass


def _post_json(url: str, payload: dict, headers: dict | None = None, method: str = "POST") -> tuple[int, str]:
    data = json.dumps(payload).encode() if payload is not None else None
    req = urllib.request.Request(url, data=data, method=method, headers={
        "Content-Type": "application/json; charset=utf-8", "User-Agent": "madewith-deploy", **(headers or {})})
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            return resp.status, resp.read().decode(errors="replace")
    except urllib.error.HTTPError as exc:
        return exc.code, exc.read().decode(errors="replace")


def page_urls(urls: list[str]) -> list[str]:
    """Pages only: directory URLs and .html. Assets, feeds and JSON don't need
    re-crawling and would eat the engines' per-site quota."""
    out = []
    for url in urls:
        path = urllib.parse.urlparse(url).path
        if path.endswith("/") or path.endswith(".html"):
            out.append(url)
    return sorted(set(out))


def indexnow(site_url: str, urls: list[str]) -> str:
    key = os.getenv("INDEXNOW_KEY", "").strip()
    if not key:
        return "IndexNow: skipped (INDEXNOW_KEY unset)"
    if not urls:
        return "IndexNow: nothing changed"
    skipped = 0
    if len(urls) > INDEXNOW_MAX:
        depth = lambda u: (urllib.parse.urlparse(u).path.rstrip("/").count("/"), u)
        skipped = len(urls) - INDEXNOW_MAX
        urls = sorted(urls, key=depth)[:INDEXNOW_MAX]
    host = urllib.parse.urlparse(site_url).netloc
    sent = 0
    for i in range(0, len(urls), INDEXNOW_BATCH):
        batch = urls[i:i + INDEXNOW_BATCH]
        status, body = _post_json(INDEXNOW_ENDPOINT, {
            "host": host, "key": key, "keyLocation": f"{site_url.rstrip('/')}/{key}.txt", "urlList": batch})
        # 200 = accepted, 202 = accepted, key check pending (first submissions).
        if status not in (200, 202):
            return f"IndexNow: HTTP {status} after {sent} URL(s): {body[:200]}"
        sent += len(batch)
    extra = f"; {skipped} deeper page(s) left to the sitemap (INDEXNOW_MAX={INDEXNOW_MAX})" if skipped else ""
    return f"IndexNow: submitted {sent} URL(s) (Bing, Yandex, Seznam, Naver){extra}"


def _google_token(key_file: Path) -> str:
    """OAuth token for a service account, signed locally (no google SDK)."""
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import padding

    info = json.loads(key_file.read_text())
    now = int(time.time())
    b64 = lambda b: base64.urlsafe_b64encode(b).rstrip(b"=")
    header = b64(json.dumps({"alg": "RS256", "typ": "JWT"}).encode())
    claims = b64(json.dumps({"iss": info["client_email"], "scope": GSC_SCOPE,
                             "aud": info["token_uri"], "iat": now, "exp": now + 600}).encode())
    signing_input = header + b"." + claims
    key = serialization.load_pem_private_key(info["private_key"].encode(), password=None)
    signature = b64(key.sign(signing_input, padding.PKCS1v15(), hashes.SHA256()))
    body = urllib.parse.urlencode({"grant_type": "urn:ietf:params:oauth:grant-type:jwt-bearer",
                                   "assertion": (signing_input + b"." + signature).decode()}).encode()
    req = urllib.request.Request(info["token_uri"], data=body, method="POST")
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.loads(resp.read())["access_token"]


def google_sitemap(site_url: str) -> str:
    key_file = os.getenv("GSC_SERVICE_ACCOUNT_FILE", "").strip()
    site = os.getenv("GSC_SITE", "").strip()
    if not key_file or not site:
        return "Google: skipped (set GSC_SERVICE_ACCOUNT_FILE and GSC_SITE to re-submit the sitemap)"
    path = Path(key_file).expanduser()
    if not path.is_file():
        return f"Google: skipped ({path} not found)"
    sitemap = f"{site_url.rstrip('/')}/sitemap-index.xml"
    try:
        token = _google_token(path)
    except Exception as exc:  # noqa: BLE001 - report, never fail the deploy
        return f"Google: could not get a token ({exc})"
    url = ("https://www.googleapis.com/webmasters/v3/sites/"
           f"{urllib.parse.quote(site, safe='')}/sitemaps/{urllib.parse.quote(sitemap, safe='')}")
    status, body = _post_json(url, None, {"Authorization": f"Bearer {token}"}, method="PUT")
    if status in (200, 204):
        return f"Google: sitemap re-submitted ({sitemap})"
    if status == 403:
        return ("Google: HTTP 403 — add the service account's e-mail as an Owner of "
                f"{site} in Search Console (Settings → Users and permissions)")
    return f"Google: HTTP {status}: {body[:200]}"


def notify(site_url: str, changed_urls: list[str]) -> list[str]:
    """Best effort: returns one status line per engine and never raises."""
    lines = []
    for step in (lambda: indexnow(site_url, page_urls(changed_urls)), lambda: google_sitemap(site_url)):
        try:
            lines.append(step())
        except Exception as exc:  # noqa: BLE001 - a ping must never fail a deploy
            lines.append(f"search notify error: {exc}")
    return lines


def main() -> int:
    _load_env()
    site_url = os.getenv("SITE_URL", "").strip()
    if not site_url:
        print("SITE_URL is unset", file=sys.stderr)
        return 1
    urls = sys.argv[1:] or [site_url.rstrip("/") + "/"]
    for line in notify(site_url, urls):
        print(line)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
