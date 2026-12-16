"""texts: mechanical repairs to published About texts, the problems rules.check finds that need no
model: links and images to a path inside the repository ("docs/setup.md", "./img/logo.svg", which
the site renders as "#") point at the file on GitHub; links to localhost (a reader's own machine)
become plain text; an unclosed code fence is closed."""
from __future__ import annotations

import re

from .. import rules
from .base import Context, Result

DESCRIPTION = "repo-relative links and unclosed code fences in About texts"
WRITES = True
MD_LINK = re.compile(r"(!?)\[([^\]]*)\]\(\s*([^)\s]+)([^)]*)\)")


def repair(md: str, repo_url: str) -> tuple[str, list[str]]:
    changes = []

    def fix(m):
        bang, label, href, rest = m.groups()
        if re.match(r"^https?://(localhost|127\.0\.0\.1)\b", href):
            changes.append(f"unlinked {href}")
            return label if not bang else ""
        if re.match(r"^(https?:|mailto:|/|#)", href) or not repo_url:
            return m.group(0)
        path = re.sub(r"^\./", "", href)
        if path.startswith("../") or not re.match(r"^[\w.@-][\w./@%+-]*$", path):
            changes.append(f"unlinked {href}")
            return label if not bang else ""
        url = f"{repo_url.rstrip('/')}/{'raw' if bang else 'blob'}/HEAD/{path}"
        changes.append(f"{href} → {url}")
        return f"{bang}[{label}]({url}{rest})"
    out = MD_LINK.sub(fix, md or "")
    if len(rules.FENCE.findall(out)) % 2:
        out = out.rstrip() + "\n```"
        changes.append("closed a code fence")
    return out, changes


def run(ctx: Context) -> Result:
    cat = ctx.catalog
    r = Result("texts")
    for e in cat.entries():
        text = cat.text(e, "descriptionMd")
        new, changes = repair(text, e.project.get("repoUrl") or "")
        if changes:
            cat.set_text(e, "descriptionMd", new)
            r.add("repaired", repo=e.repo, gallery=e.gallery, changes=changes[:10])
    r.summary = f"{r.counts.get('repaired', 0)} texts repaired"
    return r
