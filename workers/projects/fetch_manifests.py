"""Fetch each published repo's root file list and dependency manifests from
GitHub into repository_manifests, so gallery membership can be decided from
what a project actually depends on (classify_tech.py), not just its topics.

One GraphQL query covers BATCH repos: the root tree plus every manifest in
ROOT_FILES. A second pass looks one level down for monorepos and split
front/back-end layouts (packages/*, apps/*, frontend/, client/, ...).

    workers/.venv/bin/python workers/projects/fetch_manifests.py            # all published repos not fetched yet
    workers/.venv/bin/python workers/projects/fetch_manifests.py --limit 500
    workers/.venv/bin/python workers/projects/fetch_manifests.py --refetch  # everything again

Rows: path "(tree)" holds the root listing as JSON (directories end in "/");
"<dir>/(tree)" the same for a sub-directory; any other path is a file's text.
"""
from __future__ import annotations

import argparse
import calendar
import json
import logging
import os
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import requests
from dotenv import load_dotenv

sys.path.insert(0, str(Path(__file__).resolve().parent))
from madewith_scraper import db  # noqa: E402

REPO_ROOT = Path(__file__).resolve().parents[2]
load_dotenv(REPO_ROOT / ".env", override=True)
log = logging.getLogger("manifests")

# Dependency / build manifests across the ecosystems the galleries cover.
ROOT_FILES = [
    "package.json", "composer.json", "requirements.txt", "pyproject.toml", "Pipfile", "setup.py",
    "setup.cfg", "Gemfile", "go.mod", "Cargo.toml", "pom.xml", "build.gradle", "build.gradle.kts",
    "mix.exs", "pubspec.yaml", "deno.json", "environment.yml",
]
# Sub-directories that often hold the real app in a monorepo or split repo.
APP_DIRS = ["frontend", "client", "web", "ui", "app", "server", "backend", "website", "api", "src", "assets", "resources"]
WORKSPACE_DIRS = ["packages", "apps", "libs"]
SUB_FILES = ["package.json", "composer.json", "requirements.txt", "pyproject.toml", "go.mod", "Cargo.toml",
             "Gemfile", "pom.xml", "build.gradle", "build.gradle.kts", "pubspec.yaml", "mix.exs"]
MAX_TEXT = 60_000
BATCH = 25
GQL = "https://api.github.com/graphql"


def _alias(i: int, j: int | None = None) -> str:
    return f"r{i}" if j is None else f"r{i}f{j}"


def _blob(expr: str, alias: str) -> str:
    return f'{alias}: object(expression: {json.dumps(expr)}) {{ ... on Blob {{ byteSize text }} }}'


def _tree(expr: str, alias: str) -> str:
    return f'{alias}: object(expression: {json.dumps(expr)}) {{ ... on Tree {{ entries {{ name type }} }} }}'


def gql(session: requests.Session, query: str) -> dict:
    for attempt in range(6):
        try:
            r = session.post(GQL, json={"query": query}, timeout=90)
        except requests.RequestException as exc:
            log.warning("network error (%s); retrying", exc)
            time.sleep(10 * (attempt + 1))
            continue
        if r.status_code in (502, 503, 504):
            time.sleep(5 * (attempt + 1))
            continue
        if r.status_code == 403 or (r.status_code == 200 and "RATE_LIMITED" in r.text):
            reset = r.headers.get("x-ratelimit-reset")
            wait = max(60, int(reset) - int(time.time()) + 5) if reset else 300
            log.warning("rate limited; sleeping %ds", wait)
            time.sleep(wait)
            continue
        r.raise_for_status()
        data = r.json()
        if data.get("errors") and not data.get("data"):
            raise RuntimeError(str(data["errors"])[:300])
        rl = (data.get("data") or {}).get("rateLimit") or {}
        if rl.get("remaining", 5000) < 100:
            wait = max(60, int(calendar.timegm(time.strptime(rl["resetAt"], "%Y-%m-%dT%H:%M:%SZ")) - time.time()) + 5)
            log.warning("rate budget low (%s left); sleeping %ds", rl.get("remaining"), wait)
            time.sleep(wait)
        return data.get("data") or {}
    raise RuntimeError("GraphQL request kept failing")


