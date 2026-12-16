"""site.search URL grouping, the Insights license families and the catalog snapshot id (offline)."""
import tempfile
from pathlib import Path

import _setup  # noqa: F401
from insights.licenses import license_group
from quality.search_console import BRAND, gallery_of, page_type, totals
from test_catalog import make

G = {"react", "vue"}


def test_page_types_follow_the_route_table():
    u = "https://madewithwhat.net"
    assert page_type(u + "/") == "home"
    assert page_type(u + "/react/", G) == "gallery"
    assert page_type(u + "/react/project/next-js/", G) == "project"
    assert page_type(u + "/react/page/2/", G) == "gallery-page"
    assert page_type(u + "/react/categories/", G) == "gallery-categories"
    assert page_type(u + "/react/ui-kits/", G) == "category"
    assert page_type(u + "/react/?tag=hooks", G) == "query-url"
    assert page_type(u + "/blog/", G) == "blog-index"
    assert page_type(u + "/blog/rss/", G) == "blog-rss"
    assert page_type(u + "/blog/astro-vs-laravel/", G) == "article"
    assert page_type(u + "/video/x/", G) == "video"
    assert page_type(u + "/author/someone/", G) == "old-author"
    assert page_type(u + "/insights/open-source-licenses/", G) == "utility"
    assert page_type(u + "/gone-gallery/project/x/", G) == "unknown-gallery"
    assert gallery_of(u + "/react/project/next-js/") == "react" and gallery_of(u + "/blog/x/") is None


def test_brand_and_totals():
    assert BRAND.search("madewithwhat react") and BRAND.search("made with what") and not BRAND.search("made with react")
    t = totals([{"clicks": 1, "impressions": 100, "position": 10.0}, {"clicks": 0, "impressions": 300, "position": 50.0}])
    assert t == {"clicks": 1, "impressions": 400, "ctr": 0.25, "position": 40.0}


def test_license_families():
    assert license_group("MIT") == "permissive"
    assert license_group("Apache-2.0") == "permissive"
    assert license_group("GPL-3.0") == "strong copyleft"
    assert license_group("AGPL-3.0") == "strong copyleft"
    assert license_group("LGPL-2.1") == "weak copyleft"
    assert license_group("MPL-2.0") == "weak copyleft"
    assert license_group("CC-BY-4.0").startswith("other")
    assert license_group("NOASSERTION").startswith("custom")
    assert license_group("—") == "no license file"


def test_snapshot_id_changes_with_the_data():
    with tempfile.TemporaryDirectory() as t:
        cat = make(Path(t))
        first = cat.snapshot_id()
        assert len(first) == 12 and first == cat.snapshot_id()
        e = next(cat.entries())
        cat.set_field(e, "stars", 5)
        cat.save()
        assert cat.snapshot_id() != first
