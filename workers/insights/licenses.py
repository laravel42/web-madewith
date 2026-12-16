"""Licenses in the catalog: which licenses the published repositories carry, how that differs by the
year a repository was created and by gallery. Every number is computed from the published catalog
(src/data/<gallery>.json with overrides) and, for creation years, the database's GitHub creation
date. Nothing is estimated.
"""
from __future__ import annotations

import sys
from collections import Counter, defaultdict

from quality import paths, rules

from .common import gallery_cell, project_cell, tech_names

SLUG = "open-source-licenses"
TITLE = "Open-source licenses in the MadeWithWhat catalog"

PERMISSIVE = ("MIT", "MIT-0", "APACHE-", "BSD-", "0BSD", "ISC", "UNLICENSE", "CC0-", "ZLIB", "BSL-1.0", "WTFPL", "UPL-", "AFL-")
STRONG_COPYLEFT = ("GPL-", "AGPL-", "OSL-", "EUPL-")
WEAK_COPYLEFT = ("LGPL-", "MPL-", "EPL-", "MS-PL", "MULANPSL-", "CDDL")


def license_group(spdx: str | None) -> str:
    """permissive / weak copyleft / strong copyleft / other / custom / none, from the SPDX id."""
    kind = rules.license_kind(spdx)
    if kind != "spdx":
        return {"custom": "custom (unidentified file)", "none": "no license file"}[kind]
    s = spdx.strip().upper()
    if s.startswith(WEAK_COPYLEFT):
        return "weak copyleft"
    if s.startswith(STRONG_COPYLEFT):
        return "strong copyleft"
    if s.startswith(PERMISSIVE):
        return "permissive"
    return "other"


GROUPS = ["permissive", "strong copyleft", "weak copyleft", "other", "custom (unidentified file)", "no license file"]


def pct(n: int, total: int) -> float:
    return round(100 * n / total, 1) if total else 0.0


def created_years(names: list[str]) -> dict[str, int]:
    sys.path.insert(0, str(paths.WORKERS / "projects"))
    from madewith_scraper import db  # noqa: PLC0415
    conn = db.connect()
    try:
        cur = conn.cursor()
        cur.execute("SELECT lower(full_name) AS n, extract(year FROM github_created_at)::int AS y FROM repositories "
                    "WHERE github_created_at IS NOT NULL AND lower(full_name) = ANY(%s)", (names,))
        return {r["n"]: r["y"] for r in cur.fetchall()}
    finally:
        conn.close()


