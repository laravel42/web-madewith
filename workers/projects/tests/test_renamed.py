"""normalise: a repository renamed or transferred after import is shown under its current name,
while fullName (the record's key) and the slug stay the same, so its page URL does not change."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from madewith_scraper.normalize import normalise  # noqa: E402

RAW = {"name": "google-map-react", "full_name": "google-map-react/google-map-react", "description": "Maps",
       "stargazers_count": 6400, "owner": {"login": "google-map-react", "avatar_url": ""},
       "html_url": "https://github.com/google-map-react/google-map-react", "topics": [], "language": "JavaScript"}


def test_current_name_is_shown_and_the_key_kept():
    p = normalise({**RAW, "_github_name": "GoogleMapReact/google-map-react"})
    assert (p["author"], p["name"], p["repoUrl"]) == ("GoogleMapReact", "google-map-react", "https://github.com/GoogleMapReact/google-map-react")
    assert p["fullName"] == "google-map-react/google-map-react" and p["slug"] == "google-map-react"


def test_unrenamed_repo_unchanged():
    p = normalise(RAW)
    assert (p["author"], p["repoUrl"]) == ("google-map-react", "https://github.com/google-map-react/google-map-react")
