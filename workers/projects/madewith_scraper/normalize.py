"""Normalize GitHub repos into site catalog project cards."""
from __future__ import annotations

import re
from datetime import datetime, timezone

from . import ai_categories
from .classify_engine import classify as _engine_classify

PRETTY = {
    "nextjs": "Next.js",
    "nuxtjs": "Nuxt",
    "nodejs": "Node",
    "vuejs": "Vue",
    "reactjs": "React",
    "tailwindcss": "Tailwind CSS",
    "graphql": "GraphQL",
    "postgresql": "PostgreSQL",
    "mongodb": "MongoDB",
}


def synth_langs(primary: str | None) -> list[dict]:
    lang = primary or "JavaScript"
    if lang in ("CSS", "HTML"):
        return [{"name": lang, "pct": 62}, {"name": "JavaScript", "pct": 30}, {"name": "Other", "pct": 8}]
    other = "CSS" if lang == "TypeScript" else "JavaScript"
    return [{"name": lang, "pct": 72}, {"name": other, "pct": 20}, {"name": "Other", "pct": 8}]


def classify(repo: dict) -> str:
    """Category via the shared weighted engine (see classify_engine.py) —
    replaces the substring first-match rules that misfiled ~42% of the catalog."""
    return _engine_classify(repo)


def gallery_relation(repo: dict) -> str:
    """How a project relates to the gallery it is published in, from the
    classifier's evidence for that pair (db.load_repos_for_slug):

      "built" — depends on the tech or ships its config/package type, or comes
                from its official org: built with it;
      "works" — built with another of our technologies and only connects to
                this one (Svelte Commerce → WooCommerce, Open WebUI → Ollama);
      "listed" — no proof either way.

    The project page's meta description says "Built with" only for "built".
    """
    evidence = repo.get("_gallery_evidence") or []
    if any(str(e).startswith(("+100", "+80", "+60 official")) for e in evidence if not isinstance(e, dict)):
        return "built"
    # madewith-github's detector stores objects ({kind, strong, score, …}): a strong dependency,
    # config-file or package-type signal is the same proof as classify_tech's +100/+80 lines.
    if any(isinstance(e, dict) and e.get("strong") and e.get("kind") in ("dependency", "dependency_prefix", "config_file", "manifest_value")
           for e in evidence):
        return "built"
    return "works" if repo.get("_built_elsewhere") else "listed"


def relative_time(iso: str | None) -> str:
    if not iso:
        return "recently"
    dt = datetime.fromisoformat(iso.replace("Z", "+00:00"))
    days = max(0, round((datetime.now(timezone.utc) - dt).total_seconds() / 86400))
    if days <= 0:
        return "today"
    if days == 1:
        return "yesterday"
    if days < 7:
        return f"{days} days ago"
    # Keep week precision through ~2 months (matches site `timeAgo`).
    if days < 60:
        w = max(1, round(days / 7))
        return f"{w} week{'s' if w != 1 else ''} ago"
    if days < 365:
        m = max(1, round(days / 30.44))
        return f"{m} month{'s' if m != 1 else ''} ago"
    y = max(1, round(days / 365))
    return f"{y} year{'s' if y != 1 else ''} ago"


def stack_from(repo: dict) -> list[str]:
    skip = {"hacktoberfest", "javascript", "typescript"}
    chips = [
        PRETTY.get(t, t.replace("-", " ").title())
        for t in (repo.get("topics") or [])
        if t not in skip
    ][:4]
    lang = repo.get("language")
    if lang and not any(c.lower() == lang.lower() for c in chips):
        chips.insert(0, lang)
    return chips[:5]


def is_noise(repo: dict, domain: dict) -> bool:
    scrape = domain["scrape"]
    exclude = {x.lower() for x in scrape.get("exclude", [])}
    name = (repo.get("name") or "").lower()
    full = (repo.get("full_name") or "").lower()
    return (
        full in exclude
        or name == domain["slug"]
        or name.startswith("awesome-")
        or name.startswith("awesome_")
        or "awesome-list" in (repo.get("topics") or [])
    )


