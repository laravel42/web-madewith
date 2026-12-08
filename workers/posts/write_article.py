"""Write one blog article from the editor's brief, with the Claude Code model they pick.

    workers/.venv/bin/python workers/posts/write_article.py --model claude-fable-5-2 --brief-file brief.md
    workers/.venv/bin/python workers/posts/write_article.py --model claude-sonnet-5-5 --brief "Compare ..."
    ... --dry-run   # print the prompt and stop

Started from the admin's "Write an article" (a background job). Claude Code runs
headless (`claude -p`) with the chosen model: it researches the brief, checks every
specific claim against primary sources and the site's catalog, and writes the
article as a draft in src/content/blog/<yyyy>/<mm>/<dd>/. Nothing is published:
the editor reads it in the admin, edits it, and approves and schedules it
(approve.py). Needs the `claude` CLI signed in for this user.
"""
from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
import time
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
BLOG = ROOT / "src" / "content" / "blog"
IDEAS = ROOT / "workers" / "posts" / "data" / "topic-ideas.json"
TOPICS_LOG = ROOT / "workers" / "posts" / "data" / "written-topics.jsonl"
MODELS = {
    "claude-fable-5-2": "Fable 5.2",
    "claude-opus-5-5": "Opus 5.5",
    "claude-sonnet-5-5": "Sonnet 5.5",
}
TOOLS = ",".join([
    "Read", "Glob", "Grep", "WebSearch", "WebFetch",
    "Write(src/content/blog/**)", "Edit(src/content/blog/**)",
    "Bash(python3:*)", "Bash(gh api:*)", "Bash(jq:*)", "Bash(ls:*)",
])
CATEGORIES = ["Comparison", "Ecosystem Guide", "Stack Guide", "Architecture Analysis", "Migration Guide",
              "Performance Checklist", "Adoption Analysis", "Repository Spotlight"]

PROMPT = """You are the writer for MadeWithWhat (madewithwhat.net), a directory of open-source projects grouped
by the framework or technology they are built with, plus a developer blog. Repo: {root}. Today is {today}.

The editor asks for one blog article. Their brief:
<<<BRIEF
{brief}
BRIEF>>>

Follow the brief: its topic, angle, audience and anything it asks to include or avoid. When it leaves the
exact topic or title open, choose them yourself; {ideas} lists Search Console queries with real demand and
the titles already on the blog, so pick a phrasing people search for and do not repeat an existing title.

1. Use the site's own catalog where it gives an angle no other site has: galleries are listed in
   src/config/domain-catalog.json (slug, techName), each gallery's projects in src/data/<slug>.json
   (fields: name, fullName, stars, category, desc, stack, slug; every project has a page at
   /<slug>/project/<project slug>/ and the gallery is /<slug>/). Compute any catalog numbers with a
   python3 script and say how you counted.
2. Check every specific claim (versions, release dates, features, APIs, commands, licenses, prices,
   requirements, numbers) against primary sources today: official docs, GitHub repos and releases
   (`gh api` works), package registries. Use web search and fetch. Leave out anything you cannot
   verify; fewer correct specifics beat many guesses. Never invent package names, APIs, flags or numbers.
3. Write the article to src/content/blog/{day_path}/<slug>.md. Copy the front-matter shape of
   src/content/blog/2026/10/18/astro-vs-laravel.md: title, description (at most 160 characters),
   excerpt, slug, date and updated "{today}", author "MWW Editorial Team", category (one of: {categories}),
   primaryTechnology (and secondaryTechnology when there are two), using the exact techName from
   src/config/domain-catalog.json, searchIntent, primaryKeyphrase (the main query you target),
   secondaryKeyphrases, tags, canonical https://madewithwhat.net/blog/<slug>/. Add the line
   `draft: true` right after primaryTechnology. Leave out image, openGraph and jsonLd.
   Body: 1,500 to 2,500 words unless the brief asks otherwise; H2/H3 headings without emoji; at least one
   table when it helps; link the relevant gallery and project pages on the site; a short "How we
   counted" note when you use catalog data; a final "Sources" section with one bullet per source
   written as `- Label: [page title](url)`.
   No placeholder text, no image tags, no numbered citation markers like [3].
   The site's Markdown renderer (src/lib/blog-markdown.ts) handles only H2/H3 headings, single-line
   bullets, pipe tables, inline links, bold and inline code: keep every paragraph on one line, never
   start a line or bullet with "[" (such lines are dropped), and never put a "|" inside a table cell.
Create only that one file and change nothing else.

Finish with one JSON object: {{"file": ..., "title": ..., "slug": ..., "primaryKeyphrase": ...}}."""


