"""Maintenance activity: how recently the repositories in the catalog were pushed to, by technology
and by popularity. Push dates are GitHub's pushed_at as of each gallery's last refresh; archived
flags come from the database. A recent push is a sign of activity, not proof of maintenance
quality.
"""
from __future__ import annotations

import sys
from collections import Counter
from datetime import date
from statistics import median

from quality import paths

from .common import gallery_cell, project_cell, tech_names

SLUG = "repository-maintenance"
TITLE = "How actively maintained are open-source projects?"
BUCKETS = [(30, "Last 30 days"), (180, "1 to 6 months"), (365, "6 to 12 months"), (730, "1 to 2 years"), (10**6, "Over 2 years")]
STAR_BANDS = [(0, 100, "Under 100 stars"), (100, 1000, "100 to 999"), (1000, 10000, "1,000 to 9,999"), (10000, 10**9, "10,000 or more")]


def pct(n: int, total: int) -> float:
    return round(100 * n / total, 1) if total else 0.0


def archived_names() -> set[str]:
    sys.path.insert(0, str(paths.WORKERS / "projects"))
    from madewith_scraper import db  # noqa: PLC0415
    conn = db.connect()
    try:
        cur = conn.cursor()
        cur.execute("SELECT lower(full_name) AS n FROM repositories WHERE archived")
        return {r["n"] for r in cur.fetchall()}
    finally:
        conn.close()


def bucket(days: int) -> str:
    return next(label for limit, label in BUCKETS if days <= limit)


