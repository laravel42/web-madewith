"""Save hand edits from the dev control panel (src/admin), reading JSON on stdin.

    echo '{"repo": "owner/name", "desc": "...", ...}' | edit_content.py project
    echo '{"id": "VIDEO_ID", "title": "...", "summary": "...", ...}' | edit_content.py video
    echo '{"repo": "owner/name", "field": "desc"}' | edit_content.py revert-project
    echo '{"id": "VIDEO_ID", "field": "title"}' | edit_content.py revert-video

project — name, desc, descriptionMd (About text), category, demo, seoTitle and seoDescription
          (the page's title tag and meta description; empty = generated). Stored in
          src/config/project-overrides.json (publish.py lays them over every
          publish) and written into the gallery data at once. The generated value
          a field had before its first edit is kept under "_original", so
          revert-project can put it back.
video   — title and description go to src/config/video-overrides.json (the site
          lays them over the published data); summary and seoDescription go into
          src/data/transcripts/<id>.json with `editedAt`, which summaries.py --fix
          respects unless the video is named explicitly.
Files keep the exact format their generators write, so diffs show only the edit.
"""
from __future__ import annotations

import json
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CONFIG = ROOT / "src" / "config"
DATA = ROOT / "src" / "data"
PROJECT_FIELDS = {"name": 120, "desc": 400, "descriptionMd": 20000, "category": 60, "demo": 400,
                  "seoTitle": 70, "seoDescription": 200}


def load(path: Path, default):
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else default


def save_overrides(path: Path, data: dict) -> None:
    path.write_text(json.dumps(dict(sorted(data.items())), indent=1, ensure_ascii=False) + "\n", encoding="utf-8")


def clean(payload: dict, limits: dict[str, int]) -> dict[str, str]:
    out = {}
    for key, limit in limits.items():
        if key in payload:
            value = str(payload[key]).strip()
            if len(value) > limit:
                raise SystemExit(f"{key} is longer than {limit} characters")
            out[key] = value
    return out