# Built-in categorizers. A tech opts in by adding a "categorize": { "kind": ... }
# block to its entry in src/config/domain-catalog.json. If a tech has no
# categorize block, every repo is accepted (legacy behavior).
def _categorize_laravel(repo: dict, rule: dict) -> bool:
    """Laravel-specific categorization. See domain-catalog.json#laravel for rule."""
    lang = repo.get("primary_language") or repo.get("language")
    full_name_lower = (repo.get("full_name") or "").lower()
    desc = (repo.get("description") or "").lower()
    topics = {t.lower() for t in (repo.get("topics") or [])}
    owner = (repo.get("owner_login") or (repo.get("owner") or {}).get("login") or "").lower()

    # (a) Required language gate: PHP/Blade is the framework, always a project
    if lang in rule.get("required_languages", []):
        return True
    # (b) First-party Laravel org
    if owner == "laravel":
        return True
    # (c) Explicitly tagged as a Laravel package
    plugin_topics = {t.lower() for t in rule.get("plugin_topics", [])}
    if topics & plugin_topics:
        return True
    # (d) Negative-owner hard reject
    if owner in {o.lower() for o in rule.get("negative_owners", [])}:
        return False
    # (e) Content-only repo name (awesome lists, tips, interview Q&A, ...)
    name_only = full_name_lower.split("/")[-1] if "/" in full_name_lower else full_name_lower
    if any(p in name_only for p in rule.get("content_name_patterns", [])):
        return False

    purpose_langs = {p.lower() for p in rule.get("purpose_languages", [])}
    purpose_words = {w.lower() for w in rule.get("purpose_words", [])}
    name_has_laravel = "laravel" in full_name_lower
    desc_mentions_purpose = any(w in desc for w in purpose_words)
    purpose_signal = (lang in purpose_langs) or (bool(topics & {"php", "blade"})) or any(w in desc for w in {"php", "blade", "eloquent", "artisan"})

    if name_has_laravel and purpose_signal:
        return True
    if desc_mentions_purpose and purpose_signal:
        return True

    # Trust ecosystem owners: if they're tagged with Laravel anywhere, accept
    ecosystem = {o.lower() for o in rule.get("ecosystem_owners", [])}
    if owner in ecosystem and ("laravel" in desc or "laravel" in topics or "laravel" in full_name_lower):
        return True
    return False


CATEGORIZERS = {
    "laravel": _categorize_laravel,
}


def categorize_repo(repo: dict, domain: dict) -> bool:
    """Apply the per-tech categorizer if configured. Default: accept all."""
    rule = domain.get("categorize")
    if not rule:
        return True
    kind = rule.get("kind")
    fn = CATEGORIZERS.get(kind)
    if fn is None:
        return True
    return fn(repo, rule)


def filter_repos(domain: dict, repos: list[dict], relax_noise: bool = False,
                 live: frozenset[str] | set[str] = frozenset()) -> list[dict]:
    """The repos a gallery lists. `live` holds the lowercase full names already
    published in this gallery: those stay whatever happens to them later (archived,
    stars dropping under minStars, a stricter noise rule), because removing a page
    search engines already know costs more than it gains. These filters only decide
    what is added."""
    min_stars = domain["scrape"].get("minStars", 0)

    def is_live(r: dict) -> bool:
        return (r.get("full_name") or "").lower() in live

    base = [
        r for r in repos
        if is_live(r)
        or (not r.get("fork") and not r.get("archived") and (r.get("stargazers_count") or 0) >= min_stars)
    ]
    # Per-tech categorization: drop repos that are not actually built with the tech
    # even though they carry the topic tag (e.g. shadcn-ui/ui tagged 'laravel').
    categorized = [r for r in base if is_live(r) or categorize_repo(r, domain)]
    curated = [r for r in categorized if is_live(r) or not is_noise(r, domain)]
    if relax_noise or len(curated) >= 6:
        return curated
    return categorized


def dedupe_repos(repos: list[dict]) -> list[dict]:
    by_name: dict[str, dict] = {}
    for repo in repos:
        key = (repo.get("full_name") or "").lower()
        prev = by_name.get(key)
        if not prev or (repo.get("stargazers_count") or 0) > (prev.get("stargazers_count") or 0):
            by_name[key] = repo
    return list(by_name.values())


