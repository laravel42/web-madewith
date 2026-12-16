#!/usr/bin/env python3
"""Write src/data/<slug>.json from Postgres for Astro build."""
from __future__ import annotations

import json
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parents[2]
load_dotenv(ROOT / ".env")

sys.path.insert(0, str(Path(__file__).resolve().parent))

from madewith_scraper import db  # noqa: E402
from madewith_scraper.domains import load_domains  # noqa: E402
from madewith_scraper.normalize import rank_and_keep  # noqa: E402

DATA_DIR = ROOT / "src" / "data"
# Keep every ranked project by default; SCRAPE_KEEP can still impose a cap.
_KEEP_ENV = __import__("os").environ.get("SCRAPE_KEEP")
KEEP = int(_KEEP_ENV) if _KEEP_ENV else None
# NEW_PROJECTS_LIMIT caps how many projects not yet on the site one publish may
# add, across all galleries (the nightly job sets 50). The most-starred go
# first; the rest stay in Postgres and are picked up by the next runs.
_NEW_ENV = __import__("os").environ.get("NEW_PROJECTS_LIMIT")
NEW_LIMIT = int(_NEW_ENV) if _NEW_ENV else None
# The bar a repo must clear to be added to the site (projects already live are
# never removed by it): some traction (NEW_PROJECT_MIN_STARS, default 50) or a
# project website, and a GitHub description. Small repos with neither gave the
# site tens of thousands of pages that say little GitHub doesn't.
NEW_MIN_STARS = int(__import__("os").environ.get("NEW_PROJECT_MIN_STARS", "50"))


def has_license(repo: dict) -> bool:
    """A license GitHub recognises (an SPDX id). A public repository without one is not open
    source: nobody may reuse it, so the directory does not add it (projects already live stay,
    shown as "No license detected")."""
    lic = repo.get("license")
    spdx = (lic.get("spdx_id") if isinstance(lic, dict) else lic) or ""
    return bool(spdx) and spdx not in ("NOASSERTION", "OTHER", "—")


def passes_new_bar(repo: dict) -> bool:
    stars = int(repo.get("stars") or repo.get("stargazers_count") or 0)
    site = (repo.get("homepage_url") or repo.get("homepage") or "").strip()
    return (bool((repo.get("description") or "").strip()) and (stars >= NEW_MIN_STARS or bool(site))
            and has_license(repo))


# The same description under many unrelated accounts is a spam campaign (126 "ai--manus" clones
# reached the site in 2026-12). Counted over every repo a publish loads, before anything is added.
CLONE_MIN_OWNERS = 5


def clone_descriptions(repos: list[dict]) -> set[str]:
    owners: dict[str, set[str]] = {}
    for r in repos:
        key = " ".join(re.findall(r"\w+", (r.get("description") or "").lower()))
        if len(key) >= 30:
            owners.setdefault(key, set()).add((r.get("full_name") or "").split("/")[0].lower())
    return {k for k, v in owners.items() if len(v) >= CLONE_MIN_OWNERS}


def is_clone(repo: dict, clones: set[str]) -> bool:
    return " ".join(re.findall(r"\w+", (repo.get("description") or "").lower())) in clones


# Projects hidden from the dev control panel (workers/admin/content_actions.py):
# never published, even when they are already live (that is the point).
HIDDEN_FILE = ROOT / "src" / "config" / "hidden-projects.json"


def _hidden() -> set[str]:
    try:
        return {str(n).lower() for n in json.loads(HIDDEN_FILE.read_text(encoding="utf-8"))}
    except (OSError, json.JSONDecodeError):
        return set()


# Fields edited by hand in the dev control panel: {fullName lowercased: {field: value}},
# laid over the generated record every time a gallery is published.
OVERRIDES_FILE = ROOT / "src" / "config" / "project-overrides.json"
EDITABLE_FIELDS = {"name", "desc", "descriptionMd", "category", "demo", "seoTitle", "seoDescription"}


