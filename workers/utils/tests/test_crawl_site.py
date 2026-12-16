"""crawl_site: page facts and the site-wide checks (sitemap, canonicals, redirects, links, orphans)."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from crawl_site import SITE, analyse, parse_page  # noqa: E402


def page(path, canonical=None, links=(), robots=None, redirect=None, title="T", h1="H"):
    head = f'<title>{title}</title><meta name="description" content="d">'
    if canonical:
        head += f'<link rel="canonical" href="{canonical}">'
    if robots:
        head += f'<meta name="robots" content="{robots}">'
    if redirect:
        head += f'<meta http-equiv="refresh" content="0;url={redirect}">'
    body = f"<main><h1>{h1}</h1>" + "".join(f'<a href="{l}">x</a>' for l in links) + "<p>" + "text " * 120 + "</p></main>"
    return parse_page(path, f"<html><head>{head}</head><body>{body}</body></html>")


def test_parse_page_facts():
    d = page("/react/", canonical=f"{SITE}/react/", links=["/react/project/a/", "https://x.com/"], robots="noindex, follow")
    assert d["canonical"] == f"{SITE}/react/" and d["robots"] == "noindex, follow"
    assert d["links"] == ["/react/project/a/"] and d["h1"] == ["H"]


def test_nofollow_is_read_from_rel_only():
    # magento-seo, 2026-12-16: the card's data-desc said "noindex/nofollow rules".
    html = ('<main><a rel="nofollow" href="/x/?tag=a">t</a>'
            '<a href="/magento/project/magento-seo/" data-desc="adds noindex/nofollow rules">m</a></main>')
    d = parse_page("/magento/page/7/", html)
    assert d["links"] == ["/magento/project/magento-seo/"] and d["nofollowLinks"] == 1


def test_site_checks():
    pages = {p["path"]: p for p in [
        page("/", canonical=f"{SITE}/", links=["/a/", "/old/", "/missing/"]),
        page("/a/", canonical=f"{SITE}/a/"),
        page("/b/", canonical=f"{SITE}/b/"),                         # in the sitemap, linked from nowhere
        page("/old/", redirect="/older/"), page("/older/", redirect="/a/"),
        page("/dup/", canonical=f"{SITE}/a/"),
    ]}
    sitemap = [f"{SITE}/", f"{SITE}/a/", f"{SITE}/b/", f"{SITE}/old/", f"{SITE}/dup/"]
    r = analyse(pages, sitemap, set())
    c = r["counts"]
    assert c["sitemap_redirect"] == 1 and c["sitemap_non_canonical"] == 1
    assert c["redirect_chain"] == 1 and c["links_via_redirect"] == 1
    assert c["broken_link_targets"] == 1
    assert r["findings"]["orphan_indexable"] == ["/b/"]
