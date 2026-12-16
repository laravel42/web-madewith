"""quality.catalog: override-aware reads and writes, removals with redirects, file formats."""
import json
import tempfile
from pathlib import Path

import _setup  # noqa: F401
from quality.catalog import Catalog


def make(tmp: Path) -> Catalog:
    data, config = tmp / "data", tmp / "config"
    data.mkdir()
    config.mkdir()
    (config / "domain-catalog.json").write_text(json.dumps([{"slug": "react"}, {"slug": "vue"}]))
    projects = lambda *ps: {"slug": "x", "projects": [dict(p) for p in ps]}
    a = {"fullName": "Vercel/Next.js", "slug": "next-js", "desc": "old", "descriptionMd": "gallery text"}
    b = {"fullName": "a/b", "slug": "b", "desc": "b"}
    (data / "react.json").write_text(json.dumps({**projects(a, b), "slug": "react"}, indent=2))
    (data / "vue.json").write_text(json.dumps({**projects(a), "slug": "vue"}, indent=2))
    (data / "redirects.json").write_text("{}\n")  # not a gallery
    (config / "project-overrides.json").write_text(json.dumps({"vercel/next.js": {"descriptionMd": "override text"}}, indent=1) + "\n")
    (config / "hidden-projects.json").write_text("[]\n")
    return Catalog.load(data, config)


def test_reads_galleries_and_overrides_in_any_case():
    with tempfile.TemporaryDirectory() as t:
        cat = make(Path(t))
        assert set(cat.galleries) == {"react", "vue"}
        e = next(cat.entries())
        assert cat.text(e, "descriptionMd") == "override text"   # lowercase override key found
        assert cat.text(e, "desc") == "old"


def test_writes_where_the_shown_text_lives():
    with tempfile.TemporaryDirectory() as t:
        cat = make(Path(t))
        e = next(cat.entries())
        cat.set_text(e, "descriptionMd", "fixed")
        cat.set_text(e, "desc", "new")
        assert cat.changed == ["overrides", "react"]
        cat.save()
        again = Catalog.load(Path(t) / "data", Path(t) / "config")
        e2 = next(again.entries())
        assert again.text(e2, "descriptionMd") == "fixed" and again.text(e2, "desc") == "new"
        # The site renders the gallery record: an overridden field is written there too.
        assert e2.project["descriptionMd"] == "fixed"
        assert (Path(t) / "config" / "project-overrides.json").read_text().endswith("}\n")
        assert not (Path(t) / "data" / "react.json").read_text().endswith("\n")


def test_hide_removes_everywhere_and_records_redirects():
    with tempfile.TemporaryDirectory() as t:
        cat = make(Path(t))
        assert cat.hide(["vercel/next.js"], redirect_repo=lambda e: "meta/next") == 2
        cat.save()
        again = Catalog.load(Path(t) / "data", Path(t) / "config")
        assert again.live() == {"a/b"}
        red = json.loads((Path(t) / "data" / "redirects.json").read_text())
        assert red["/react/project/next-js/"] == {"repo": "meta/next", "to": "/react/"}
        assert json.loads((Path(t) / "config" / "hidden-projects.json").read_text()) == ["vercel/next.js"]


def test_sync_overrides_copies_overridden_text_onto_records():
    with tempfile.TemporaryDirectory() as t:
        cat = make(Path(t))
        # The override says "override text"; both gallery copies still have "gallery text".
        assert cat.sync_overrides() == 2
        assert all(e.project["descriptionMd"] == "override text" for e in cat.entries() if e.key == "vercel/next.js")
        assert cat.sync_overrides() == 0
