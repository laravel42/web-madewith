"""normalize.unique_slugs: a published project keeps its URL when a same-name repo arrives."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from madewith_scraper.normalize import unique_slugs  # noqa: E402


def proj(full, stars):
    owner, name = full.split("/")
    return {"fullName": full, "slug": name.lower(), "author": owner, "stars": stars}


def test_star_order_without_history():
    out = unique_slugs([proj("honojs/website", 900), proj("discordjs/website", 500)])
    assert [p["slug"] for p in out] == ["website", "website-discordjs"]


def test_published_slug_is_frozen():
    # /vue/project/website/ belonged to discordjs/website; honojs/website arrived with more stars.
    out = unique_slugs([proj("honojs/website", 900), proj("discordjs/website", 500)],
                       previous={"discordjs/website": "website"})
    assert {p["fullName"]: p["slug"] for p in out} == {"honojs/website": "website-honojs", "discordjs/website": "website"}


def test_frozen_slug_cannot_collide():
    out = unique_slugs([proj("a/x", 9), proj("b/x", 5)], previous={"a/x": "x", "b/x": "x"})
    assert sorted(p["slug"] for p in out) == ["x", "x-b"]


def test_relation_reads_both_evidence_formats():
    from madewith_scraper.normalize import gallery_relation
    assert gallery_relation({"_gallery_evidence": ["+100 depends on react (package.json)"]}) == "built"
    assert gallery_relation({"_gallery_evidence": [{"kind": "dependency", "strong": True, "score": 40}]}) == "built"
    assert gallery_relation({"_gallery_evidence": [{"kind": "topic", "strong": False}]}) == "listed"
    assert gallery_relation({"_gallery_evidence": [], "_built_elsewhere": True}) == "works"