def build(cat, collected: str) -> dict:
    listings = cat.repos()
    asof = max(d.get("scrapedAt", "")[:10] for d in cat.galleries.values())
    ref = date.fromisoformat(asof)
    archived = archived_names()
    age: dict[str, int] = {}
    stars: dict[str, int] = {}
    for k, v in listings.items():
        p = cat.effective(v[0])
        stars[k] = int(p.get("stars") or 0)
        pushed = (p.get("pushedAt") or "")[:10]
        if pushed:
            age[k] = max(0, (ref - date.fromisoformat(pushed)).days)
    total = len(age)
    by_bucket = Counter(bucket(d) for d in age.values())
    within = lambda keys, days: pct(sum(1 for k in keys if age[k] <= days), len(keys))  # noqa: E731

    band_rows = []
    for lo, hi, label in STAR_BANDS:
        keys = [k for k in age if lo <= stars[k] < hi]
        band_rows.append([label, len(keys), within(keys, 30), within(keys, 180), pct(sum(1 for k in keys if age[k] > 730), len(keys)),
                          pct(sum(1 for k in keys if k in archived), len(keys))])

    names = tech_names()
    gal_rows = []
    for slug, d in cat.galleries.items():
        keys = [p["fullName"].lower() for p in d["projects"] if p["fullName"].lower() in age]
        if len(keys) < 200:
            continue
        gal_rows.append([gallery_cell(slug, names), len(keys), within(keys, 30), within(keys, 180),
                         pct(sum(1 for k in keys if age[k] > 730), len(keys)), int(median(age[k] for k in keys))])
    gal_rows.sort(key=lambda r: -r[3])

    names_ = tech_names()
    cats: dict[str, list[str]] = {}
    for k in age:
        cats.setdefault(cat.effective(listings[k][0]).get("category") or "Other", []).append(k)
    cat_rows = sorted(([c, len(keys), within(keys, 30), within(keys, 180), pct(sum(1 for k in keys if age[k] > 730), len(keys))]
                       for c, keys in cats.items() if len(keys) >= 300), key=lambda r: -r[3])
    by_stars = sorted(age, key=lambda k: -stars[k])
    dormant = [[project_cell(listings[k][0]), stars[k], round(age[k] / 365.25, 1), "yes" if k in archived else "no", gallery_cell(listings[k][0].gallery, names_)]
               for k in by_stars if age[k] > 730][:15]
    active = [[project_cell(listings[k][0]), stars[k], age[k], gallery_cell(listings[k][0].gallery, names_)]
              for k in by_stars if age[k] <= 30][:15]
    n_arch = sum(1 for k in age if k in archived)
    m30 = pct(by_bucket["Last 30 days"], total)
    m180 = pct(by_bucket["Last 30 days"] + by_bucket["1 to 6 months"], total)
    old = pct(by_bucket["Over 2 years"], total)
    top_band, low_band = band_rows[-1], band_rows[0]
    return {
        "slug": SLUG,
        "title": TITLE,
        "description": f"How recently {total:,} open-source repositories in the MadeWithWhat catalog were updated, by technology and by number of GitHub stars.",
        "collectedAt": collected,
        "snapshot": {"id": cat.snapshot_id(), "uniqueRepositories": total, "galleryListings": sum(len(v) for v in listings.values()),
                     "galleries": len(cat.galleries)},
        "highlights": [
            {"value": f"{m30}%", "label": "pushed to in the last 30 days"},
            {"value": f"{m180}%", "label": "pushed to in the last 6 months"},
            {"value": f"{old}%", "label": "untouched for over 2 years"},
        ],
        "keyFindings": [
            f"{m30}% of the {total:,} repositories received a push in the 30 days before {asof}, and {m180}% in the last six months.",
            f"{old}% have had no push for more than two years; {n_arch:,} ({pct(n_arch, total)}%) are archived by their owners.",
            f"Popular repositories are more active: {top_band[3]}% of those with 10,000 or more stars were pushed to in the last six months, against {low_band[3]}% of those under 100 stars.",
            f"By technology, {gal_rows[0][0]['text']} has the most recently active catalog ({gal_rows[0][3]}% pushed within six months) and {gal_rows[-1][0]['text']} the least ({gal_rows[-1][3]}%)." if gal_rows else "",
        ],
        "sections": [
            {"heading": "Time since the last push",
             "chart": [[label, by_bucket[label], pct(by_bucket[label], total)] for _, label in BUCKETS],
             "table": {"columns": ["Last push", "Repositories", "Share (%)"], "rows": [[label, by_bucket[label], pct(by_bucket[label], total)] for _, label in BUCKETS]}},
            {"heading": "By popularity",
             "text": "GitHub stars measure attention, not use. They are used here only to group repositories.",
             "chart": [[r[0], r[1], r[3]] for r in band_rows], "chartLabel": "pushed within 6 months",
             "table": {"columns": ["Stars", "Repositories", "Pushed within 30 days (%)", "Within 6 months (%)", "Over 2 years (%)", "Archived (%)"], "rows": band_rows}},
            {"heading": "By kind of project",
             "text": "The catalog's project categories with 300 or more repositories, most active first.",
             "chart": [[r[0], r[1], r[3]] for r in cat_rows], "chartLabel": "pushed within 6 months",
             "table": {"columns": ["Category", "Repositories", "Within 30 days (%)", "Within 6 months (%)", "Over 2 years (%)"], "rows": cat_rows}},
            {"heading": "Popular projects with no push in over two years",
             "text": "Still starred, no longer pushed to. Some are finished and stable, some are archived, some are abandoned: check the issue tracker and forks before depending on one.",
             "table": {"columns": ["Repository", "Stars", "Years since push", "Archived", "Listed in"], "rows": dormant}},
            {"heading": "The most-starred projects pushed to in the last 30 days",
             "table": {"columns": ["Repository", "Stars", "Days since push", "Listed in"], "rows": active}},
            {"heading": "By technology",
             "text": "Technologies with 200 or more repositories, most active first. A repository listed under several technologies counts in each.",
             "table": {"columns": ["Technology", "Repositories", "Within 30 days (%)", "Within 6 months (%)", "Over 2 years (%)", "Median days since push"], "rows": gal_rows}},
        ],
        "methodology": [
            f"Scope: every repository published on madewithwhat.net on the collection date, counted once ({total:,} with a push date).",
            f"Last push: GitHub's pushed_at for the repository as of the catalog refresh of {asof}; days are counted to that date. pushed_at changes on any push to the repository, including bots and branches other than the default one.",
            "Archived: the repository's archived flag on GitHub, from the catalog database.",
            "Reproduce: workers/.venv/bin/python workers/insights build repository-maintenance (MadeWithWhat repository).",
        ],
        "inclusion": ["Repositories published in at least one MadeWithWhat technology gallery on the collection date."],
        "exclusion": ["Repositories hidden by moderation, rejected from every gallery or deleted on GitHub.",
                      f"{len(listings) - total} repositories without a push date."],
        "limitations": [
            "A push is activity, not maintenance quality: a dependency bot can push to an abandoned project, and a finished library can be stable without pushes.",
            "The catalog favours repositories that are popular or recently active, so it is more active than GitHub as a whole.",
            "This is a single observation. Trends over time need repeated snapshots, which the catalog has only kept since December 2026.",
        ],
        "sources": [["GitHub REST API: repository pushed_at and archived", "https://docs.github.com/en/rest/repos/repos#get-a-repository"]],
        "data": {"columns": ["repository", "stars", "days_since_push", "archived", "galleries"],
                 "describe": {"repository": "GitHub owner/name", "stars": "GitHub stars", "days_since_push": "days from the last push to the catalog refresh date", "archived": "archived by its owner on GitHub", "galleries": "MadeWithWhat technologies it is listed under"},
                 "rows": [[listings[k][0].repo, stars[k], age[k], k in archived, " ".join(sorted(e.gallery for e in listings[k]))] for k in sorted(age)]},
    }
