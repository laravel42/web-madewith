"""videos.links: internal links in generated video text that lead through a redirect or to a
missing page (linking.py)."""
from __future__ import annotations

from ... import videos
from ...linking import Linker
from ..base import Context, Result

DESCRIPTION = "internal links in video summaries and transcriptions"
WRITES = True


def run(ctx: Context) -> Result:
    r = Result("videos.links")
    linker = Linker(ctx.catalog)
    for vid, t in videos.load_transcripts().items():
        for field in videos.TEXT_FIELDS:
            changes: list[str] = []
            new = linker.fix(t.data.get(field) or "", changes)
            if changes:
                t.data[field] = new
                r.add("video_text", video=vid, field=field, changes=changes)
        if ctx.apply and t.changed:
            t.save()
            r.written.append(str(t.path))
    r.summary = f"{r.counts.get('video_text', 0)} video texts with links to fix"
    return r
