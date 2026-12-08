"""Categories confirmed or corrected by the AI check (workers/projects/category_check.py).

The keyword classifier (classify_engine.py) sees only the GitHub name,
description and topics, and gets projects wrong: interview-prep lists filed as
Mobile, apps filed as Libraries, and many left in Other. After a project's
description is drafted, the AI check reads it and either confirms the category
or picks the right one. Its verdicts live in src/config/project-categories.json,
keyed by lowercased full name:

    {"owner/repo": {"category": "Docs", "was": "Mobile", "reason": "...", "model": "...", "checked": "2026-12-08"}}

("was" and "reason" only when it reclassified). Publishing applies the verdict
over the keyword classifier; a category edited by hand in the admin
(project-overrides.json) still wins over both.
"""
from __future__ import annotations

import fcntl
import json
import os
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Iterator

STORE = Path(__file__).resolve().parents[3] / "src" / "config" / "project-categories.json"
_LOCK = STORE.with_suffix(".lock")

_cache: tuple[float, dict[str, dict[str, Any]]] | None = None


def load() -> dict[str, dict[str, Any]]:
    """Every verdict, by lowercased full name (re-read when the file changes)."""
    global _cache
    try:
        mtime = STORE.stat().st_mtime
    except OSError:
        return {}
    if _cache is None or _cache[0] != mtime:
        try:
            _cache = (mtime, json.loads(STORE.read_text(encoding="utf-8")))
        except (OSError, json.JSONDecodeError):
            _cache = (mtime, {})
    return _cache[1]


def category_for(full_name: str | None) -> str | None:
    entry = load().get((full_name or "").lower())
    return entry.get("category") if entry else None


def _write(data: dict[str, dict[str, Any]]) -> None:
    # One entry per line, sorted, so a commit shows only the projects that changed.
    body = ",\n".join(f"  {json.dumps(k)}: {json.dumps(data[k], ensure_ascii=False)}" for k in sorted(data))
    tmp = STORE.with_suffix(".tmp")
    tmp.write_text("{\n" + body + "\n}\n" if data else "{}\n", encoding="utf-8")
    os.replace(tmp, STORE)


@contextmanager
def updating() -> Iterator[dict[str, dict[str, Any]]]:
    """Read-modify-write under a file lock (the describe worker and a backfill can run at once)."""
    STORE.parent.mkdir(parents=True, exist_ok=True)
    with _LOCK.open("w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        try:
            data = json.loads(STORE.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            data = {}
        yield data
        _write(data)
