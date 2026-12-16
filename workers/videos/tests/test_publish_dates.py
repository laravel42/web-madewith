"""publish_videos: dates are written in UTC, and a file whose dates only differ in time-zone
format counts as unchanged (no rewrite, no new scrapedAt)."""
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from publish_videos import same_videos, utc_iso  # noqa: E402


def test_dates_are_written_in_utc():
    local = datetime(2024, 7, 23, 5, 17, 21, tzinfo=timezone(timedelta(hours=-6)))
    assert utc_iso(local) == "2024-07-23T11:17:21+00:00"
    assert utc_iso(None) is None


def test_same_moment_in_another_format_is_unchanged():
    old = [{"id": "a", "publishedAt": "2024-07-23T05:17:21-06:00", "discoveredAt": None, "views": 5}]
    new = [{"id": "a", "publishedAt": "2024-07-23T11:17:21+00:00", "discoveredAt": None, "views": 5}]
    assert same_videos(old, new)
    assert not same_videos(old, [{**new[0], "views": 6}])
    assert not same_videos(old, [{**new[0], "publishedAt": "2024-07-23T11:17:22+00:00"}])
    assert not same_videos(None, new)
