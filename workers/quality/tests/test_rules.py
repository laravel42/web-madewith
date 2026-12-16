"""quality.rules: what generated project text may claim, and how wrong license claims are fixed."""
import _setup  # noqa: F401
from quality.rules import check, fix_license_sentences, license_kind


def codes(*args, **kw):
    return [c for c, _ in check(*args, **kw)]


def test_license_kinds():
    assert license_kind("AGPL-3.0") == "spdx"
    assert license_kind("NOASSERTION") == "custom"
    assert license_kind("—") == license_kind(None) == "none"


def test_license_other_than_repository():
    # drawDB, 2026-12-15: the About text said MIT for an AGPL-3.0 repository.
    assert codes("drawDB is open source under the MIT license.", license="AGPL-3.0") == ["license_mismatch"]
    assert codes("drawDB is released under the AGPL-3.0 license.", license="AGPL-3.0") == []


def test_claims_that_are_not_checked():
    assert codes("Built with Bootstrap CSS (Apache 2.0) for layout.", license="MIT") == []  # a dependency's
    assert codes("Released under the AGPL-3.0 license.", license="AGPL-3.0") == []          # AGPL is not GPL
    assert codes("Released under the GPLv2 license.", license="NOASSERTION") == []          # custom: unknowable
    assert codes("It is released under the GPL license.", license="—") == ["license_mismatch"]


def test_prompt_leak():
    assert "prompt_leak" in codes("As an AI language model, I cannot browse the repository.")
    assert "prompt_leak" not in codes("LiteLLM routes calls to any large language model provider.")


def test_install_and_versions_against_source():
    src = "Install with npm install drawdb-cli. First release 4.0"
    assert "install_unverified" not in codes("Run `npm install drawdb-cli`.", source=src)
    assert "install_unverified" in codes("Run `npm install drawdb-pro`.", source=src)
    assert "version_unverified" in codes("Version 5.2 adds plugins.", source=src)
    assert "version_unverified" not in codes("Version 4.0 adds plugins.", source=src)


def test_structure_checks():
    para = "This paragraph explains the same thing twice, which a reader notices immediately and dislikes."
    assert "repeated_paragraph" in codes(f"{para}\n\n{para}")
    assert "broken_markdown" in codes("```js\nconst a = 1;\n")
    assert "broken_markdown" not in codes("Supports code fences (`` ``` ``) and tables.")
    assert "broken_markdown" not in codes("Call `Urls['admin:login']()` from JavaScript.")  # code, not a link
    assert "bad_link" in codes("See [docs](javascript:alert(1)).")
    assert "bad_link" not in codes("See [docs](https://example.com/docs) and [home](/react/).")


def test_fix_replaces_only_the_wrong_sentence():
    # The splitter must not need a capital letter: "…editor. drawDB is…" is two sentences.
    out, changed = fix_license_sentences("drawDB is a diagram editor. drawDB is open source under the MIT license.", "drawDB", "AGPL-3.0")
    assert out == "drawDB is a diagram editor. drawDB is released under the AGPL-3.0 license." and len(changed) == 1
    assert fix_license_sentences("drawDB is released under the AGPL-3.0 license.", "drawDB", "AGPL-3.0")[1] == []


def test_fix_bullets_none_custom_and_short_fields():
    assert fix_license_sentences("- **Open source** – released under CC0.", "x", "MIT")[0] == "- **License**: MIT."
    assert fix_license_sentences("A tool.\nIt is released under the GPL license.", "x", "—")[0] == "A tool."
    gutenberg = "The Gutenberg project is released under the GPLv2 license."
    assert fix_license_sentences(gutenberg, "Gutenberg", "NOASSERTION") == (gutenberg, [])
    out, _ = fix_license_sentences("LibreNMS is a GPL-licensed, community-driven monitoring system.", "LibreNMS", "—", short=True)
    assert out == "LibreNMS is a community-driven monitoring system."


def _filler(n: int) -> str:
    return " ".join(f"word{i % 97} alpha{i % 89}" for i in range(n))


def test_stuffing_ignores_the_subject_code_and_tables():
    # The subject (name parts, topics, technology) may dominate: an icon library says "icon".
    text = ("Icons everywhere. " + "icon " * 40 + _filler(200))
    assert not [p for p in check(text, name="angular-fontawesome", subject=["icon"]) if p[0] == "keyword_stuffing"]
    assert [p for p in check(text, name="other") if p[0] == "keyword_stuffing"]
    # Identifiers in code and repeated table cells are not prose.
    code = "```php\n" + "Str::of('x');\n" * 40 + "```\n\n" + _filler(200)
    table = "| a | Compatible |\n|---|---|\n" + "| x | Compatible |\n" * 40 + "\n" + _filler(200)
    for t in (code, table):
        assert not [p for p in check(t, name="x") if p[0] == "keyword_stuffing"]


def test_repeated_code_samples_are_not_repeated_paragraphs():
    block = "```python\nclass Product(DbModel):\n    name: str\n    price: float\n    is_available: bool\n```"
    text = f"Async example:\n\n{block}\n\nSync example:\n\n{block}"
    assert not [p for p in check(text) if p[0] == "repeated_paragraph"]
