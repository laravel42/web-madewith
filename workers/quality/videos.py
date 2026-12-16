"""Videos: the per-technology lists (src/data/videos/<slug>.json: title, channel, YouTube data)
and the generated text per video (src/data/transcripts/<videoId>.json: seoDescription, chapters,
summary, transcription). Stages change only the transcript files' text fields, written back in
their format (2-space indent, non-ASCII kept, final newline).
"""
from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path

from . import paths

LISTS = paths.DATA / "videos"
TRANSCRIPTS = paths.DATA / "transcripts"
HIDDEN = paths.CONFIG / "hidden-videos.json"
TEXT_FIELDS = ("seoDescription", "summary", "transcription")


@dataclass
class Video:
    id: str
    title: str
    galleries: list[str]
    listing: dict


@dataclass
class Transcript:
    path: Path
    data: dict
    original: str = field(repr=False, default="")

    @property
    def video_id(self) -> str:
        return self.data.get("videoId") or self.path.stem

    @property
    def changed(self) -> bool:
        return json.dumps(self.data, indent=2, ensure_ascii=False) + "\n" != self.original

    def save(self) -> None:
        text = json.dumps(self.data, indent=2, ensure_ascii=False) + "\n"
        self.path.write_text(text, encoding="utf-8")
        self.original = text


def load_videos() -> dict[str, Video]:
    """Video id → the video and the galleries listing it."""
    out: dict[str, Video] = {}
    for f in sorted(LISTS.glob("*.json")):
        d = json.loads(f.read_text(encoding="utf-8"))
        for v in d.get("videos", []):
            if v["id"] in out:
                out[v["id"]].galleries.append(d.get("slug", f.stem))
            else:
                out[v["id"]] = Video(v["id"], v.get("title") or "", [d.get("slug", f.stem)], v)
    return out


def load_transcripts() -> dict[str, Transcript]:
    out = {}
    for f in sorted(TRANSCRIPTS.glob("*.json")):
        text = f.read_text(encoding="utf-8")
        t = Transcript(f, json.loads(text), text)
        out[t.video_id] = t
    return out


def hidden() -> set[str]:
    return set(json.loads(HIDDEN.read_text())) if HIDDEN.exists() else set()
