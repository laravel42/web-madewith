"""site.gate: only problems that are new since the last pass fail the deploy (offline)."""
import json
import tempfile
from pathlib import Path

import _setup  # noqa: F401
from quality.stages import base
from quality.stages.site import gate


def run_with(problems: set[str], tmp: Path, check: bool = True):
    gate.LAST_PASS, gate.EXCEPTIONS = tmp / "last.json", tmp / "exceptions.json"
    gate.current_problems = lambda ctx: set(problems)
    return gate.run(base.Context(options={"check": check}))


def test_first_run_records_the_baseline_and_old_problems_do_not_block():
    with tempfile.TemporaryDirectory() as t:
        tmp = Path(t)
        r = run_with({"prompt_leak|project:a/b:desc"}, tmp)
        assert r.ok and json.loads((tmp / "last.json").read_text())["problems"] == ["prompt_leak|project:a/b:desc"]
        assert run_with({"prompt_leak|project:a/b:desc"}, tmp).ok


def test_a_new_problem_fails_and_keeps_the_last_pass():
    with tempfile.TemporaryDirectory() as t:
        tmp = Path(t)
        run_with({"bad_link|article:x"}, tmp)
        r = run_with({"bad_link|article:x", "license_mismatch|project:c/d:descriptionMd"}, tmp)
        assert not r.ok and r.counts["new_license_mismatch"] == 1
        assert json.loads((tmp / "last.json").read_text())["problems"] == ["bad_link|article:x"]


def test_fixed_problems_and_documented_exceptions():
    with tempfile.TemporaryDirectory() as t:
        tmp = Path(t)
        run_with({"bad_link|article:x"}, tmp)
        (tmp / "exceptions.json").write_text(json.dumps([{"code": "bad_link", "record": "article:y", "reason": "test"}]))
        r = run_with({"bad_link|article:y"}, tmp)
        assert r.ok and r.counts["fixed_since_last_pass"] == 1