def frontmatter_field(text: str, name: str) -> str:
    m = re.search(rf'^{name}: "?(.*?)"?$', text, re.M)
    return m.group(1) if m else ""


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--model", default="claude-fable-5-2", choices=sorted(MODELS))
    src = ap.add_mutually_exclusive_group(required=True)
    src.add_argument("--brief", help="what the article should be about")
    src.add_argument("--brief-file", type=Path, help="a file holding the brief")
    ap.add_argument("--timeout", type=int, default=3600, help="seconds for the whole writing run")
    ap.add_argument("--dry-run", action="store_true", help="print the prompt and stop")
    args = ap.parse_args()

    brief = (args.brief if args.brief is not None else args.brief_file.read_text(encoding="utf-8")).strip()
    if len(brief) < 10:
        print("The brief is too short: say what the article should be about.")
        return 2
    today = date.today()
    prompt = PROMPT.format(root=ROOT, today=today.isoformat(), brief=brief, ideas=IDEAS.relative_to(ROOT),
                           day_path=today.strftime("%Y/%m/%d"), categories=", ".join(CATEGORIES))
    if args.dry_run:
        print(prompt)
        return 0

    print(f"Writing with {MODELS[args.model]} ({args.model}). Brief:\n{brief}\n", flush=True)
    before = set(BLOG.rglob("*.md"))
    started = time.time()
    try:
        result = subprocess.run(["claude", "-p", prompt, "--model", args.model, "--output-format", "json",
                                 "--allowedTools", TOOLS], cwd=ROOT, text=True, capture_output=True, timeout=args.timeout)
    except subprocess.TimeoutExpired:
        print(f"The writer timed out after {args.timeout}s.")
        result = None
    if result is not None:
        try:
            out = json.loads(result.stdout)
            print(f"Writer finished in {time.time() - started:.0f}s, {out.get('num_turns', '?')} turns, "
                  f"${out.get('total_cost_usd', 0):.2f}" + (" (reported an error)" if out.get("is_error") else ""))
            print(str(out.get("result", ""))[-1500:])
        except json.JSONDecodeError:
            print(f"Writer exited {result.returncode}: {result.stdout[-800:]} {result.stderr[-800:]}")

    new = sorted(set(BLOG.rglob("*.md")) - before)
    if not new:
        print("No article was written.")
        return 1
    for path in new:
        text = path.read_text(encoding="utf-8")
        if not re.search(r"^draft: true$", text, re.M):
            # Nothing goes live without the editor: every new article starts as a draft.
            text = re.sub(r"^(primaryTechnology: .*)$", r"\1\ndraft: true", text, count=1, flags=re.M)
            path.write_text(text, encoding="utf-8")
        TOPICS_LOG.parent.mkdir(parents=True, exist_ok=True)
        with TOPICS_LOG.open("a", encoding="utf-8") as log:
            log.write(json.dumps({"date": today.isoformat(), "slug": frontmatter_field(text, "slug"),
                                  "title": frontmatter_field(text, "title"),
                                  "query": frontmatter_field(text, "primaryKeyphrase"), "model": args.model}) + "\n")
        print(f"Draft ready: {frontmatter_field(text, 'title')}\n  /admin/edit/?type=article&id={frontmatter_field(text, 'slug')}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