def tree_names(node: dict | None) -> list[str] | None:
    if not node or "entries" not in node:
        return None
    return [e["name"] + ("/" if e["type"] == "tree" else "") for e in node["entries"]]


def save(conn, repo_id: int, rows: list[tuple[str, str | None, int | None, str]]) -> None:
    """rows: (path, text, size, status)"""
    with conn.cursor() as cur:
        for path, text, size, status in rows:
            cur.execute(
                """INSERT INTO repository_manifests(repository_id, path, content, raw_excerpt, size, status, fetched_at, created_at, updated_at)
                   VALUES (%s, %s, %s, %s, %s, %s, now(), now(), now())
                   ON CONFLICT (repository_id, path) DO UPDATE
                     SET content = EXCLUDED.content, raw_excerpt = EXCLUDED.raw_excerpt, size = EXCLUDED.size,
                         status = EXCLUDED.status, fetched_at = now(), updated_at = now()""",
                (repo_id, path, text, (text or "")[:MAX_TEXT] or None, size, status))
    conn.commit()


def published_repos() -> list[str]:
    names: dict[str, int] = {}
    for f in (REPO_ROOT / "src" / "data").glob("*.json"):
        try:
            d = json.loads(f.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            continue
        if isinstance(d, dict):
            for p in d.get("projects") or []:
                n = (p.get("fullName") or "").lower()
                if n:
                    names[n] = max(names.get(n, 0), int(p.get("stars") or 0))
    return sorted(names, key=lambda n: -names[n])


def pass_root(session, conn, repos: list[tuple[int, str]]) -> dict[int, list[str]]:
    """Root tree + root manifests. Returns repo_id → root listing for pass two."""
    parts = []
    for i, (_, full) in enumerate(repos):
        owner, name = full.split("/", 1)
        fields = [_tree("HEAD:", "root")] + [_blob(f"HEAD:{f}", f"f{j}") for j, f in enumerate(ROOT_FILES)]
        parts.append(f'{_alias(i)}: repository(owner: {json.dumps(owner)}, name: {json.dumps(name)}) {{ {" ".join(fields)} }}')
    data = gql(session, "query { rateLimit { remaining resetAt } " + " ".join(parts) + " }")
    roots: dict[int, list[str]] = {}
    for i, (repo_id, full) in enumerate(repos):
        node = data.get(_alias(i))
        if node is None:
            save(conn, repo_id, [("(tree)", None, None, "missing")])
            continue
        names = tree_names(node.get("root")) or []
        roots[repo_id] = names
        rows = [("(tree)", json.dumps(names), len(names), "ok")]
        for j, f in enumerate(ROOT_FILES):
            blob = node.get(f"f{j}")
            if blob and blob.get("text") is not None:
                rows.append((f, blob["text"], blob.get("byteSize"), "ok"))
        save(conn, repo_id, rows)
    return roots


def pass_subdirs(session, conn, roots: dict[int, list[str]], names: dict[int, str]) -> None:
    """Manifests one level down: fixed app dirs, and children of workspace dirs."""
    jobs: list[tuple[int, str, list[str]]] = []  # (repo_id, full, expressions)
    for repo_id, listing in roots.items():
        dirs = {n.rstrip("/") for n in listing if n.endswith("/")}
        exprs = [f"{d}/{f}" for d in APP_DIRS if d in dirs for f in SUB_FILES]
        exprs += [f"{d}/(tree)" for d in WORKSPACE_DIRS if d in dirs]
        if exprs:
            jobs.append((repo_id, names[repo_id], exprs))
    for k in range(0, len(jobs), 10):
        chunk = jobs[k:k + 10]
        parts = []
        for i, (_, full, exprs) in enumerate(chunk):
            owner, name = full.split("/", 1)
            fields = [(_tree(f"HEAD:{e[:-7]}", f"f{j}") if e.endswith("/(tree)") else _blob(f"HEAD:{e}", f"f{j}"))
                      for j, e in enumerate(exprs)]
            parts.append(f'{_alias(i)}: repository(owner: {json.dumps(owner)}, name: {json.dumps(name)}) {{ {" ".join(fields)} }}')
        data = gql(session, "query { rateLimit { remaining resetAt } " + " ".join(parts) + " }")
        children: list[tuple[int, str, list[str]]] = []
        for i, (repo_id, full, exprs) in enumerate(chunk):
            node = data.get(_alias(i)) or {}
            rows = []
            for j, e in enumerate(exprs):
                v = node.get(f"f{j}")
                if not v:
                    continue
                if e.endswith("/(tree)"):
                    listing = tree_names(v) or []
                    rows.append((e, json.dumps(listing), len(listing), "ok"))
                    base = e[:-7]
                    kids = [n.rstrip("/") for n in listing if n.endswith("/")][:8]
                    if kids:
                        children.append((repo_id, full, [f"{base}/{c}/package.json" for c in kids]
                                         + [f"{base}/{c}/pyproject.toml" for c in kids]))
                elif v.get("text") is not None:
                    rows.append((e, v["text"], v.get("byteSize"), "ok"))
            if rows:
                save(conn, repo_id, rows)
        # workspace members of every repo in this chunk, in one query
        if children:
            parts = []
            for i, (_, full, exprs) in enumerate(children):
                owner, name = full.split("/", 1)
                fields = [_blob(f"HEAD:{e}", f"f{j}") for j, e in enumerate(exprs)]
                parts.append(f'{_alias(i)}: repository(owner: {json.dumps(owner)}, name: {json.dumps(name)}) {{ {" ".join(fields)} }}')
            data = gql(session, "query { rateLimit { remaining resetAt } " + " ".join(parts) + " }")
            for i, (repo_id, full, exprs) in enumerate(children):
                node = data.get(_alias(i)) or {}
                rows = [(e, node[f"f{j}"]["text"], node[f"f{j}"].get("byteSize"), "ok")
                        for j, e in enumerate(exprs) if node.get(f"f{j}") and node[f"f{j}"].get("text") is not None]
                if rows:
                    save(conn, repo_id, rows)


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--refetch", action="store_true")
    ap.add_argument("--repo", action="append", help="owner/name (repeatable) instead of all published repos")
    ap.add_argument("--workers", type=int, default=4, help="parallel GraphQL requests (default 4)")
    args = ap.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    token = os.getenv("GITHUB_TOKEN")
    if not token:
        log.error("GITHUB_TOKEN missing from .env")
        return 1
    session = requests.Session()
    session.headers.update({"Authorization": f"bearer {token}", "User-Agent": "MadeWithWhat-Manifests/1.0"})
    conn = db.connect()
    wanted = [r.lower() for r in args.repo] if args.repo else published_repos()
    with conn.cursor() as cur:
        cur.execute("SELECT id, lower(full_name) AS n FROM repositories WHERE lower(full_name) = ANY(%s)", (wanted,))
        ids = {r["n"]: r["id"] for r in cur.fetchall()}
        done: set[int] = set()
        if not args.refetch:
            cur.execute("SELECT DISTINCT repository_id FROM repository_manifests WHERE path = '(tree)'")
            done = {r["repository_id"] for r in cur.fetchall()}
    todo = [(ids[n], n) for n in wanted if n in ids and ids[n] not in done]
    if args.limit:
        todo = todo[:args.limit]
    log.info("fetching manifests for %d repos (%d already done)", len(todo), len(done))
    names = {i: n for i, n in todo}
    t0 = time.time()
    local = threading.local()

    def run(k: int) -> int:
        if not hasattr(local, "conn"):
            local.conn = db.connect()
            local.session = requests.Session()
            local.session.headers.update(session.headers)
        chunk = todo[k:k + BATCH]
        try:
            roots = pass_root(local.session, local.conn, chunk)
            pass_subdirs(local.session, local.conn, roots, names)
        except Exception as exc:  # noqa: BLE001 — one bad batch must not stop the run
            log.error("batch %d failed: %s", k // BATCH, exc)
            try:
                local.conn.rollback()
            except Exception:  # noqa: BLE001
                local.conn = db.connect()
        return len(chunk)

    done_n = 0
    with ThreadPoolExecutor(max_workers=args.workers) as pool:
        for n in pool.map(run, range(0, len(todo), BATCH)):
            done_n += n
            if done_n % 500 < BATCH or done_n == len(todo):
                rate = done_n / max(1, time.time() - t0)
                log.info("%d/%d repos · %.1f/s · ~%d min left", done_n, len(todo), rate, (len(todo) - done_n) / max(rate, 0.01) / 60)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
