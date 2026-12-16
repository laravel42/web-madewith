"""identity: one repository, one record, one page.

1. Repos stored with a synthetic (negative) GitHub id are looked up by name; GitHub's numeric id
   never changes on a rename or transfer. With --apply the real id is stored (and the current
   GitHub name in metadata.github_name when it differs; full_name stays, since overrides, hidden
   projects and categories are keyed by it).
2. A synthetic row whose name resolves to an id another row already has is the same repository
   imported twice, under its old and current name (facebook/docusaurus and meta/docusaurus). When
   both are published, the old-name copy is hidden and its pages redirect to the current one.
   With --apply the old row also records what it duplicates (metadata.duplicate_of: the current
   name, metadata.duplicate_of_id: GitHub's id), so the alias is explicit in the database, not
   only in the hidden list. Rows are never deleted.
3. A repository published under the name it had before a rename or transfer is shown under its
   current owner/name, with its current GitHub link. fullName (the record's key) and the page URL
   stay as they are. The publisher does the same from now on (normalize.py, `_github_name`).
"""
from __future__ import annotations

import sys

from ... import github, paths
from ..base import Context, Result

DESCRIPTION = "real GitHub ids, and repos published under an old and a current name"
WRITES = True


def run(ctx: Context) -> Result:
    sys.path.insert(0, str(paths.WORKERS / "projects"))
    from madewith_scraper import db
    r = Result("projects.identity")
    conn = db.connect()
    try:
        cur = conn.cursor()
        cur.execute("SELECT id, full_name FROM repositories WHERE github_repository_id < 0 ORDER BY stars DESC NULLS LAST")
        rows = cur.fetchall()[: ctx.limit or None]
        cur.execute("SELECT github_repository_id FROM repositories WHERE github_repository_id > 0")
        used = {x["github_repository_id"] for x in cur.fetchall()}
        ctx.log(f"{len(rows)} repositories with a synthetic id")
        found = github.lookup([x["full_name"] for x in rows], "databaseId nameWithOwner",
                              progress=lambda i, n: ctx.log(f"{i}/{n}") if i % 5000 == 0 else None)
        duplicates: dict[str, str] = {}
        for row in rows:
            hit = found.get(row["full_name"])
            if not hit:
                r.add("not_found", repo=row["full_name"])
                continue
            gid, name = hit["databaseId"], hit["nameWithOwner"]
            if gid in used:
                duplicates[row["full_name"].lower()] = name.lower()
                if ctx.apply:
                    cur.execute("""UPDATE repositories SET updated_at = now(),
                                     metadata = (COALESCE(metadata::jsonb, '{}'::jsonb)
                                                 || jsonb_build_object('duplicate_of', %s::text, 'duplicate_of_id', %s::bigint))::json
                                   WHERE id = %s AND (metadata::jsonb ->> 'duplicate_of') IS DISTINCT FROM %s""",
                                (name, gid, row["id"], name))
                    r.add("alias_recorded" if cur.rowcount else "alias_known", repo=row["full_name"], current=name)
                continue
            used.add(gid)
            renamed = name.lower() != row["full_name"].lower()
            r.add("id_set", repo=row["full_name"], **({"githubName": name} if renamed else {}))
            if ctx.apply:
                cur.execute("""UPDATE repositories SET github_repository_id = %s, updated_at = now(),
                                 metadata = CASE WHEN %s THEN (COALESCE(metadata::jsonb, '{}'::jsonb)
                                            || jsonb_build_object('github_name', %s::text))::json ELSE metadata END
                               WHERE id = %s""", (gid, renamed, name, row["id"]))
        if ctx.apply:
            conn.commit()
        cur.execute("""SELECT lower(full_name) AS key, COALESCE(metadata::jsonb ->> 'github_name', metadata::jsonb ->> 'duplicate_of') AS current
                       FROM repositories WHERE COALESCE(metadata::jsonb ->> 'github_name', metadata::jsonb ->> 'duplicate_of') IS NOT NULL""")
        current_names = {x["key"]: x["current"] for x in cur.fetchall() if x["current"] and x["current"].lower() != x["key"]}
    finally:
        conn.close()
    for key, listings in ctx.catalog.repos().items():
        current = current_names.get(key)
        if not current or "/" not in current:
            continue
        owner, name = current.split("/", 1)
        want = {"name": name, "author": owner, "repoUrl": f"https://github.com/{current}"}
        if any(e.project.get(k) != v for e in listings for k, v in want.items()):
            r.add("shown_under_old_name", repo=key, current=current)
            if ctx.apply:
                for e in listings:
                    for k, v in want.items():
                        ctx.catalog.set_field(e, k, v)
    live = ctx.catalog.live()
    merge = {old: current for old, current in duplicates.items() if old != current and old in live and current in live}
    for old, current in sorted(merge.items()):
        r.add("published_twice", old=old, current=current)
    if ctx.apply and merge:
        ctx.catalog.hide(merge, redirect_repo=lambda e: merge[e.key])
    r.summary = (f"{r.counts.get('id_set', 0)} real ids found; {len(duplicates)} rows duplicate another; "
                 f"{r.counts.get('shown_under_old_name', 0)} repos shown under an old name{' (now current)' if ctx.apply else ''}; "
                 f"{len(merge)} repos published under an old and a current name{' (merged)' if ctx.apply and merge else ''}")
    return r
