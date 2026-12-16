"""videos.report: what is wrong with the video pages: listed videos without generated text (a thin
page), generated text for videos no gallery lists (orphans), hidden videos still listed, titles
used by more than one video, missing SEO descriptions (long ones are fitted to 160 characters by
the page, NetworkLayout), and generated-text
problems in summaries and transcriptions (rules.check)."""
from __future__ import annotations

from collections import defaultdict

from ... import rules, videos
from ..base import Context, Result

DESCRIPTION = "video listings and their generated text"
WRITES = False
TEXT_CODES = ("prompt_leak", "broken_markdown", "bad_link", "repeated_paragraph")


def run(ctx: Context) -> Result:
    r = Result("videos.report")
    listed = videos.load_videos()
    texts = videos.load_transcripts()
    hidden = videos.hidden()
    titles = defaultdict(list)
    for vid, v in listed.items():
        titles[v.title.strip().lower()].append(vid)
        if vid in hidden:
            r.add("hidden_but_listed", video=vid, title=v.title)
        t = texts.get(vid)
        if not t or not (t.data.get("summary") or "").strip():
            # The page is built from the YouTube description alone; the admin job "Transcribe,
            # summarise and publish videos" (or enrich_transcripts.py --video-id) fills it.
            r.add("no_summary", video=vid, title=v.title, galleries=v.galleries)
            continue
        if not (t.data.get("seoDescription") or "").strip():
            r.add("missing_seo_description", video=vid)
        for field in ("summary", "transcription"):
            # A transcription is the speaker's words: "I cannot access…" there is not a prompt leak.
            codes = TEXT_CODES if field == "summary" else ("broken_markdown", "bad_link")
            for code, detail in rules.check(t.data.get(field) or ""):
                if code in codes:
                    r.add(code, video=vid, field=field, detail=detail)
    for vid in sorted(set(texts) - set(listed)):
        r.add("orphan_text", video=vid)
    for title, ids in titles.items():
        if len(ids) > 1 and title:
            r.add("duplicate_title", title=title[:120], videos=ids)
    r.summary = (f"{len(listed)} videos listed, {len(texts)} with generated text; problems "
                 f"{dict(r.counts) or 'none'}")
    return r
