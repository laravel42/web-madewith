"""articles.report: what is wrong with the blog, per article: generated-text problems in the body
(rules.check), front matter (missing or over-long title and description, an image that is not in
public/), and articles on the same topic as another live one (workers/posts/review.py's rule:
same category and technologies, or titles sharing 60% of their words). An article whose canonical
points at another one is a merged duplicate and is reported as such, not as a problem."""
from __future__ import annotations

import sys
from collections import Counter

from ... import articles, paths, rules
from ..base import Context, Result

DESCRIPTION = "article bodies, front matter and duplicate topics"
WRITES = False
TEXT_CODES = ("prompt_leak", "broken_markdown", "bad_link", "repeated_paragraph")


def run(ctx: Context) -> Result:
    r = Result("articles.report")
    sys.path.insert(0, str(paths.WORKERS / "posts"))
    from review import published_articles, rule_problems
    all_articles = articles.load()
    published = published_articles()
    states = Counter()
    for a in all_articles:
        canonical = a.field("canonical")
        merged = bool(canonical) and not canonical.rstrip("/").endswith(f"/blog/{a.slug}")
        states["merged" if merged else "live" if a.live else "draft_or_scheduled"] += 1
        if merged:
            r.add("merged_duplicate", article=a.slug, canonical=canonical)
            continue
        for code, detail in rules.check(a.body):
            if code in TEXT_CODES:
                r.add(code, article=a.slug, detail=detail)
        title = a.field("seoTitle") or a.field("title")
        if not title:
            r.add("missing_title", article=a.slug)
        elif len(title) > 70:
            r.add("long_title", article=a.slug, chars=len(title), title=title)
        desc = a.field("seoDescription") or a.field("description")
        if not desc:
            r.add("missing_description", article=a.slug)
        elif len(desc) > 160:
            r.add("long_description", article=a.slug, chars=len(desc))
        image = a.field("image")
        if image.startswith("/") and not (paths.ROOT / "public" / image.lstrip("/")).exists():
            r.add("missing_image", article=a.slug, image=image)
        if a.live:
            others = [p for p in published if p["slug"] != a.slug]
            for p in rule_problems(f"---\n{a.front}\n---\n{a.body}", others):
                if p.startswith("duplicates"):
                    r.add("duplicate_topic", article=a.slug, detail=p)
    problems = {k: v for k, v in r.counts.items() if k != "merged_duplicate"}
    r.summary = (f"{len(all_articles)} articles ({states['live']} live, {states['draft_or_scheduled']} drafts or scheduled, "
                 f"{states['merged']} merged duplicates); problems {problems or 'none'}")
    return r
