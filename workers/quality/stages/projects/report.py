"""projects.report: one picture of project quality: what is published, license coverage, what the
classifiers decided and what published texts get wrong (rules.check).
Every problem lists the affected records, so it can be fixed, not only counted."""
from __future__ import annotations

import sys
from collections import Counter

from ... import paths, rules
from ..base import Context, Result

DESCRIPTION = "catalog, licenses, classifier verdicts and project text problems"
WRITES = False
FIELDS = ("desc", "descriptionMd", "seoTitle", "seoDescription")


def database(live: set[str], shown: dict[str, str]) -> dict:
    sys.path.insert(0, str(paths.WORKERS / "projects"))
    from madewith_scraper import db
    conn = db.connect()
    try:
        cur = conn.cursor()
        cur.execute("SELECT status, count(*) AS n FROM repository_technologies GROUP BY status")
        pairs = {r["status"]: r["n"] for r in cur.fetchall()}
        cur.execute("SELECT coalesce(override_source, 'manual') AS s, count(*) AS n FROM repository_technologies WHERE manual_override GROUP BY 1")
        overrides = {r["s"]: r["n"] for r in cur.fetchall()}
        cur.execute("""SELECT count(*) AS repositories,
                              count(*) FILTER (WHERE (metadata::jsonb -> 'github_gone') IS NOT NULL) AS gone_on_github,
                              count(*) FILTER (WHERE github_repository_id < 0) AS synthetic_ids,
                              count(*) FILTER (WHERE archived) AS archived,
                              count(*) FILTER (WHERE (metadata::jsonb ->> 'duplicate_of') IS NOT NULL) AS alias_rows
                       FROM repositories""")
        stats = dict(cur.fetchone())
        # The same GitHub repository published twice: an alias row (old name) that is live, or two
        # live rows sharing a real id.
        cur.execute("SELECT lower(full_name) AS name, metadata::jsonb ->> 'duplicate_of' AS of FROM repositories WHERE (metadata::jsonb ->> 'duplicate_of') IS NOT NULL")
        aliases = [x for x in cur.fetchall() if x["name"] in live and x["name"] != (x["of"] or "").lower()]
        live_alias = [x for x in aliases if (x["of"] or "").lower() in live]
        # Published once under the name before a rename and still shown with it (projects.identity
        # shows the current name; `shown` maps a repo key to the GitHub URL its pages link to).
        cur.execute("""SELECT lower(full_name) AS name, COALESCE(metadata::jsonb ->> 'github_name', metadata::jsonb ->> 'duplicate_of') AS of
                       FROM repositories WHERE COALESCE(metadata::jsonb ->> 'github_name', metadata::jsonb ->> 'duplicate_of') IS NOT NULL""")
        stale = [x for x in cur.fetchall() if x["name"] in live and x["of"] and x["name"] != x["of"].lower()
                 and shown.get(x["name"], "").lower() != f"https://github.com/{x['of']}".lower()]
        stats["published_under_old_name"] = len(stale)
        stats["published_under_old_name_examples"] = [f"{x['name']} → {x['of']}" for x in stale][:25]
        cur.execute("""SELECT github_repository_id, array_agg(lower(full_name)) AS names FROM repositories
                       WHERE github_repository_id > 0 GROUP BY 1 HAVING count(*) > 1""")
        shared = [x for x in cur.fetchall() if sum(n in live for n in x["names"]) > 1]
        stats["published_duplicate_identities"] = len(live_alias) + len(shared)
        stats["published_duplicate_examples"] = [x["name"] for x in live_alias[:10]] + [", ".join(x["names"]) for x in shared[:10]]
        return {"pairs": pairs, "manualOverrides": overrides, **stats}
    finally:
        conn.close()


def run(ctx: Context) -> Result:
    cat = ctx.catalog
    repos = cat.repos()
    first = {k: v[0] for k, v in repos.items()}
    r = Result("projects.report")
    excepted = rules.exceptions()
    import json  # noqa: PLC0415
    names = {d["slug"]: d.get("techName") or d["slug"] for d in json.loads(paths.DOMAIN_CATALOG.read_text())}
    kinds = Counter(rules.license_kind(cat.effective(e).get("license")) for e in first.values())
    for key, e in first.items():
        p = cat.effective(e)
        for field in FIELDS:
            subject = [*(p.get("topics") or []), *(x.gallery for x in repos[key]), *(names.get(x.gallery, "") for x in repos[key])]
            for code, detail in rules.check(p.get(field) or "", name=p.get("name") or "", license=p.get("license"), subject=subject):
                if f"{code}|project:{key}:{field}" in excepted:
                    continue
                r.add(code, repo=e.repo, field=field, detail=detail)
    relations = Counter(e.project.get("relation") or "listed" for v in repos.values() for e in v)
    r.counts = {"repos": len(repos), "pages": sum(len(v) for v in repos.values()),
                "pages_built": relations["built"], "pages_works": relations["works"], "pages_listed": relations["listed"],
                "reposInSeveralGalleries": sum(1 for v in repos.values() if len(v) > 1),
                "license_spdx": kinds["spdx"], "license_custom": kinds["custom"], "license_none": kinds["none"],
                **{f"text_{k}": v for k, v in r.counts.items()}}
    try:
        db_stats = database(set(repos), {k: v[0].project.get("repoUrl") or "" for k, v in repos.items()})
        r.items.insert(0, {"kind": "database", **db_stats})
        r.counts["published_duplicate_identities"] = db_stats["published_duplicate_identities"]
        r.counts["published_under_old_name"] = db_stats["published_under_old_name"]
    except Exception as e:  # noqa: BLE001
        db_stats = {"error": str(e)[:120]}
    texts = {k: v for k, v in r.counts.items() if k.startswith("text_")}
    r.summary = (f"{r.counts['repos']} repos on {r.counts['pages']} pages (built {relations['built']}, works {relations['works']}, "
                 f"tagged only {relations['listed']}); duplicate identities live: {r.counts.get('published_duplicate_identities', '?')}; licenses {kinds['spdx']} identified, "
                 f"{kinds['custom']} custom, {kinds['none']} none; text problems {texts or 'none'}")
    ctx.log(f"database: {db_stats}")
    return r
