"""GitHub GraphQL lookups through the `gh` CLI (its stored sign-in), 50 repositories a call.

    lookup(["vercel/next.js", …], "databaseId nameWithOwner licenseInfo { spdxId }")
    → {"vercel/next.js": {"databaseId": 70107786, …} or None when the repo is gone}
"""
from __future__ import annotations

import json
import subprocess
from typing import Callable, Iterable

BATCH = 50


def _query(names: list[str], fields: str) -> dict:
    q = "query{" + " ".join(
        f'r{i}: repository(owner:{json.dumps(n.split("/")[0])}, name:{json.dumps(n.split("/", 1)[1])}){{{fields}}}'
        for i, n in enumerate(names)) + "}"
    r = subprocess.run(["gh", "api", "graphql", "-f", f"query={q}"], capture_output=True, text=True)
    try:
        data = json.loads(r.stdout or "{}").get("data")
    except json.JSONDecodeError:
        data = None
    if data is None:
        raise RuntimeError(f"GitHub lookup failed: {(r.stderr or r.stdout).strip()[:300]}")
    return data


def lookup(names: Iterable[str], fields: str, progress: Callable[[int, int], None] | None = None,
           workers: int = 1) -> dict[str, dict | None]:
    """{name: fields or None}. `workers` > 1 sends that many GraphQL calls at a time (GitHub's
    secondary rate limit allows a few concurrent requests; keep it at 4 or below)."""
    names = list(names)
    chunks = [names[i:i + BATCH] for i in range(0, len(names), BATCH)]
    out: dict[str, dict | None] = {}
    done = 0

    def one(chunk: list[str]) -> dict:
        data = _query(chunk, fields)
        return {n: data.get(f"r{j}") for j, n in enumerate(chunk)}

    if workers <= 1:
        results = map(one, chunks)
    else:
        from concurrent.futures import ThreadPoolExecutor
        pool = ThreadPoolExecutor(workers)
        results = pool.map(one, chunks)
    for chunk, res in zip(chunks, results):
        out.update(res)
        done += len(chunk)
        if progress:
            progress(done, len(names))
    return out
