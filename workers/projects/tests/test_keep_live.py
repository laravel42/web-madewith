"""Projects already on the site keep their page; the filters only decide what is added."""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from madewith_scraper.normalize import filter_repos  # noqa: E402

DOMAIN = {"slug": "astro", "scrape": {"minStars": 30}}


def repo(name: str, stars: int = 100, **extra) -> dict:
    return {"full_name": name, "stargazers_count": stars, "description": "x", **extra}


def names(repos: list[dict]) -> set[str]:
    return {r["full_name"] for r in repos}


def test_new_repos_still_need_to_pass():
    kept = filter_repos(DOMAIN, [repo("a/archived", archived=True), repo("a/few", stars=29), repo("a/fork", fork=True)])
    assert kept == []


def test_live_repos_survive_archiving_and_falling_stars():
    repos = [repo("A/Archived", archived=True), repo("a/few", stars=29), repo("a/new-small", stars=5), repo("a/ok")]
    kept = filter_repos(DOMAIN, repos, live={"a/archived", "a/few"})
    assert names(kept) == {"A/Archived", "a/few", "a/ok"}


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("PASS", name)
