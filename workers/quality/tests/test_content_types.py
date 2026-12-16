"""Articles and videos data access, and how pipelines expand."""
import json
import tempfile
from pathlib import Path

import _setup  # noqa: F401
from quality import articles
from quality.stages import PIPELINES, STAGES, expand
from quality.videos import Transcript


def test_article_round_trip_and_state():
    with tempfile.TemporaryDirectory() as t:
        f = Path(t) / "2026" / "12" / "01" / "a.md"
        f.parent.mkdir(parents=True)
        text = '---\ntitle: "A guide"\nslug: "a-guide"\ndraft: true\n---\n\n# Body\n'
        f.write_text(text)
        (a,) = articles.load(Path(t))
        assert a.slug == "a-guide" and a.field("title") == "A guide" and not a.live
        a.body = a.body.replace("Body", "Text")
        assert a.changed
        a.save()
        assert f.read_text() == text.replace("Body", "Text")


def test_transcript_keeps_its_format():
    with tempfile.TemporaryDirectory() as t:
        f = Path(t) / "x.json"
        data = {"videoId": "x", "summary": "Ünïcode ## text"}
        f.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n")
        tr = Transcript(f, json.loads(f.read_text()), f.read_text())
        assert not tr.changed
        tr.data["summary"] = "changed"
        tr.save()
        assert f.read_text().endswith("}\n") and "changed" in f.read_text()


def test_pipelines_expand_to_known_stages():
    nightly = expand(["nightly"])
    assert nightly[0] == "projects.moderation" and nightly[-1] == "videos.report"
    assert all(s in STAGES for p in PIPELINES for s in expand([p]))