def normalise(repo: dict) -> dict:
    desc = (repo.get("description") or "A project worth exploring.").strip()
    stars = (repo.get("stargazers_count") or 0)
    owner = (repo.get("owner") or {}).get("login", "unknown")
    current = repo.get("_github_name")  # renamed or transferred: show the current owner/name
    if current:
        owner = current.split("/", 1)[0]
    topics = (repo.get("topics") or [])[:3]
    base = desc.rstrip(".")
    long1 = f"{base}. Maintained by {owner} on GitHub, where it has earned {stars:,} stars from the community."
    # Only what the data shows: "actively developed" was claimed for every project, abandoned ones
    # included. Recent pushes (within ~6 months) earn it; otherwise the line names the topics only.
    pushed = repo.get("pushed_at") or ""
    try:
        recent = (datetime.now(timezone.utc) - datetime.fromisoformat(pushed.replace("Z", "+00:00"))).days <= 183
    except ValueError:
        recent = False
    if topics:
        long2 = (f"It is actively developed, with work around {', '.join(topics)}." if recent
                 else f"Its topics on GitHub: {', '.join(topics)}.")
    else:
        long2 = "It is actively developed." if recent else ""
    # The LLM-written project README (workers/projects/discovery_worker.py,
    # stored in repositories.metadata and surfaced by db._row_to_raw). Rendered
    # as Markdown in the detail page's README/About block; long1/long2 stay as
    # the short templated fallback for cards and for projects not yet written.
    generated = repo.get("_generated_description")
    description_md = ""
    if isinstance(generated, dict):
        description_md = (generated.get("markdown") or "").strip()
        # Older descriptions had a "Roadmap and Future Development" section the
        # model filled with invented plans, and a "Conclusion" that restated
        # the Introduction; drop both up to the next heading.
        description_md = re.sub(r"(?ms)^#+\s*(?:Roadmap and Future Development|Conclusion)\s*$.*?(?=^#+\s|\Z)", "", description_md).strip()
    # The LLM-rewritten one-liner (discovery_worker.generate_abstract) replaces
    # the raw GitHub description wherever the site shows `desc`: the detail
    # page's abstract band and every card. long1/long2 above stay built from the
    # original text, so the templated fallback doesn't drift with it.
    generated_abstract = repo.get("_generated_abstract")
    if isinstance(generated_abstract, dict):
        rewritten = (generated_abstract.get("text") or "").strip()
        if rewritten:
            desc = rewritten
    spdx = (repo.get("license") or {}).get("spdx_id")
    homepage = repo.get("homepage")
    slug = re.sub(r"(^-|-$)", "", re.sub(r"[^a-z0-9]+", "-", (repo.get("name") or "").lower())) or repo.get("name")
    return {
        "slug": slug,
        "name": current.split("/", 1)[1] if current else repo.get("name"),
        # The record's key (overrides, hidden list, frozen slug): the name it was imported under.
        "fullName": repo.get("full_name"),
        # The AI check's verdict (category_check.py), read from the drafted
        # description, over the keyword classifier's guess from GitHub text.
        "category": ai_categories.category_for(repo.get("full_name")) or classify(repo),
        "relation": gallery_relation(repo),
        "stars": stars,
        "author": owner,
        "avatar": (repo.get("owner") or {}).get("avatar_url"),
        "desc": desc,
        "demo": homepage if homepage and re.match(r"^https?://", homepage) else None,
        "repoUrl": f"https://github.com/{current}" if current else repo.get("html_url"),
        "long1": long1,
        "long2": long2,
        "descriptionMd": description_md,
        "stack": stack_from(repo),
        "updated": relative_time(repo.get("pushed_at")),
        # ISO timestamp of the default-branch tip commit (not GitHub any-branch
        # pushedAt). Cards render this via timeAgo(); `updated` stays the human
        # string for the detail sidebar.
        "pushedAt": repo.get("pushed_at"),
        # NOASSERTION is a license file GitHub cannot identify ("license: custom"), not no license.
        "license": spdx or "—",
        "langs": repo.get("_langs") or synth_langs(repo.get("language")),
        "versions": repo.get("_versions") or [],
        "topics": repo.get("topics") or [],
        # Repo counters for the generated detail hero and card covers. Omitted
        # (rather than zeroed) when the scrape never captured them, which is how
        # the artifacts decide whether to draw the stat at all.
        **({"forks": int(repo["forks_count"])} if (repo.get("forks_count") or 0) > 0 else {}),
        **({"issues": int(repo["open_issues"])} if (repo.get("open_issues") or 0) > 0 else {}),
        **({"watchers": int(repo["subscribers_count"])} if (repo.get("subscribers_count") or 0) > 0 else {}),
        **({"starsDelta30d": int(repo["_stars_delta_30d"])} if repo.get("_stars_delta_30d") is not None else {}),
    }


def rank_and_keep(domain: dict, repos: list[dict], keep: int | None = None,
                  live: frozenset[str] | set[str] = frozenset(),
                  previous: dict[str, str] | None = None) -> list[dict]:
    filtered = filter_repos(domain, dedupe_repos(repos), live=live)
    filtered.sort(key=lambda r: r.get("stargazers_count") or 0, reverse=True)
    if keep is not None:
        filtered = filtered[:keep]
    return unique_slugs([normalise(r) for r in filtered], previous)


def _slug_part(value: str | None) -> str:
    return re.sub(r"(^-|-$)", "", re.sub(r"[^a-z0-9]+", "-", (value or "").lower()))


def unique_slugs(projects: list[dict], previous: dict[str, str] | None = None) -> list[dict]:
    """Give every project in a gallery a distinct URL slug.

    Slugs come from the bare repo name, so `angular/components` and
    `TwicPics/components` both want `components`. `projects` is star-ranked, so
    the most-starred repo keeps the short slug and later ones become
    `repo-owner` (then `repo-owner-2`, …), matching the live URLs. Mirrored in src/lib/catalog.ts so
    already-published JSON gets the same URLs.

    `previous` (fullName lowercased → slug, from the gallery's published file) freezes URLs: a
    project keeps the slug it was published under, so a more-starred newcomer with the same
    name gets the owner suffix instead of taking over the address (before 2026-12-16,
    /vue/project/website/ switched from discordjs/website to honojs/website).
    """
    taken: set[str] = set()
    kept: set[int] = set()
    for i, p in enumerate(projects):
        old = (previous or {}).get((p.get("fullName") or "").lower())
        if old and old not in taken:
            p["slug"] = old
            taken.add(old)
            kept.add(i)
    for i, p in enumerate(projects):
        if i in kept:
            continue
        slug = p["slug"]
        if slug in taken:
            slug = "-".join(x for x in (slug, _slug_part(p.get("author"))) if x)
            base, n = slug, 2
            while slug in taken:
                slug, n = f"{base}-{n}", n + 1
            p["slug"] = slug
        taken.add(slug)
    return projects
