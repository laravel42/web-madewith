"""videos.texts: mechanical repairs to generated video text (summary, transcription): localhost
links become text, unclosed code fences are closed."""
from __future__ import annotations

from ... import videos
from ...repairs import repair
from ..base import Context, Result

DESCRIPTION = "localhost links and unclosed code fences in video summaries and transcriptions"
WRITES = True


def run(ctx: Context) -> Result:
    r = Result("videos.texts")
    for vid, t in videos.load_transcripts().items():
        for field in ("summary", "transcription"):
            new, changes = repair(t.data.get(field) or "")
            if changes:
                t.data[field] = new
                r.add("repaired", video=vid, field=field, changes=changes[:10])
        if ctx.apply and t.changed:
            t.save()
            r.written.append(str(t.path))
    r.summary = f"{r.counts.get('repaired', 0)} video texts repaired"
    return r
