"""Content changes made from the dev-only control panel (src/admin), one per call.

    workers/.venv/bin/python workers/admin/content_actions.py hide-project owner/name
    workers/.venv/bin/python workers/admin/content_actions.py restore-project owner/name
    workers/.venv/bin/python workers/admin/content_actions.py hide-video VIDEO_ID
    workers/.venv/bin/python workers/admin/content_actions.py show-video VIDEO_ID
    workers/.venv/bin/python workers/admin/content_actions.py unpublish-article SLUG [TARGET]
    workers/.venv/bin/python workers/admin/content_actions.py set-redirect /old/path/ /target/
    workers/.venv/bin/python workers/admin/content_actions.py remove-redirect /old/path/

Hidden projects (src/config/hidden-projects.json) are left out by publish.py
and removed from the gallery data at once, their pages redirecting to the
gallery (src/data/redirects.json). Hidden videos (src/config/hidden-videos.json)
are left off the site by src/lib/videos.ts; their URLs redirect through the
published-pages ledger. An unpublished article is deleted and its URL redirects
to TARGET (default: its technology gallery). Manual redirects live in
src/config/manual-redirects.json. Every action prints one line saying what it did.
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CONFIG = ROOT / "src" / "config"
DATA = ROOT / "src" / "data"
HIDDEN_PROJECTS = CONFIG / "hidden-projects.json"
HIDDEN_VIDEOS = CONFIG / "hidden-videos.json"
LEDGER = CONFIG / "published-content.json"
MANUAL = CONFIG / "manual-redirects.json"
PROJECT_REDIRECTS = DATA / "redirects.json"
BLOG_DIRS = [ROOT / "src" / "content" / "blog", ROOT / "workers" / "posts" / "dist" / "articles"]
PATH_RE = re.compile(r"^/[a-z0-9][a-z0-9/._-]*/$")


def load(path: Path, default):
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else default


def save_list(path: Path, items: list[str]) -> None:
    path.write_text(json.dumps(sorted(set(items)), indent=1) + "\n", encoding="utf-8")


def save_map(path: Path, mapping: dict) -> None:
    keys = sorted(mapping)
    body = ",\n".join(f"  {json.dumps(k)}: {json.dumps(mapping[k], ensure_ascii=False)}" for k in keys)
    path.write_text("{\n" + body + "\n}\n", encoding="utf-8")


def gallery_files() -> list[Path]:
    slugs = {d["slug"] for d in json.loads((CONFIG / "domain-catalog.json").read_text(encoding="utf-8"))}
    return [DATA / f"{s}.json" for s in sorted(slugs) if (DATA / f"{s}.json").exists()]


def hide_project(full_name: str) -> str:
    name = full_name.strip().lower()
    hidden = load(HIDDEN_PROJECTS, [])
    save_list(HIDDEN_PROJECTS, [*hidden, name])
    redirects = load(PROJECT_REDIRECTS, {})
    removed = []
    for path in gallery_files():
        data = json.loads(path.read_text(encoding="utf-8"))
        keep = [p for p in data.get("projects", []) if (p.get("fullName") or "").lower() != name]
        if len(keep) == len(data.get("projects", [])):
            continue
        for p in data["projects"]:
            if (p.get("fullName") or "").lower() == name:
                redirects[f"/{data['slug']}/project/{p['slug']}/"] = {"repo": p["fullName"], "to": f"/{data['slug']}/"}
                removed.append(data["slug"])
        data["projects"] = keep
        # same format as workers/utils/stamp-added-at.mjs: 2-space indent, no final newline
        path.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")
    # Same format as workers/utils/redirect-moved.mjs (JSON.stringify(_, null, 1)),
    # keeping its order, so the file's diff shows only the new entries.
    PROJECT_REDIRECTS.write_text(json.dumps(redirects, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    where = ", ".join(removed) or "no gallery (it was not live)"
    return f"hid {full_name}: removed from {where}; its pages redirect to the gallery"


def restore_project(full_name: str) -> str:
    name = full_name.strip().lower()
    hidden = [h for h in load(HIDDEN_PROJECTS, []) if h != name]
    save_list(HIDDEN_PROJECTS, hidden)
    return f"restored {full_name}: it returns with the next project publish (Jobs → Publish projects)"


def set_video(video_id: str, hidden: bool) -> str:
    if not re.fullmatch(r"[A-Za-z0-9_-]{11}", video_id):
        raise SystemExit("bad video id")
    ids = set(load(HIDDEN_VIDEOS, []))
    ids.add(video_id) if hidden else ids.discard(video_id)
    save_list(HIDDEN_VIDEOS, list(ids))
    return f"{'hid' if hidden else 'showed'} video {video_id}" + (" (its page redirects to /video/)" if hidden else "")


def unpublish_article(slug: str, target: str | None) -> str:
    if not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,180}", slug):
        raise SystemExit("bad slug")
    removed = []
    for root in BLOG_DIRS:
        for path in root.rglob("*.md") if root.is_dir() else []:
            if re.search(rf'^slug: "?{re.escape(slug)}"?$', path.read_text(encoding="utf-8"), re.M):
                path.unlink()
                removed.append(str(path.relative_to(ROOT)))
    if not removed:
        raise SystemExit(f"no article with slug {slug}")
    ledger = load(LEDGER, {})
    key = f"/blog/{slug}/"
    if target:
        if not PATH_RE.match(target):
            raise SystemExit("target must be a site path like /blog/other-article/ or /laravel/")
        ledger[key] = target
    save_map(LEDGER, ledger)
    return f"unpublished {slug} ({len(removed)} file(s)); /blog/{slug}/ redirects to {ledger.get(key, '/blog/')}"


def page_exists(path: str) -> bool:
    """Whether the site currently builds a page at path (blog article, video or project)."""
    m = re.fullmatch(r"/blog/([a-z0-9-]+)/", path)
    if m:
        root = BLOG_DIRS[0]
        return any(re.search(rf'^slug: "?{re.escape(m.group(1))}"?$', p.read_text(encoding="utf-8"), re.M)
                   for p in root.rglob("*.md"))
    m = re.fullmatch(r"/([a-z0-9-]+)/project/([a-z0-9._-]+)/", path)
    if m and (DATA / f"{m.group(1)}.json").exists():
        data = json.loads((DATA / f"{m.group(1)}.json").read_text(encoding="utf-8"))
        return any(p.get("slug") == m.group(2) for p in data.get("projects", []))
    m = re.fullmatch(r"/video/[a-z0-9-]*-([A-Za-z0-9_-]{11})/", path)
    if m:
        return m.group(1) not in set(load(HIDDEN_VIDEOS, [])) and (
            DATA / "transcripts" / f"{m.group(1)}.json").exists()
    return False


def set_redirect(path: str, target: str) -> str:
    for p in (path, target):
        if not PATH_RE.match(p):
            raise SystemExit(f"{p} must be a site path like /blog/old/ or /laravel/")
    if path == target:
        raise SystemExit("a redirect cannot point at itself")
    if page_exists(path):
        raise SystemExit(f"{path} is a live page; unpublish or hide it first")
    ledger = load(LEDGER, {})
    if path in ledger:
        ledger[path] = target
        save_map(LEDGER, ledger)
        return f"{path} now redirects to {target} (published-pages ledger; applies once the page is no longer built)"
    manual = load(MANUAL, {})
    manual[path] = target
    save_map(MANUAL, manual)
    return f"{path} redirects to {target} (manual redirect)"


def remove_redirect(path: str) -> str:
    manual = load(MANUAL, {})
    if path not in manual:
        raise SystemExit(f"{path} is not a manual redirect")
    del manual[path]
    save_map(MANUAL, manual)
    return f"removed the manual redirect {path}"


ACTIONS = {
    "hide-project": (hide_project, 1),
    "restore-project": (restore_project, 1),
    "hide-video": (lambda v: set_video(v, True), 1),
    "show-video": (lambda v: set_video(v, False), 1),
    "unpublish-article": (unpublish_article, None),
    "set-redirect": (set_redirect, 2),
    "remove-redirect": (remove_redirect, 1),
}

if __name__ == "__main__":
    if len(sys.argv) < 2 or sys.argv[1] not in ACTIONS:
        raise SystemExit(f"usage: content_actions.py {{{'|'.join(ACTIONS)}}} ARG...")
    fn, nargs = ACTIONS[sys.argv[1]]
    args = sys.argv[2:]
    if sys.argv[1] == "unpublish-article":
        if not 1 <= len(args) <= 2:
            raise SystemExit("usage: unpublish-article SLUG [TARGET]")
        print(fn(args[0], args[1] if len(args) > 1 else None))
    else:
        if len(args) != nargs:
            raise SystemExit(f"{sys.argv[1]} takes {nargs} argument(s)")
        print(fn(*args))