def _apply_overrides(projects: list[dict]) -> list[dict]:
    try:
        overrides = json.loads(OVERRIDES_FILE.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return projects
    for p in projects:
        edit = overrides.get((p.get("fullName") or "").lower())
        if edit:
            p.update({k: v for k, v in edit.items() if k in EDITABLE_FIELDS})
    return projects


def _gate_new(repos: list[dict], live: set[str], clones: set[str] = frozenset()) -> list[dict]:
    """Drop hidden repos, and the repos not on the site yet that do not clear the bar or belong to
    a clone campaign."""
    hidden = _hidden()
    return [r for r in repos
            if (r.get("full_name") or "").lower() not in hidden
            and ((r.get("full_name") or "").lower() in live or (passes_new_bar(r) and not is_clone(r, clones)))]


def _live_anywhere() -> set[str]:
    return set().union(*(_published_names(f) for f in DATA_DIR.glob("*.json")))


def _published_slugs(out: Path) -> dict[str, str]:
    """fullName (lowercased) → slug of every project in a gallery's published file."""
    try:
        previous = json.loads(out.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}
    return {(p.get("fullName") or "").lower(): p["slug"] for p in previous.get("projects", []) if p.get("slug")}


def _published_names(out: Path) -> set[str]:
    try:
        previous = json.loads(out.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return set()
    return {(p.get("fullName") or "").lower() for p in previous.get("projects", [])}


def _allowed_new(domains: list[dict], conn) -> tuple[dict[str, list[dict]], set[str] | None]:
    """Load every domain's repos once and, under NEW_LIMIT, choose which new
    projects may go live this run. Returns (repos by slug, the full names that
    may be published: everything already live plus this run's new picks; None
    for no cap)."""
    # "New" means new to the site: a repo already live in another gallery
    # costs nothing (and the cross-domain scrub decides where it belongs).
    live_anywhere = _live_anywhere()
    loaded = {d["slug"]: db.load_repos_for_slug(conn, d["slug"]) for d in domains}
    clones = clone_descriptions([r for rs in loaded.values() for r in rs])
    repos_by_slug = {slug: _gate_new(rs, live_anywhere, clones) for slug, rs in loaded.items()}
    if NEW_LIMIT is None:
        return repos_by_slug, None
    candidates: dict[str, int] = {}
    for domain in domains:
        slug = domain["slug"]
        for p in rank_and_keep(domain, repos_by_slug[slug], KEEP):
            name = (p.get("fullName") or "").lower()
            if name and name not in live_anywhere:
                candidates[name] = max(candidates.get(name, 0), p.get("stars") or 0)
    ranked = sorted(candidates, key=lambda n: candidates[n], reverse=True)
    allowed = set(ranked[:NEW_LIMIT])
    print(f"New projects: {len(candidates)} waiting, adding {len(allowed)} (NEW_PROJECTS_LIMIT={NEW_LIMIT})")
    return repos_by_slug, allowed | live_anywhere


def new_publishable() -> dict[str, tuple[str, int]]:
    """Repos in Postgres that would pass the filters and are not on the site
    yet (in no gallery's JSON): full name → (gallery slug, stars), the gallery
    being the one where it ranks with the most stars. Read-only."""
    live_anywhere = _live_anywhere()
    conn = db.connect()
    try:
        found: dict[str, tuple[str, int]] = {}
        domains = load_domains()
        loaded = {d["slug"]: db.load_repos_for_slug(conn, d["slug"]) for d in domains}
        clones = clone_descriptions([r for rs in loaded.values() for r in rs])
        for domain in domains:
            repos = _gate_new(loaded[domain["slug"]], live_anywhere, clones)
            for p in rank_and_keep(domain, repos, KEEP):
                name = (p.get("fullName") or "").lower()
                if name and name not in live_anywhere and name not in found:
                    found[name] = (domain["slug"], int(p.get("stars") or 0))
        return found
    finally:
        conn.close()


def count_new_publishable() -> int:
    """How many new repos the next publish would add. The pipeline polls this
    to stop the GitHub crawl once enough new projects are found."""
    return len(new_publishable())


def main() -> None:
    if "--count-new" in sys.argv[1:]:
        print(count_new_publishable())
        return
    if "--list-new" in sys.argv[1:]:
        # "owner/name<TAB>gallery" per line, most-starred first: what the next
        # publish will add (discovery_worker.py --new describes them first).
        ranked = sorted(new_publishable().items(), key=lambda kv: -kv[1][1])
        # Under NEW_PROJECTS_LIMIT the publish adds the most-starred first: same cut.
        for name, (slug, _) in ranked[:NEW_LIMIT] if NEW_LIMIT else ranked:
            print(f"{name}\t{slug}")
        return
    filter_slugs = None
    args = [a for a in sys.argv[1:] if a != "--"]
    if args:
        filter_slugs = {s.strip() for s in ",".join(args).split(",") if s.strip()}

    domains = load_domains()
    if filter_slugs:
        domains = [d for d in domains if d["slug"] in filter_slugs]

    conn = db.connect()
    published = 0
    try:
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        repos_by_slug, allowed = _allowed_new(domains, conn)
        for domain in domains:
            slug = domain["slug"]
            all_repos = repos = repos_by_slug[slug]
            if allowed is not None:
                # Hold back new repos over the nightly budget before ranking, so
                # slugs are assigned only among what actually goes live.
                repos = [r for r in repos if (r.get("full_name") or "").lower() in allowed]
            out = DATA_DIR / f"{slug}.json"
            # Projects already live in this gallery keep their page (see filter_repos);
            # hidden ones never do.
            # Live projects keep their page and their URL (slugs are frozen once published).
            projects = _apply_overrides(rank_and_keep(domain, repos, KEEP, live=_published_names(out) - _hidden(),
                                                      previous=_published_slugs(out)))
            if not projects:
                print(f"• {slug:<14} no projects")
                continue

            # Held-back repos still count towards the gallery's repo total.
            total = max(len(projects), len(all_repos))
            # scrapedAt only advances when projects/totalRepos actually changed —
            # otherwise every no-op publish (e.g. a build with no fresh GitHub
            # scrape) re-stamps "now" into 69 domains' llms.txt and RSS
            # <lastBuildDate>, making a content-identical deploy look changed
            # to deploy_s3.py's ETag diff and firing a CDN invalidation for
            # nothing.
            scraped_at = datetime.now(timezone.utc).isoformat()
            try:
                previous = json.loads(out.read_text(encoding="utf-8"))
                if previous.get("totalRepos") == total and previous.get("projects") == projects:
                    scraped_at = previous.get("scrapedAt", scraped_at)
            except (OSError, json.JSONDecodeError):
                pass
            payload = {
                "slug": slug,
                "scrapedAt": scraped_at,
                "source": "scrapy-github",
                "totalRepos": total,
                "projects": projects,
            }
            out.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
            db.record_publish(conn, slug, len(projects), total)
            published += 1
            print(f"✓ {slug:<14} {len(projects)} projects")
    finally:
        conn.close()

    print(f"\nPublished {published}/{len(domains)} domains → {DATA_DIR}")


if __name__ == "__main__":
    main()
