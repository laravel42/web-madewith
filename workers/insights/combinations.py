"""Technology combinations: which of the catalog's technologies appear together in the same
repository. A repository is counted for a technology only when the classifier found that
technology in its own dependencies or files (relation "built"), or found it is built with another
catalog technology and connects to this one ("works"). Listings that rest on a GitHub topic alone
are left out, so a pair means two technologies seen in one codebase.
"""
from __future__ import annotations

from collections import Counter
from itertools import combinations

from .common import gallery_cell, project_cell, tech_names

SLUG = "technology-combinations"
TITLE = "Which technologies open-source projects combine"
EVIDENCE = ("built", "works")
MIN_PAIR = 20


def pct(n: int, total: int) -> float:
    return round(100 * n / total, 1) if total else 0.0


def build(cat, collected: str) -> dict:
    names = {slug: slug for slug in cat.galleries} | tech_names()
    listings = cat.repos()
    stacks = {k: sorted({e.gallery for e in v if (e.project.get("relation") or "listed") in EVIDENCE}) for k, v in listings.items()}
    stacks = {k: s for k, s in stacks.items() if s}
    per_tech = Counter(g for s in stacks.values() for g in s)
    multi = {k: s for k, s in stacks.items() if len(s) >= 2}
    pairs = Counter(p for s in multi.values() for p in combinations(s, 2))
    size = Counter(len(s) for s in stacks.values())

    top = [(a, b, n) for (a, b), n in pairs.most_common() if n >= MIN_PAIR]
    pair_rows = [[f"{names[a]} + {names[b]}", n, pct(n, per_tech[a]), pct(n, per_tech[b])] for a, b, n in top[:30]]
    def best_example(a: str, b: str):
        keys = [k for k, s in multi.items() if a in s and b in s]
        k = max(keys, key=lambda k: listings[k][0].project.get("stars") or 0)
        return [f"{names[a]} + {names[b]}", project_cell(listings[k][0]), listings[k][0].project.get("stars") or 0]
    examples = [best_example(a, b) for a, b, _ in top[:15]]
    widest = sorted(multi, key=lambda k: (-len(multi[k]), -(listings[k][0].project.get("stars") or 0)))[:12]
    widest_rows = [[project_cell(listings[k][0]), len(multi[k]), ", ".join(names[g] for g in multi[k]), listings[k][0].project.get("stars") or 0] for k in widest]
    combined = [[g, per_tech[g], pct(sum(1 for s in multi.values() if g in s), per_tech[g]),
                 Counter(x for s in multi.values() if g in s for x in s if x != g).most_common(1)[0:1]]
                for g in per_tech if per_tech[g] >= 200]
    combined = [[gallery_cell(g, names), t, share, gallery_cell(p[0][0], names) if p else "—"] for g, t, share, p in combined]
    combined.sort(key=lambda r: -r[2])
    total = len(stacks)
    best = top[0] if top else None
    return {
        "slug": SLUG,
        "title": TITLE,
        "description": f"How often the {len(per_tech)} technologies MadeWithWhat tracks appear together in the same open-source repository, measured on {total:,} repositories with code-level evidence.",
        "collectedAt": collected,
        "snapshot": {"id": cat.snapshot_id(), "uniqueRepositories": total, "galleryListings": sum(len(v) for v in listings.values()),
                     "galleries": len(cat.galleries)},
        "highlights": [
            {"value": f"{pct(len(multi), total)}%", "label": f"of repositories combine two or more tracked technologies ({len(multi):,})"},
            {"value": f"{len(top)}", "label": f"technology pairs seen in {MIN_PAIR} or more repositories"},
            *([{"value": f"{best[2]:,}", "label": f"repositories pair {names[best[0]]} with {names[best[1]]}, the most common combination"}] if best else []),
        ],
        "keyFindings": [
            f"{len(multi):,} of {total:,} repositories ({pct(len(multi), total)}%) use two or more of the technologies the catalog tracks; {size[1]:,} use one.",
            *([f"The most common pair is {names[best[0]]} + {names[best[1]]}: {best[2]:,} repositories, {pct(best[2], per_tech[best[0]])}% of {names[best[0]]} repositories and {pct(best[2], per_tech[best[1]])}% of {names[best[1]]} ones."] if best else []),
            "Several of the most common pairs are a framework and the library it is built on (Next.js and React, Nuxt and Vue, SvelteKit and Svelte): they appear together by construction, not by choice.",
            f"Of the technologies with 200 or more repositories, {combined[0][0]['text']} is the one most often combined with another ({combined[0][2]}% of its repositories)." if combined else "",
        ],
        "sections": [
            {"heading": "The most common pairs", "text": f"Repositories in which both technologies were found in the code. The two shares are of each technology's own repositories. Pairs seen in fewer than {MIN_PAIR} repositories are left out.",
             "chart": [[f"{names[a]} + {names[b]}", n, pct(n, total)] for a, b, n in top[:12]], "chartValue": "count",
             "table": {"columns": ["Pair", "Repositories", "Of the first one's repositories (%)", "Of the second one's repositories (%)"], "rows": pair_rows}},
            {"heading": "The best-known project for each pair",
             "text": "The most-starred repository in which both technologies were found, for the 15 most common pairs.",
             "table": {"columns": ["Pair", "Repository", "Stars"], "rows": examples}},
            {"heading": "How many tracked technologies a repository uses",
             "chart": [[f"{k} technolog{'y' if k == 1 else 'ies'}", size[k], pct(size[k], total)] for k in sorted(size) if k <= 5]
                      + ([["6 or more", sum(v for k, v in size.items() if k > 5), pct(sum(v for k, v in size.items() if k > 5), total)]] if any(k > 5 for k in size) else []),
             "table": {"columns": ["Technologies", "Repositories", "Share (%)"],
                       "rows": [[k, size[k], pct(size[k], total)] for k in sorted(size)]}},
            {"heading": "Repositories with the widest stacks",
             "text": "The repositories in which the most tracked technologies were found, often monorepos with several apps or examples.",
             "table": {"columns": ["Repository", "Technologies", "Which", "Stars"], "rows": widest_rows}},
            {"heading": "Which technologies are combined most",
             "text": "Technologies with 200 or more repositories, by the share of their repositories that also use another tracked technology, and the partner seen most often.",
             "table": {"columns": ["Technology", "Repositories", "Combined with another (%)", "Most frequent partner"], "rows": combined}},
        ],
        "methodology": [
            f"Scope: the {total:,} repositories published on madewithwhat.net on the collection date with code-level evidence for at least one technology, each counted once.",
            "Evidence: a repository counts for a technology when the classifier found it in the repository's own dependency manifests, configuration files or package type (\"built with\"), or found it built with another tracked technology and connecting to this one (\"works with\"). Listings based only on GitHub topics or the main language are excluded.",
            "A pair is counted once per repository, whichever folders of the repository use the two technologies.",
            "Reproduce: workers/.venv/bin/python workers/insights build technology-combinations (MadeWithWhat repository).",
        ],
        "inclusion": ["Published repositories with code-level evidence for at least one of the catalog's technologies."],
        "exclusion": ["Listings that rest on a GitHub topic or language only (\"tagged\" on the site).",
                      "Repositories hidden by moderation, rejected from every gallery or deleted on GitHub."],
        "limitations": [
            "Only the technologies MadeWithWhat tracks are counted: a repository using React and an untracked library counts as React only.",
            "Monorepos count every technology found in any package, so an example app or a docs site in the same repository adds its stack.",
            "The catalog is a selection ranked by stars per technology; these shares describe it, not all of GitHub.",
        ],
        "sources": [],
        "data": {"columns": ["repository", "technologies", "count"],
                 "describe": {"repository": "GitHub owner/name", "technologies": "tracked technologies found in its code (gallery slugs)", "count": "how many"},
                 "rows": [[listings[k][0].repo, " ".join(s), len(s)] for k, s in sorted(stacks.items())]},
    }
