"""Approve blog drafts and schedule when they go live; list drafts and scheduled articles.

Articles are only written when the editor asks (the admin's "Write an article") and
only published when the editor approves them here (or from the admin):

    workers/.venv/bin/python workers/posts/approve.py                       # list drafts and scheduled articles
    workers/.venv/bin/python workers/posts/approve.py <slug> --at <time>    # approve, publish at that time
    workers/.venv/bin/python workers/posts/approve.py <slug>                # approve, publish now
    workers/.venv/bin/python workers/posts/approve.py --unschedule <slug>   # back to drafts (not live yet)
    workers/.venv/bin/python workers/posts/approve.py --reject <slug> ...   # delete drafts

<time> is ISO 8601 with an offset, e.g. 2026-12-10T09:00:00+01:00.

A draft has "draft: true" in its frontmatter. Approving removes that line and sets
publishAt to the chosen time, and date/updated to its day. A production build leaves
out articles whose publishAt is still ahead (src/lib/blog.ts); publish_due.py, run
every 15 minutes by the madewith-publish timer, builds and deploys once one is due.

An article lives in two places: the writer's output (workers/posts/<CONTENT_OUTPUT_DIR>/
articles, which hydrate-blog copies over the site) and src/content/blog. Both copies
are changed, or hydrate-blog would put the old one back.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
from datetime import datetime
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


PUBLISH_AT = re.compile(r'^publishAt: .*\n', re.M)


def publish_at(text: str) -> datetime | None:
    raw = field(text, "publishAt")
    try:
        when = datetime.fromisoformat(raw.replace("Z", "+00:00")) if raw else None
    except ValueError:
        return None
    return when if when is None or when.tzinfo else when.astimezone()


def articles() -> dict[str, list[Path]]:
    """Every article (site copy last), by slug."""
    found: dict[str, list[Path]] = {}
    for root in (FACTORY, SITE):
        for path in root.rglob("*.md") if root.is_dir() else []:
            found.setdefault(field(path.read_text(encoding="utf-8"), "slug"), []).append(path)
    return found


LEDGER = ROOT / "src" / "config" / "published-content.json"


def live_paths() -> set[str]:
    """Pages the last build published (the ledger every build updates)."""
    try:
        return set(json.loads(LEDGER.read_text(encoding="utf-8")))
    except (OSError, json.JSONDecodeError):
        return set()


def scheduled() -> dict[str, list[Path]]:
    """Approved articles with a publishAt that are not live yet: still ahead, or due and waiting for the deploy."""
    now = datetime.now().astimezone()
    live = live_paths()
    out = {}
    for slug, paths in articles().items():
        text = paths[-1].read_text(encoding="utf-8")
        when = publish_at(text)
        if when and not DRAFT_LINE.search(frontmatter(text) + "\n") and (when > now or f"/blog/{slug}/" not in live):
            out[slug] = paths
    return out


def set_front(text: str, key: str, value: str, after: str = "date") -> str:
    """Set `key: "value"` in the frontmatter, after `after` when it is new."""
    head = frontmatter(text)
    line = f'{key}: "{value}"'
    if re.search(rf"^{key}: .*$", head, re.M):
        new_head = re.sub(rf"^{key}: .*$", line, head, count=1, flags=re.M)
    elif re.search(rf"^{after}: .*$", head, re.M):
        new_head = re.sub(rf"^({after}: .*)$", lambda m: m.group(1) + "\n" + line, head, count=1, flags=re.M)
    else:
        new_head = head + "\n" + line
    return text.replace(head, new_head, 1)


def approve(path: Path, when: datetime) -> None:
    text = DRAFT_LINE.sub("", path.read_text(encoding="utf-8"), count=1)
    day = when.date().isoformat()
    text = set_front(text, "date", day, after="slug")
    text = set_front(text, "updated", day, after="date")
    text = set_front(text, "publishAt", when.isoformat(timespec="minutes"), after="updated")
    path.write_text(text, encoding="utf-8")


def unschedule(path: Path) -> None:
    text = PUBLISH_AT.sub("", path.read_text(encoding="utf-8"), count=1)
    text = re.sub(r"^(primaryTechnology: .*)$", r"\1\ndraft: true", text, count=1, flags=re.M)
    path.write_text(text, encoding="utf-8")


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("slugs", nargs="*")
    ap.add_argument("--at", help="publish time, ISO 8601 with offset (default: now)")
    ap.add_argument("--reject", action="store_true", help="delete these drafts")
    ap.add_argument("--unschedule", action="store_true", help="send scheduled articles back to the drafts")
    ap.add_argument("--force", action="store_true", help="approve even when the draft duplicates a published article")
    args = ap.parse_args(argv)

    found = drafts()
    if not args.slugs:
        if not found:
            print("No drafts.")
        for slug, paths in sorted(found.items()):
            text = paths[0].read_text(encoding="utf-8")
            print(f"draft      {slug}\n           {field(text, 'title')}\n           {paths[-1].relative_to(ROOT)}")
        for slug, paths in sorted(scheduled().items()):
            text = paths[-1].read_text(encoding="utf-8")
            print(f"scheduled  {slug}  {field(text, 'publishAt')}\n           {field(text, 'title')}")
        return 0

    if args.unschedule:
        waiting = scheduled()
        missing = [s for s in args.slugs if s not in waiting]
        if missing:
            print(f"Not scheduled (a draft, or already live): {', '.join(missing)}", file=sys.stderr)
            return 1
        for slug in args.slugs:
            for path in waiting[slug]:
                unschedule(path)
            print(f"unscheduled {slug}: back to the drafts")
        return 0

    if not args.reject:
        # A scheduled article can be approved again for a new time (rescheduling).
        found = {**scheduled(), **found}
    missing = [s for s in args.slugs if s not in found]
    if missing:
        print(f"Not {'drafts' if args.reject else 'drafts or scheduled'}: {', '.join(missing)}", file=sys.stderr)
        return 1
    if args.reject:
        for slug in args.slugs:
            for path in found[slug]:
                path.unlink()
            print(f"rejected {slug}")
        return 0
    try:
        when = datetime.fromisoformat(args.at.replace("Z", "+00:00")) if args.at else datetime.now().astimezone()
    except ValueError:
        print(f"--at must be ISO 8601, e.g. 2026-12-10T09:00:00+01:00 (got {args.at!r})", file=sys.stderr)
        return 1
    if when.tzinfo is None:
        when = when.astimezone()
    # The same topic twice splits search traffic between two pages (the Twenty CRM guide was
    # written four times): a draft that duplicates a published article is held unless --force.
    if not args.force:
        from review import published_articles, rule_problems
        published = published_articles()
        dupes = []
        for slug in args.slugs:
            text = found[slug][-1].read_text(encoding="utf-8")
            dupes += [f"{slug}: {p}" for p in rule_problems(text, published) if p.startswith("duplicates")]
        if dupes:
            print("Not approved: " + "; ".join(dupes) + ". Update the published article instead, or pass --force.",
                  file=sys.stderr)
            return 1
    for slug in args.slugs:
        for path in found[slug]:
            approve(path, when)
        live = "now" if when <= datetime.now().astimezone() else f"at {when.isoformat(timespec='minutes')}"
        print(f"approved {slug}: goes live {live}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
