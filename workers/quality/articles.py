"""Blog articles: src/content/blog/<yyyy>/<mm>/<dd>/<slug>.md, YAML front matter and a Markdown
body. Stages read the front matter as simple `key: value` fields and change only the body, so the
front matter is written back exactly as it was.

    for a in load():
        a.body = fixed
    a.save()
"""
from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path

from . import paths

FRONT = re.compile(r"\A---\n(.*?)\n---\n?", re.S)


@dataclass
class Article:
    path: Path
    front: str
    body: str
    original_body: str

    def field(self, name: str) -> str:
        m = re.search(rf'^{re.escape(name)}:\s*"?(.*?)"?\s*$', self.front, re.M)
        return m.group(1).strip() if m else ""

    @property
    def slug(self) -> str:
        return self.field("slug") or self.path.stem

    @property
    def live(self) -> bool:
        """Published: not a draft, and its publishAt (if any) has passed (src/lib/blog.ts)."""
        if self.field("draft") == "true":
            return False
        at = self.field("publishAt")
        try:
            return not at or datetime.fromisoformat(at.replace("Z", "+00:00")) <= datetime.now(timezone.utc)
        except ValueError:
            return True

    @property
    def changed(self) -> bool:
        return self.body != self.original_body

    def save(self) -> None:
        self.path.write_text(f"---\n{self.front}\n---\n{self.body}", encoding="utf-8")
        self.original_body = self.body


def load(folder: Path = paths.BLOG) -> list[Article]:
    out = []
    for f in sorted(folder.rglob("*.md")):
        text = f.read_text(encoding="utf-8")
        m = FRONT.match(text)
        front, body = (m.group(1), text[m.end():]) if m else ("", text)
        out.append(Article(f, front, body, body))
    return out
