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


def lookup(names: Iterable[str], fields: str, progress: Callable[[int, int], None] | None = None) -> dict[str, dict | None]:
    names = list(names)
    out: dict[str, dict | None] = {}
    for i in range(0, len(names), BATCH):
        chunk = names[i:i + BATCH]
        data = _query(chunk, fields)
        for j, n in enumerate(chunk):
            out[n] = data.get(f"r{j}")
        if progress:
            progress(min(i + BATCH, len(names)), len(names))
    return out
