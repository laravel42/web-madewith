"""The pipeline's stages, by what they work on, and the named pipelines.

Each stage module has DESCRIPTION, WRITES (whether --apply changes anything) and run(ctx) → Result.

  projects.*  the galleries' projects (src/data/<slug>.json, overrides, gallery copy, database)
  articles.*  blog articles (src/content/blog)
  videos.*    video listings and their generated text (src/data/videos, src/data/transcripts)
  site.*      the built site as a whole (dist/)
"""
from __future__ import annotations

from types import ModuleType

from .articles import links as article_links, report as article_report, texts as article_texts
from .projects import created, gallery_fit, metrics, identity, licenses, links as project_links, moderation, report as project_report, texts as project_texts
from .site import crawl, gate, search
from .videos import links as video_links, report as video_report, texts as video_texts

STAGES: dict[str, ModuleType] = {
    "projects.moderation": moderation,
    "projects.gallery-fit": gallery_fit,
    "projects.identity": identity,
    "projects.created": created,
    "projects.metrics": metrics,
    "projects.licenses": licenses,
    "projects.texts": project_texts,
    "projects.links": project_links,
    "projects.report": project_report,
    "articles.texts": article_texts,
    "articles.links": article_links,
    "articles.report": article_report,
    "videos.texts": video_texts,
    "videos.links": video_links,
    "videos.report": video_report,
    "site.crawl": crawl,
    "site.search": search,
    "site.gate": gate,
}

# Named pipelines: what runs together, in order. A pipeline can include another by name.
PIPELINES: dict[str, list[str]] = {
    # New repos are moderated and checked first (Claude), then licenses (GitHub, new repos),
    # mechanical text repairs and links, then the report.
    "projects": ["projects.moderation", "projects.gallery-fit", "projects.licenses", "projects.texts",
                 "projects.links", "projects.report"],
    "articles": ["articles.texts", "articles.links", "articles.report"],
    "videos": ["videos.texts", "videos.links", "videos.report"],
    # Every content type, after the nightly publish (workers/nightly.sh).
    "nightly": ["projects", "articles", "videos"],
    # Fixes without model calls, every content type.
    "fix": ["projects.licenses", "projects.texts", "projects.links", "articles.texts", "articles.links",
            "videos.texts", "videos.links"],
    # Before an upload: the build must pass the crawl's blocking checks, and the published text must
    # have no new critical problem since the last passing deploy (run with --check).
    "predeploy": ["site.crawl", "site.gate"],
}


def expand(names: list[str]) -> list[str]:
    """Stage names in order, pipelines (and pipelines within pipelines) expanded."""
    out: list[str] = []
    for n in names:
        out += expand(PIPELINES[n]) if n in PIPELINES else [n]
    return out
