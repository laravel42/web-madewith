"""Gallery copy (title, hero, footer text per technology) lives in three places that must agree:
src/data/config/<slug>.json (read by the build), server/.data/config/<slug>.json (the API server's
copy, which the admin's gallery editor loads and saves) and the domain_settings table. A text
change is applied to all three.

    changed = apply_everywhere(lambda text: text.replace(a, b), apply=True)
"""
from __future__ import annotations

from typing import Callable

from . import paths


def apply_everywhere(transform: Callable[[str], str], apply: bool) -> dict[str, list[str]]:
    """Run `transform` over each store's raw JSON text (so formatting is untouched); returns the
    slugs changed per store. The database is skipped when it cannot be reached."""
    changed: dict[str, list[str]] = {"site": [], "server": [], "database": []}
    for store, folder in (("site", paths.GALLERY_COPY), ("server", paths.SERVER_COPY)):
        for f in sorted(folder.glob("*.json")) if folder.exists() else []:
            text = f.read_text(encoding="utf-8")
            new = transform(text)
            if new != text:
                changed[store].append(f.stem)
                if apply:
                    f.write_text(new, encoding="utf-8")
    try:
        import sys
        sys.path.insert(0, str(paths.WORKERS / "projects"))
        from madewith_scraper import db
        conn = db.connect()
    except Exception:  # noqa: BLE001 — no database here: the files are still fixed
        changed.pop("database")
        return changed
    try:
        cur = conn.cursor()
        cur.execute("SELECT slug, data::text AS d FROM domain_settings")
        for row in cur.fetchall():
            new = transform(row["d"])
            if new != row["d"]:
                changed["database"].append(row["slug"])
                if apply:
                    cur.execute("UPDATE domain_settings SET data = %s::jsonb, updated_at = now() WHERE slug = %s", (new, row["slug"]))
        if apply:
            conn.commit()
    finally:
        conn.close()
    return changed
