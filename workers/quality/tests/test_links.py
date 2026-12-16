"""quality.stages.links: what happens to a site link in a generated text."""
import _setup  # noqa: F401
from quality.stages.links import Linker


def linker():
    lk = Linker.__new__(Linker)  # without the bun redirect map and the catalog
    lk.redirects = {"/express/project/next-js/": "/react/project/next-js/"}
    lk.projects = {"/react/project/next-js/", "/react/project/b/"}
    lk.galleries = {"php": "php", "react": "react"}
    lk.gallery_roots = {"/php/", "/react/"}
    return lk


def test_link_decisions():
    lk, changes = linker(), []
    text = ("[Next](/express/project/next-js/) [B](/react/project/b/) [Gone](/fiber/project/artalk/) "
            "[PHP](/technologies/php) [Site](https://madewithwhat.net/react/project/b/)")
    out = lk.fix(text, changes)
    assert out == ("[Next](/react/project/next-js/) [B](/react/project/b/) Gone "
                   "[PHP](/php/) [Site](https://madewithwhat.net/react/project/b/)")
    assert len(changes) == 3