def save_project(payload: dict) -> str:
    repo = str(payload.get("repo", "")).strip()
    if not re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", repo):
        raise SystemExit("bad repository name")
    fields = clean(payload, PROJECT_FIELDS)
    if "name" in fields and not fields["name"]:
        raise SystemExit("name cannot be empty")
    if fields.get("demo") and not re.match(r"^https?://", fields["demo"]):
        raise SystemExit("demo must be an http(s) URL or empty")
    key = repo.lower()
    overrides = load(CONFIG / "project-overrides.json", {})
    entry = overrides.get(key, {})
    originals = dict(entry.get("_original", {}))
    slugs = {d["slug"] for d in json.loads((CONFIG / "domain-catalog.json").read_text(encoding="utf-8"))}
    # Only fields that really change: an unchanged field stays generated.
    for slug in sorted(slugs):
        path = DATA / f"{slug}.json"
        if not path.exists():
            continue
        record = next((p for p in json.loads(path.read_text(encoding="utf-8")).get("projects", [])
                       if (p.get("fullName") or "").lower() == key), None)
        if record is not None:
            fields = {k: v for k, v in fields.items() if k in entry or v != (record.get(k) or "")}
            break
    if not fields:
        return f"no changes to {repo}"
    touched = []
    for slug in sorted(slugs):
        path = DATA / f"{slug}.json"
        if not path.exists():
            continue
        data = json.loads(path.read_text(encoding="utf-8"))
        hit = False
        for p in data.get("projects", []):
            if (p.get("fullName") or "").lower() == key:
                for k in fields:
                    if k not in entry and k not in originals:
                        originals[k] = p.get(k, "")
                p.update(fields)
                hit = True
        if hit:
            # same format as workers/utils/stamp-added-at.mjs: 2-space indent, no final newline
            path.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")
            touched.append(slug)
    if not touched:
        raise SystemExit(f"{repo} is not in any gallery")
    entry = {**entry, **fields, "editedAt": datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")}
    # Who wrote it: "editor" for a person in the admin, or the bulk tool and model ("fix-pages:claude"),
    # so a model's rewrite can be told from a hand edit and regenerated later.
    source = str(payload.get("_source") or "editor")[:80]
    entry["_source"] = source
    if originals:
        entry["_original"] = originals
    overrides[key] = entry
    save_overrides(CONFIG / "project-overrides.json", overrides)
    return f"saved {repo} ({', '.join(fields) or 'no fields'}) in {', '.join(touched)}; kept across publishes"


def save_video(payload: dict) -> str:
    video_id = str(payload.get("id", ""))
    if not re.fullmatch(r"[A-Za-z0-9_-]{11}", video_id):
        raise SystemExit("bad video id")
    done = []
    meta = clean(payload, {"title": 200, "description": 5000})
    if meta:
        if "title" in meta and not meta["title"]:
            raise SystemExit("title cannot be empty")
        overrides = load(CONFIG / "video-overrides.json", {})
        overrides[video_id] = {**overrides.get(video_id, {}), **meta}
        save_overrides(CONFIG / "video-overrides.json", overrides)
        done += list(meta)
    text = clean(payload, {"summary": 20000, "seoDescription": 1200})
    if text:
        path = DATA / "transcripts" / f"{video_id}.json"
        if not path.exists():
            raise SystemExit("this video has no transcript to edit")
        data = json.loads(path.read_text(encoding="utf-8"))
        changed = [k for k, v in text.items() if v != data.get(k)]
        for k in changed:
            if len(text[k]) < 20:
                raise SystemExit(f"{k} is too short")
            data[k] = text[k]
        if changed:
            data["editedAt"] = datetime.now(timezone.utc).isoformat(timespec="seconds")
            path.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
            done += changed
    return f"saved video {video_id}: {', '.join(done) or 'no changes'}"


def revert_project(payload: dict) -> str:
    repo = str(payload.get("repo", "")).strip()
    field = str(payload.get("field", ""))
    if field not in PROJECT_FIELDS:
        raise SystemExit("unknown field")
    key = repo.lower()
    overrides = load(CONFIG / "project-overrides.json", {})
    entry = overrides.get(key, {})
    if field not in entry:
        raise SystemExit(f"{field} of {repo} was not edited by hand")
    originals = dict(entry.get("_original", {}))
    entry = {k: v for k, v in entry.items() if k not in (field, "_original", "editedAt")}
    restored = field in originals
    if restored:
        value = originals.pop(field)
        for path in sorted(DATA.glob("*.json")):
            data = json.loads(path.read_text(encoding="utf-8"))
            projects = data.get("projects") if isinstance(data, dict) else None
            if not isinstance(projects, list):
                continue
            hit = False
            for p in projects:
                if (p.get("fullName") or "").lower() == key:
                    p[field] = value
                    hit = True
            if hit:
                path.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")
    if originals:
        entry["_original"] = originals
    if any(not k.startswith("_") for k in entry):
        entry["editedAt"] = datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")
        overrides[key] = entry
    else:
        overrides.pop(key, None)
    save_overrides(CONFIG / "project-overrides.json", overrides)
    return (f"reverted {field} of {repo} to the generated text" if restored
            else f"stopped overriding {field} of {repo}; the generated text returns with the next project publish")


def revert_video(payload: dict) -> str:
    video_id = str(payload.get("id", ""))
    field = str(payload.get("field", ""))
    if field not in ("title", "description"):
        raise SystemExit("only the title and description can be reverted")
    overrides = load(CONFIG / "video-overrides.json", {})
    entry = overrides.get(video_id, {})
    if field not in entry:
        raise SystemExit(f"{field} of {video_id} was not edited by hand")
    entry.pop(field)
    if entry:
        overrides[video_id] = entry
    else:
        overrides.pop(video_id, None)
    save_overrides(CONFIG / "video-overrides.json", overrides)
    return f"reverted {field} of video {video_id} to the published text"


if __name__ == "__main__":
    kind = sys.argv[1] if len(sys.argv) > 1 else ""
    payload = json.loads(sys.stdin.read() or "{}")
    if kind == "project":
        print(save_project(payload))
    elif kind == "video":
        print(save_video(payload))
    elif kind == "revert-project":
        print(revert_project(payload))
    elif kind == "revert-video":
        print(revert_video(payload))
    else:
        raise SystemExit("usage: edit_content.py project|video|revert-project|revert-video < payload.json")
