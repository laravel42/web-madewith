"""publish gates for new repos: license, traction/description, clone campaigns."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import publish  # noqa: E402


def repo(name, desc="A real tool that does something useful for developers", stars=100, lic="MIT", site=""):
    return {"full_name": name, "description": desc, "stargazers_count": stars, "homepage": site,
            "license": {"spdx_id": lic} if lic else None}


def test_new_repo_needs_a_license():
    assert publish.passes_new_bar(repo("a/b"))
    assert not publish.passes_new_bar(repo("a/b", lic=None))
    assert not publish.passes_new_bar(repo("a/b", lic="NOASSERTION"))


def test_new_repo_needs_traction_or_site():
    assert not publish.passes_new_bar(repo("a/b", stars=3))
    assert publish.passes_new_bar(repo("a/b", stars=3, site="https://b.dev"))


def test_clone_campaign_is_blocked_but_live_repos_stay():
    spam = "Manus AI autonomous agent clone that writes and executes code for you"
    repos = [repo(f"owner{i}/ai--manus", desc=spam) for i in range(6)] + [repo("x/tool")]
    clones = publish.clone_descriptions(repos)
    kept = publish._gate_new(repos, live={"owner0/ai--manus"}, clones=clones)
    names = {r["full_name"] for r in kept}
    assert "x/tool" in names and "owner0/ai--manus" in names and "owner1/ai--manus" not in names
