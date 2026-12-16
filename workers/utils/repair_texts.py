#!/usr/bin/env python3
"""
Mechanical repairs to published project texts, the problems content_checks finds that need no
model:

  - links and images to a path inside the repository ("docs/setup.md", "./public/logo.svg") point
    at the file on GitHub instead (the site rendered them as "#")
  - an unclosed code fence is closed at the end of the text

Texts set by hand or by a rewrite are fixed in src/config/project-overrides.json, the rest in the
gallery files.

    python3 workers/utils/repair_texts.py --dry-run
    python3 workers/utils/repair_texts.py
"""
from __future__ import annotations

import glob
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OVERRIDES = ROOT / "src" / "config" / "project-overrides.json"
FIELDS = ("descriptionMd",)
LINK = re.compile(r"(!?)\[([^\]]*)\]\(\s*([^)\s]+)([^)]*)\)")


def repair(md: str, repo_url: str) -> tuple[str, list[str]]:
    changes = []

    def fix(m):
        bang, label, href, rest = m.groups()
        if re.match(r"^(https?:|mailto:|/|#)", href) or not repo_url:
            return m.group(0)
        path = re.sub(r"^\./", "", href)
        if path.startswith("../") or not re.match(r"^[\w.@-][\w./@%+-]*$", path):
            changes.append(f"unlinked {href}")
            return label if not bang else ""
        url = f"{repo_url.rstrip('/')}/{'raw' if bang else 'blob'}/HEAD/{path}"
        changes.append(f"{href} → {url}")
        return f"{bang}[{label}]({url}{rest})"
    out = LINK.sub(fix, md or "")
    if len(re.findall(r"^\s*```", out, re.M)) % 2:  # fences open a line; ``` inside inline code does not count
        out = out.rstrip() + "\n```"
        changes.append("closed a code fence")
    return out, changes


def main() -> int:
    dry = "--dry-run" in sys.argv
    overrides = json.loads(OVERRIDES.read_text())
    ov_for = lambda fn: overrides.get(fn.lower()) or overrides.get(fn) or {}
    n, files = 0, set()
    galleries = {}
    for f in sorted(glob.glob(str(ROOT / "src" / "data" / "*.json"))):
        try:
            d = json.loads(Path(f).read_text())
        except (OSError, json.JSONDecodeError):
            continue
        if not isinstance(d, dict) or "projects" not in d:
            continue
        galleries[f] = d
        for p in d["projects"]:
            for k in FIELDS:
                ov = ov_for(p["fullName"])
                target = ov if k in ov else p
                new, changes = repair(target.get(k) or "", p.get("repoUrl") or "")
                if changes:
                    n += 1
                    print(f"{p['fullName']} [{k}]: {'; '.join(changes)[:200]}")
                    target[k] = new
                    files.add(str(OVERRIDES) if target is ov else f)
    print(f"{n} texts repaired in {len(files)} files{' (dry run)' if dry else ''}")
    if not dry:
        for f in files:
            if f == str(OVERRIDES):
                OVERRIDES.write_text(json.dumps(overrides, indent=1, ensure_ascii=False) + "\n")
            else:
                Path(f).write_text(json.dumps(galleries[f], indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
