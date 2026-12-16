"""The pipeline's stages and named pipelines.

Each stage module has DESCRIPTION, WRITES (whether --apply changes anything) and run(ctx) → Result.

  crawl        technical SEO crawl of the build (--check: the pre-deploy gate)
  report       catalog, database, text and crawl quality report
  licenses     licenses from GitHub, and text claims that contradict them
  texts        repo-relative links and unclosed code fences in About texts
  links        internal links through redirects or to missing pages (texts, articles, gallery copy)
  gallery-fit  projects in a gallery whose technology they do not use (Claude)
  moderation   explicit or malicious repos (Claude)
  identity     real GitHub ids; repos published under an old and a current name
"""
from __future__ import annotations

from types import ModuleType

from . import crawl, gallery_fit, identity, licenses, links, moderation, report, texts

STAGES: dict[str, ModuleType] = {
    "crawl": crawl, "report": report, "licenses": licenses, "texts": texts, "links": links,
    "gallery-fit": gallery_fit, "moderation": moderation, "identity": identity,
}

# Named pipelines: what runs together, in order.
PIPELINES: dict[str, list[str]] = {
    # After the nightly publish: new repos moderated and checked, then the text fixes, then the report.
    "nightly": ["moderation", "gallery-fit", "licenses", "texts", "links", "report"],
    # Before an upload: the build must pass the crawl's blocking checks (run with --check).
    "predeploy": ["crawl"],
    # Everything that fixes content, without model calls.
    "fix": ["licenses", "texts", "links"],
}
