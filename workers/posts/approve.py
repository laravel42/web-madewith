"""List the blog drafts the nightly writer left, or approve some for publishing.

The nightly job reviews drafts automatically (review.py); this is for doing it by hand.

    workers/.venv/bin/python workers/posts/approve.py            # list drafts
    workers/.venv/bin/python workers/posts/approve.py <slug> ...  # publish them
    workers/.venv/bin/python workers/posts/approve.py --reject <slug> ...  # delete them

A draft is an article whose frontmatter has "draft: true". It lives in two
places: the writer's output (workers/posts/<CONTENT_OUTPUT_DIR>/articles, which
hydrate-blog copies over the site) and src/content/blog. Both copies are
changed, or hydrate-blog would put the old one back. Approved articles go live
with the next build and deploy.
"""
from __future__ import annotations

import os
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
_out = os.getenv("CONTENT_OUTPUT_DIR") or ""
if not _out:
    env = ROOT / ".env"
    if env.exists():
        m = re.search(r"^CONTENT_OUTPUT_DIR=(.+)$", env.read_text(encoding="utf-8"), re.M)
        _out = m.group(1).strip() if m else ""
OUT = Path(_out or "output")
FACTORY = (OUT if OUT.is_absolute() else ROOT / "workers" / "posts" / OUT) / "articles"
SITE = ROOT / "src" / "content" / "blog"
DRAFT_LINE = re.compile(r"^draft: true\n", re.M)


def frontmatter(text: str) -> str:
    m = re.match(r"^---\n(.*?)\n---\n", text, re.S)
    return m.group(1) if m else ""


def field(text: str, name: str) -> str:
    m = re.search(rf'^{name}: "?(.*?)"?$', frontmatter(text), re.M)
    return m.group(1) if m else ""


def drafts() -> dict[str, list[Path]]:
    found: dict[str, list[Path]] = {}
    for root in (FACTORY, SITE):
        for path in root.rglob("*.md") if root.is_dir() else []:
            text = path.read_text(encoding="utf-8")
            if DRAFT_LINE.search(frontmatter(text) + "\n"):
                found.setdefault(field(text, "slug"), []).append(path)
    return found


def main(argv: list[str]) -> int:
    found = drafts()
    reject = argv[:1] == ["--reject"]
    slugs = argv[1:] if reject else argv
    if not slugs:
        if not found:
            print("No drafts.")
        for slug, paths in sorted(found.items()):
            text = paths[0].read_text(encoding="utf-8")
            print(f"{field(text, 'date')}  {slug}\n            {field(text, 'title')}\n            {paths[-1].relative_to(ROOT)}")
        return 0
    missing = [s for s in slugs if s not in found]
    if missing:
        print(f"Not drafts: {', '.join(missing)}", file=sys.stderr)
        return 1
    for slug in slugs:
        for path in found[slug]:
            if reject:
                path.unlink()
            else:
                path.write_text(DRAFT_LINE.sub("", path.read_text(encoding="utf-8"), count=1), encoding="utf-8")
        print(f"{'rejected' if reject else 'approved'} {slug}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
