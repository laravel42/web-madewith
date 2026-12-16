"""licenses: the repository's license on GitHub is the truth.

1. Refresh (`--refresh new` by default: repos not looked up yet; `all`; `none`): each repo's
   license from GitHub, cached in workers/logs/quality/licenses-github.json. A changed license is
   written to the gallery files: an SPDX id, NOASSERTION (a license file GitHub cannot identify)
   or "—" (no license file).
2. Claims: every sentence of a shown text that states another license is replaced by one naming
   the right license, or dropped when the repo has no license file (rules.fix_license_sentences).
   Claims about a custom (NOASSERTION) license are left alone: they cannot be checked.
"""
from __future__ import annotations

import json

from ... import github, paths, rules
from ...catalog import TEXT_FIELDS
from ..base import Context, Result

DESCRIPTION = "licenses from GitHub, and text claims that contradict them"
WRITES = True
CACHE = paths.LOGS / "licenses-github.json"
LEGACY_CACHE = paths.WORKERS / "logs" / "seo" / "licenses-upstream.json"


def load_cache() -> dict:
    for f in (CACHE, LEGACY_CACHE):
        if f.exists():
            return json.loads(f.read_text())
    return {}


def stored(spdx: str | None) -> str:
    """How the site stores a GitHub answer: None (no license file) is "—"."""
    return spdx or "—"


def run(ctx: Context) -> Result:
    cat = ctx.catalog
    r = Result("projects.licenses")
    repos = cat.repos()
    cache = load_cache()
    mode = ctx.options.get("refresh") or "new"
    names = [v[0].repo for k, v in repos.items() if mode == "all" or (mode == "new" and v[0].repo not in cache)]
    if ctx.limit:
        names = names[:ctx.limit]
    if names and mode != "none":
        ctx.log(f"looking up {len(names)} licenses on GitHub")
        found = github.lookup(names, "licenseInfo { spdxId }",
                              progress=lambda i, n: ctx.log(f"{i}/{n}") if i % 5000 == 0 else None)
        for n, v in found.items():
            if v is not None:  # a repo that is gone or renamed stays unknown
                cache[n] = (v.get("licenseInfo") or {}).get("spdxId")
        CACHE.parent.mkdir(parents=True, exist_ok=True)
        CACHE.write_text(json.dumps(cache, indent=1))

    for key, entries in repos.items():
        repo = entries[0].repo
        if repo in cache:
            new = stored(cache[repo])
            old = cat.effective(entries[0]).get("license") or "—"
            if new != old and not (rules.license_kind(new) == rules.license_kind(old) == "none"):
                r.add("license_changed", repo=repo, was=old, now=new)
                for e in entries:
                    cat.set_field(e, "license", new)
        spdx = cat.effective(entries[0]).get("license")
        name = cat.effective(entries[0]).get("name") or repo
        for e in entries:
            for field in TEXT_FIELDS:
                text = cat.text(e, field)
                new_text, changed = rules.fix_license_sentences(text, name, spdx, short=field != "descriptionMd")
                if changed:  # an override shared by several listings is fixed (and counted) once
                    cat.set_text(e, field, new_text)
                    for c in changed:
                        r.add("claim_fixed", repo=repo, gallery=e.gallery, field=field, license=spdx, sentence=c[:200])
    r.summary = f"{r.counts.get('license_changed', 0)} licenses changed on GitHub; {r.counts.get('claim_fixed', 0)} wrong claims fixed"
    return r
