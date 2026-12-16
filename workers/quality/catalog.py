"""The published catalog: gallery files (src/data/<slug>.json) and the overrides laid over them
(src/config/project-overrides.json). Every stage reads and writes projects through this module, so
file formats, override lookup and the hide/remove-with-redirect rules live in one place.

    cat = Catalog.load()
    for e in cat.entries():                   # one per gallery listing
        text = cat.text(e, "descriptionMd")   # the override if there is one, else the gallery's
        cat.set_text(e, "descriptionMd", new) # written where the shown text lives
    cat.remove({("react", "vercel/next.js")}, redirect_to=lambda e: "vercel/next.js")
    cat.save()
"""
from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass
from pathlib import Path
from typing import Callable, Iterable, Iterator

from . import paths

TEXT_FIELDS = ("desc", "long1", "long2", "descriptionMd", "seoTitle", "seoDescription")


def read_json(path: Path, default=None):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return default


@dataclass
class Entry:
    """One listing of a project in one gallery."""
    gallery: str
    project: dict

    @property
    def repo(self) -> str:
        return self.project["fullName"]

    @property
    def key(self) -> str:
        return self.project["fullName"].lower()

    @property
    def path(self) -> str:
        return f"/{self.gallery}/project/{self.project['slug']}/"


class Catalog:
    def __init__(self, galleries: dict[str, dict], overrides: dict, files: dict[str, Path],
                 data_dir: Path = paths.DATA, config_dir: Path = paths.CONFIG):
        self.galleries = galleries          # slug → gallery file content
        self.overrides = overrides          # repo key (any case) → fields
        self._files = files                 # slug → path
        self.overrides_file = config_dir / "project-overrides.json"
        self.hidden_file = config_dir / "hidden-projects.json"
        self.redirects_file = data_dir / "redirects.json"
        self._dirty: set[str] = set()       # gallery slugs, "overrides", "redirects", "hidden"
        self._redirects: dict | None = None
        self._hidden: list | None = None

    @classmethod
    def load(cls, data_dir: Path = paths.DATA, config_dir: Path = paths.CONFIG) -> "Catalog":
        """Galleries are the files named in domain-catalog.json (other JSON in src/data, such as
        redirects.json, is not a gallery)."""
        domains = read_json(config_dir / "domain-catalog.json")
        slugs = {d["slug"] for d in domains} if domains else None
        galleries, files = {}, {}
        for f in sorted(data_dir.glob("*.json")):
            if slugs is not None and f.stem not in slugs:
                continue
            d = read_json(f)
            if isinstance(d, dict) and isinstance(d.get("projects"), list):
                galleries[d.get("slug", f.stem)] = d
                files[d.get("slug", f.stem)] = f
        return cls(galleries, read_json(config_dir / "project-overrides.json", {}), files, data_dir, config_dir)

    # --- reading -------------------------------------------------------------------------------
    def entries(self) -> Iterator[Entry]:
        for slug, d in self.galleries.items():
            for p in d["projects"]:
                yield Entry(slug, p)

    def repos(self) -> dict[str, list[Entry]]:
        """Repo key → its listings, in gallery order."""
        out: dict[str, list[Entry]] = {}
        for e in self.entries():
            out.setdefault(e.key, []).append(e)
        return out

    def snapshot_id(self) -> str:
        """Identifies this generation of the catalog: a hash of every gallery file, the overrides
        and the hidden list as they are on disk. Two reports with the same id used the same data."""
        h = hashlib.sha256()
        for f in sorted(self._files.values()) + [self.overrides_file, self.hidden_file]:
            if f.exists():
                h.update(f.name.encode() + b"\0" + f.read_bytes())
        return h.hexdigest()[:12]

    def live(self) -> set[str]:
        return {e.key for e in self.entries()}

    def override(self, repo: str) -> dict:
        """A project's override entry. The editor keys them by the lowercased name, older entries
        by the name as written: both are looked up."""
        return self.overrides.get(repo.lower()) or self.overrides.get(repo) or {}

    def effective(self, e: Entry) -> dict:
        """The project as the site shows it: the gallery record with the override laid over it."""
        return {**e.project, **{k: v for k, v in self.override(e.repo).items() if not k.startswith("_")}}

    def text(self, e: Entry, field: str) -> str:
        ov = self.override(e.repo)
        return str(ov[field] if field in ov else e.project.get(field) or "")

    # --- writing -------------------------------------------------------------------------------
    def set_text(self, e: Entry, field: str, value: str) -> None:
        """Write a shown text. The site renders the gallery record; an overridden field is also
        kept in the override, which publish.py copies onto the record on every run. Both are
        written, so the change shows at the next build, not only after the next publish."""
        ov = self.override(e.repo)
        if field in ov and ov[field] != value:
            ov[field] = value
            self._dirty.add("overrides")
        if e.project.get(field) != value:
            e.project[field] = value
            self._dirty.add(e.gallery)

    def sync_overrides(self, fields=TEXT_FIELDS) -> int:
        """Copy overridden text onto the gallery records where they differ (what publish.py does on
        its next run). Returns the number of fields updated."""
        n = 0
        for e in self.entries():
            ov = self.override(e.repo)
            for f in fields:
                if f in ov and e.project.get(f) != ov[f]:
                    e.project[f] = ov[f]
                    self._dirty.add(e.gallery)
                    n += 1
        return n

    def set_field(self, e: Entry, field: str, value) -> None:
        if e.project.get(field) != value:
            e.project[field] = value
            self._dirty.add(e.gallery)

    @property
    def redirects(self) -> dict:
        if self._redirects is None:
            self._redirects = read_json(self.redirects_file, {})
        return self._redirects

    @property
    def hidden(self) -> list:
        if self._hidden is None:
            self._hidden = read_json(self.hidden_file, [])
        return self._hidden

    def remove(self, pairs: Iterable[tuple[str, str]], redirect_repo: Callable[[Entry], str] | None = None) -> int:
        """Take (gallery, repo key) listings off the site. Each old page gets a redirects.json entry
        naming a repo: the build sends the URL to that repo's live page, or answers 404 when it is on
        no gallery (src/lib/redirect-map.mjs). `redirect_repo` picks that repo (default: itself)."""
        pairs = {(g, r.lower()) for g, r in pairs}
        removed = 0
        for slug, d in self.galleries.items():
            keep = []
            for p in d["projects"]:
                e = Entry(slug, p)
                if (slug, e.key) in pairs:
                    target = (redirect_repo(e) if redirect_repo else e.key).lower()
                    self.redirects[e.path] = {"repo": target, "to": f"/{slug}/"}
                    removed += 1
                else:
                    keep.append(p)
            if len(keep) != len(d["projects"]):
                d["projects"] = keep
                self._dirty.add(slug)
        if removed:
            self._dirty.add("redirects")
        return removed

    def hide(self, repos: Iterable[str], redirect_repo: Callable[[Entry], str] | None = None) -> int:
        """Hide repos everywhere: on the hidden list (publish.py never brings them back) and off
        every gallery."""
        keys = {r.lower() for r in repos}
        new = sorted(keys - set(self.hidden))
        if new:
            self.hidden.extend(new)
            self._dirty.add("hidden")
        return self.remove({(e.gallery, e.key) for e in self.entries() if e.key in keys}, redirect_repo)

    @property
    def changed(self) -> list[str]:
        return sorted(self._dirty)

    def save(self) -> list[str]:
        """Write every changed file in its usual format; returns what was written."""
        written = []
        for name in sorted(self._dirty):
            if name == "overrides":
                self.overrides_file.write_text(json.dumps(self.overrides, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
                written.append(str(self.overrides_file))
            elif name == "redirects":
                self.redirects_file.write_text(json.dumps(self.redirects, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
                written.append(str(self.redirects_file))
            elif name == "hidden":
                self.hidden_file.write_text(json.dumps(sorted(set(self.hidden)), indent=1) + "\n", encoding="utf-8")  # as content_actions.save_list
                written.append(str(self.hidden_file))
            else:
                # 2-space indent, no final newline: the format publish.py and stamp-added-at.mjs write
                self._files[name].write_text(json.dumps(self.galleries[name], indent=2, ensure_ascii=False), encoding="utf-8")
                written.append(str(self._files[name]))
        self._dirty.clear()
        return written
