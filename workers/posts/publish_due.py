"""Publish scheduled blog articles once their time comes: build and deploy the site.

    workers/.venv/bin/python workers/posts/publish_due.py            # build + deploy if something is due
    workers/.venv/bin/python workers/posts/publish_due.py --check    # only say what is due

Run every 15 minutes by the madewith-publish systemd user timer
(workers/systemd/madewith-publish.timer). An article is due when the editor
approved it (no "draft: true"), its publishAt has passed, and the site has not
published it yet: its /blog/<slug>/ is missing from src/config/published-content.json,
the ledger every build updates. A production build leaves out articles whose
publishAt is still ahead (src/lib/blog.ts), so the build this runs is what makes
them live.

The run is recorded like an admin job (workers/logs/jobs/index.jsonl and a log
file), so it shows in the admin's Jobs page and Home activity.
"""
from __future__ import annotations

import argparse
import fcntl
import json
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from approve import DRAFT_LINE, LEDGER, ROOT, SITE, field, frontmatter, live_paths, publish_at  # noqa: E402

JOBS = ROOT / "workers" / "logs" / "jobs"
LOCK = ROOT / "workers" / "logs" / "publish-due.lock"
COMMAND = "bun run build && bun run seo:crawl && bun run deploy:s3 --delete"


def due() -> list[tuple[str, str, datetime]]:
    """(slug, title, publishAt) of approved, due articles the site does not have yet."""
    live = live_paths()
    now = datetime.now().astimezone()
    out = []
    for path in sorted(SITE.rglob("*.md")):
        text = path.read_text(encoding="utf-8")
        when = publish_at(text)
        slug = field(text, "slug")
        if not when or not slug or DRAFT_LINE.search(frontmatter(text) + "\n"):
            continue
        if when <= now and f"/blog/{slug}/" not in live:
            out.append((slug, field(text, "title"), when))
    return out


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--check", action="store_true", help="list due articles, change nothing")
    args = ap.parse_args()

    ready = due()
    if not ready:
        print("Nothing due.")
        return 0
    for slug, title, when in ready:
        print(f"due  {when.isoformat(timespec='minutes')}  {slug}  {title}")
    if args.check:
        return 0

    LOCK.parent.mkdir(parents=True, exist_ok=True)
    with LOCK.open("w") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            print("Another publish is running; trying again on the next tick.")
            return 0
        # Recorded like an admin job, so the admin shows it with its log.
        JOBS.mkdir(parents=True, exist_ok=True)
        unit = f"madewith-job-scheduled-publish-{int(time.time() * 1000)}"
        log = JOBS / f"{unit}.log"
        label = "Publish scheduled articles: " + ", ".join(s for s, _, _ in ready)
        with (JOBS / "index.jsonl").open("a", encoding="utf-8") as index:
            index.write(json.dumps({"unit": unit, "job": "scheduled-publish", "label": label, "command": COMMAND,
                                    "started": datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")}) + "\n")
        with log.open("w", encoding="utf-8") as out:
            out.write(f"$ {COMMAND}\n" + "".join(f"due: {s} ({w.isoformat(timespec='minutes')})\n" for s, _, w in ready))
            out.flush()
            code = subprocess.run(["bash", "-lc", COMMAND], cwd=ROOT, stdout=out, stderr=subprocess.STDOUT).returncode
            out.write(f"[job finished: exit {code}]\n")
    print(f"build and deploy exited {code}; log: {log.relative_to(ROOT)}")
    return code


if __name__ == "__main__":
    sys.exit(main())