def build(cat, collected: str) -> dict:
    listings = cat.repos()
    names = tech_names()
    first = {k: v[0] for k, v in listings.items()}
    repos = {k: cat.effective(e) for k, e in first.items()}
    total = len(repos)
    lic = {k: (p.get("license") or "—").strip() for k, p in repos.items()}
    group = {k: license_group(v) for k, v in lic.items()}

    by_group = Counter(group.values())
    spdx = Counter(v for k, v in lic.items() if rules.license_kind(v) == "spdx")
    with_license = sum(spdx.values())

    popular = {k for k, p in repos.items() if (p.get("stars") or 0) >= 1000}
    pop_group = Counter(group[k] for k in popular)

    years = created_years(list(repos))
    cohort: dict[int, Counter] = defaultdict(Counter)
    for k, y in years.items():
        cohort[y][group[k]] += 1
        cohort[y]["MIT"] += lic[k].upper() == "MIT"
        cohort[y]["_n"] += 1
    cohort_rows = [[y, c["_n"], pct(c["MIT"], c["_n"]), pct(c["permissive"], c["_n"]),
                    pct(c["strong copyleft"] + c["weak copyleft"], c["_n"]), pct(c["no license file"], c["_n"])]
                   for y, c in sorted(cohort.items()) if c["_n"] >= 100]

    gal_rows = []
    for slug, d in cat.galleries.items():
        keys = {p["fullName"].lower() for p in d["projects"]}
        if len(keys) < 200:
            continue
        g = Counter(group[k] for k in keys if k in group)
        top = Counter(lic[k] for k in keys if k in lic and rules.license_kind(lic[k]) == "spdx").most_common(1)
        gal_rows.append([gallery_cell(slug, names), len(keys), top[0][0] if top else "—", pct(g["permissive"], len(keys)),
                         pct(g["strong copyleft"] + g["weak copyleft"], len(keys)), pct(g["no license file"], len(keys))])
    gal_rows.sort(key=lambda r: -r[4])

    bands = [(0, 100, "Under 100 stars"), (100, 1000, "100 to 999"), (1000, 10000, "1,000 to 9,999"), (10000, 10**9, "10,000 or more")]
    band_rows = []
    for lo, hi, label in bands:
        keys = [k for k, p in repos.items() if lo <= (p.get("stars") or 0) < hi]
        g = Counter(group[k] for k in keys)
        band_rows.append([label, len(keys), pct(g["permissive"], len(keys)), pct(g["strong copyleft"] + g["weak copyleft"], len(keys)),
                          pct(g["custom (unidentified file)"], len(keys)), pct(g["no license file"], len(keys))])
    by_stars = sorted(repos, key=lambda k: -(repos[k].get("stars") or 0))
    unlicensed = [[project_cell(first[k]), repos[k].get("stars") or 0, gallery_cell(first[k].gallery, names)]
                  for k in by_stars if group[k] == "no license file"][:15]
    copyleft_top = [[project_cell(first[k]), lic[k], repos[k].get("stars") or 0, gallery_cell(first[k].gallery, names)]
                    for k in by_stars if group[k] in ("strong copyleft", "weak copyleft")][:15]
    top_spdx = spdx.most_common(12)
    mit = spdx["MIT"]
    copyleft = by_group["strong copyleft"] + by_group["weak copyleft"]
    return {
        "slug": SLUG,
        "title": TITLE,
        "description": f"Which licenses {total:,} open-source repositories in the MadeWithWhat catalog use, by license family{', by the year each repository was created' if cohort_rows else ''} and by technology.",
        "collectedAt": collected,
        "snapshot": {"id": cat.snapshot_id(), "uniqueRepositories": total, "galleryListings": sum(len(v) for v in listings.values()),
                     "galleries": len(cat.galleries)},
        "highlights": [
            {"value": f"{pct(mit, total)}%", "label": "of repositories use the MIT license"},
            {"value": f"{pct(by_group['no license file'], total)}%", "label": "have no license file at all"},
            {"value": f"{pct(copyleft, total)}%", "label": "use a copyleft license (GPL, AGPL, LGPL, MPL…)"},
        ],
        "keyFindings": [
            f"{pct(with_license, total)}% of the {total:,} repositories have a license file GitHub identifies; {pct(by_group['no license file'], total)}% have no license file at all, and {pct(by_group['custom (unidentified file)'], total)}% have one GitHub cannot match to a standard license.",
            f"MIT is the license of {pct(mit, total)}% of all repositories and {pct(mit, with_license)}% of those with an identified license.",
            f"Permissive licenses cover {pct(by_group['permissive'], total)}% of the catalog; copyleft licenses (GPL, AGPL, LGPL, MPL and similar) {pct(copyleft, total)}%.",
            f"Among the {len(popular):,} repositories with 1,000 or more GitHub stars, {pct(pop_group['no license file'], len(popular))}% have no license file, against {pct(by_group['no license file'], total)}% across the catalog.",
        ],
        "sections": [
            {"heading": "License families", "text": "Each repository counted once, even when it is listed in several galleries.",
             "chart": [[g, by_group[g], pct(by_group[g], total)] for g in GROUPS],
             "table": {"columns": ["Family", "Repositories", "Share (%)"], "rows": [[g, by_group[g], pct(by_group[g], total)] for g in GROUPS]}},
            {"heading": "Most used licenses", "text": "Share of the repositories whose license GitHub identifies.",
             "chart": [[name, n, pct(n, with_license)] for name, n in top_spdx],
             "table": {"columns": ["License (SPDX)", "Repositories", "Share of identified (%)"], "rows": [[name, n, pct(n, with_license)] for name, n in top_spdx]}},
            {"heading": "By popularity",
             "text": "License families by the repository's GitHub stars. Stars measure attention, not use; they only group repositories here.",
             "chart": [[r[0], r[1], r[5]] for r in band_rows], "chartLabel": "with no license file",
             "table": {"columns": ["Stars", "Repositories", "Permissive (%)", "Copyleft (%)", "Custom (%)", "No license file (%)"], "rows": band_rows}},
            {"heading": "Popular repositories with no license file",
             "text": "Without a license file, the default is that nobody may copy, modify or redistribute the code, however public the repository is. These are the most-starred ones in the catalog. Some monorepos (react-navigation, for one) license each package separately with no license file at the root, which GitHub does not detect: check the repository before concluding.",
             "table": {"columns": ["Repository", "Stars", "Listed in"], "rows": unlicensed}},
            {"heading": "The most-starred copyleft projects",
             "text": "Copyleft licenses let anyone use and change the code, on condition that derived work is shared under the same terms (for AGPL, also when it is offered as a network service).",
             "table": {"columns": ["Repository", "License", "Stars", "Listed in"], "rows": copyleft_top}},
            {"heading": "By the year the repository was created",
             "text": "Repositories grouped by their GitHub creation date (years with at least 100 repositories). This describes the repositories in the catalog today, not every repository created that year: older repositories are in the catalog because they are still popular or maintained. Since December 2026 the catalog only publishes new repositories that have a license GitHub detects, which lowers the no-license share of recent years.",
             "table": {"columns": ["Created", "Repositories", "MIT (%)", "Permissive (%)", "Copyleft (%)", "No license file (%)"], "rows": cohort_rows}},
            {"heading": "By technology",
             "text": "Technologies with 200 or more repositories, most copyleft first. A repository listed under several technologies counts in each.",
             "table": {"columns": ["Technology", "Repositories", "Most used license", "Permissive (%)", "Copyleft (%)", "No license file (%)"], "rows": gal_rows}},
        ],
        "methodology": [
            "Scope: every repository published on madewithwhat.net on the collection date, counted once (a repository listed in several galleries is one repository, except in the by-gallery table).",
            "License: the SPDX identifier GitHub's license detection reports for the repository's default branch (licenseInfo in GitHub's GraphQL API), refreshed for every published repository by the catalog's license check.",
            "Families: permissive (MIT, Apache, BSD, ISC, Unlicense, CC0, Zlib, BSL, WTFPL, UPL, AFL), strong copyleft (GPL, AGPL, OSL, EUPL), weak copyleft (LGPL, MPL, EPL, MS-PL, Mulan PSL), other (Creative Commons BY/BY-SA, OFL). \"Custom\" is GitHub's NOASSERTION: a license file it cannot match. \"No license file\": GitHub found none.",
            "Creation year: GitHub's created_at for the repository, from the catalog database. It is not the date MadeWithWhat discovered the repository.",
            "Reproduce: workers/.venv/bin/python workers/insights build open-source-licenses (MadeWithWhat repository).",
        ],
        "inclusion": ["Repositories published in at least one MadeWithWhat technology gallery on the collection date."],
        "exclusion": ["Repositories hidden by moderation (spam, clones, explicit or malicious content), rejected from every gallery, or deleted on GitHub.",
                      "Forks, mirrors and templates are not published by the catalog."],
        "limitations": [
            "The catalog is a selection: repositories qualify for a gallery by their technology and are ranked by stars. These shares describe this catalog, not all of GitHub or the software industry.",
            "GitHub's detection reads the main license file only. A repository can carry several licenses (dual licensing, per-directory licenses); only the detected one is counted.",
            "No license file does not mean no license: some projects state terms in a README or a package manifest. Without a license file, reuse terms are unclear.",
            *([f"{total - len(years):,} repositories have no creation date in the database and are left out of the by-year table."] if cohort_rows else []),
        ],
        "sources": [
            ["GitHub GraphQL API: Repository.licenseInfo", "https://docs.github.com/en/graphql/reference/objects#repository"],
            ["GitHub: Licensing a repository", "https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/licensing-a-repository"],
            ["SPDX License List", "https://spdx.org/licenses/"],
        ],
        "data": {"columns": ["repository", "license_spdx", "family", "stars", "created_year", "galleries"],
                 "describe": {"repository": "GitHub owner/name", "license_spdx": "SPDX id GitHub detects (NOASSERTION: unidentified file, —: none)", "family": "license family used in this report", "stars": "GitHub stars on the collection date", "created_year": "year the repository was created on GitHub (empty when unknown)", "galleries": "MadeWithWhat technologies it is listed under"},
                 "rows": [[first[k].repo, lic[k], group[k], repos[k].get("stars") or 0, years.get(k, ""),
                           " ".join(sorted(e.gallery for e in listings[k]))] for k in sorted(repos)]},
    }
