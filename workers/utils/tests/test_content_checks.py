"""content_checks: what a generated project text may not claim."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from content_checks import check, license_problems  # noqa: E402


def codes(*args, **kw):
    return [c for c, _ in check(*args, **kw)]


def test_license_other_than_repository():
    # drawDB, 2026-12-15: the About text said MIT for an AGPL-3.0 repository.
    assert codes("drawDB is open source under the MIT license.", license="AGPL-3.0") == ["license_mismatch"]
    assert codes("drawDB is released under the AGPL-3.0 license.", license="AGPL-3.0") == []


def test_license_claim_without_detected_license():
    assert license_problems("It is released under the GPL license.", "—")
    assert not license_problems("It is a GPL-free zone of ideas.", "—")  # no license verb: not a claim


def test_dependency_license_is_not_a_claim():
    assert codes("Built with Bootstrap CSS (Apache 2.0) for layout.", license="MIT") == []


def test_agpl_is_not_gpl():
    assert codes("Released under the AGPL-3.0 license.", license="AGPL-3.0") == []
    assert codes("Released under the LGPL-3.0 license.", license="LGPL-3.0") == []


def test_prompt_leak():
    assert "prompt_leak" in codes("As an AI language model, I cannot browse the repository.")
    assert "prompt_leak" not in codes("LiteLLM routes calls to any large language model provider.")


def test_install_command_checked_against_source():
    src = "Install with npm install drawdb-cli"
    assert "install_unverified" not in codes("Run `npm install drawdb-cli` to start.", source=src)
    assert "install_unverified" in codes("Run `npm install drawdb-pro` to start.", source=src)


def test_version_checked_against_source():
    assert "version_unverified" in codes("Version 5.2 adds plugins.", source="first release 4.0")
    assert "version_unverified" not in codes("Version 4.0 adds plugins.", source="first release 4.0")


def test_repeated_paragraph_and_markdown():
    para = "This paragraph explains the same thing twice, which a reader notices immediately and dislikes."
    assert "repeated_paragraph" in codes(f"{para}\n\n{para}")
    assert "broken_markdown" in codes("```js\nconst a = 1;\n")
    assert "bad_link" in codes("See [docs](javascript:alert(1)).")
    assert "bad_link" not in codes("See [docs](https://example.com/docs) and [home](/react/).")


def test_custom_license_is_not_checked():
    assert codes("Released under the GPLv2 license.", license="NOASSERTION") == []


def test_repair_relative_links_and_fences():
    from repair_texts import repair
    out, _ = repair("See [setup](docs/setup.md) and ![logo](./img/logo.svg).", "https://github.com/a/b")
    assert out == "See [setup](https://github.com/a/b/blob/HEAD/docs/setup.md) and ![logo](https://github.com/a/b/raw/HEAD/img/logo.svg)."
    # ``` inside inline code is not a fence (uiwjs/react-md-editor)
    text = "Supports code fences (`` ``` ``) and tables."
    assert repair(text, "https://github.com/a/b") == (text, [])
    assert "broken_markdown" not in codes(text)
