"""fix_license_claims.fix_text: sentences naming the wrong license are replaced, nothing else."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from fix_license_claims import fix_text  # noqa: E402


def test_wrong_license_sentence_is_replaced():
    text = "drawDB is a diagram editor. drawDB is open source under the MIT license."
    out, changed = fix_text(text, "drawDB", "AGPL-3.0")
    assert out == "drawDB is a diagram editor. drawDB is released under the AGPL-3.0 license."
    assert len(changed) == 1


def test_right_license_is_untouched():
    text = "drawDB is released under the AGPL-3.0 license."
    assert fix_text(text, "drawDB", "AGPL-3.0") == (text, [])


def test_bullet_is_rewritten_in_place():
    out, _ = fix_text("- **Open source** – released under CC0.", "x", "MIT")
    assert out == "- **License**: MIT."


def test_claim_dropped_when_no_license_is_detected():
    out, changed = fix_text("A tool.\nIt is released under the GPL license.", "x", "—")
    assert out == "A tool." and changed


def test_short_field_keeps_its_sentence():
    # LibreNMS summary: dropping the sentence would empty the summary; only the adjective goes.
    out, _ = fix_text("LibreNMS is a GPL-licensed, community-driven monitoring system.", "LibreNMS", "—", short=True)
    assert out == "LibreNMS is a community-driven monitoring system."


def test_custom_license_claims_are_left_alone():
    # WordPress/gutenberg: GitHub reports NOASSERTION, the project is GPL.
    text = "The Gutenberg project is released under the GPLv2 license."
    assert fix_text(text, "Gutenberg", "NOASSERTION") == (text, [])
