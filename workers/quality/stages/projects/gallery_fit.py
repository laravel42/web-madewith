"""gallery-fit: is each project really made with (or for) the technology of the gallery it is in?

Candidates are listings whose own text, topics, stack and languages never name the gallery's
technology (Next.js in Express because its monorepo has express as a dev dependency). Each goes to
Claude with the classifier's evidence for the pair (classify_tech.classify: which manifest depends
on the tech, dev-only or not, config files) and the project's description, topics and README opening:

  built — made with it (a runtime dependency of the product)
  works — made for it or integrates with it (plugin, adapter, theme, client)
  no    — only a dev/test/example/tooling dependency, or unrelated

Verdicts are kept in workers/logs/quality/gallery-fit.jsonl (a pair judged once is not sent again;
a later line for the same pair, such as a person's correction, wins). With --apply each "no" pair is
rejected in repository_technologies with manual_override (no classifier run brings it back) and
taken off the gallery; its page redirects to the repo's page elsewhere, or answers 404.
"""
from __future__ import annotations

import json
import re
import sys
from concurrent.futures import ThreadPoolExecutor

from ... import paths
from ...judge import judge
from ..base import Context, Result

DESCRIPTION = "projects listed in a gallery whose technology they do not use (Claude-judged)"
WRITES = True
LOG = paths.LOGS / "gallery-fit.jsonl"
LEGACY_LOG = paths.WORKERS / "logs" / "seo" / "gallery-fit.jsonl"
BATCH = 12
PROMPT = """You check entries of a website that lists open-source projects by the technology they are built with ("made with React", "made with Express"). Each entry below puts a GitHub project in a technology's gallery. Decide, for each, whether it belongs there.

Answer per entry:
- "built": the project is made with that technology (a runtime dependency of the product itself, e.g. its web UI is React, its server is Express).
- "works": the project is made for that technology or integrates with it (a plugin, adapter, theme, SDK, client, connector), so a visitor of that gallery would want it.
- "no": the technology is only a dev, test, docs-site, example or build-tooling dependency, one internal package among many, or unrelated. A visitor of that gallery would be misled.

Use the evidence given (dependency hits say which manifest and whether dev-only) and what you know about well-known projects. When in doubt between "built"/"works" and "no", prefer keeping it ("built" or "works"): only say "no" when you are confident.

Reply with JSON only, no prose: [{"id": <id>, "verdict": "built"|"works"|"no", "reason": "<under 20 words>"}, ...]

Entries:
{entries}"""


def norm(s: str) -> str:
    return re.sub(r"[^a-z0-9]", "", str(s).lower())


def verdicts() -> dict[tuple[str, str], dict]:
    out = {}
    for f in (LEGACY_LOG, LOG):
        if f.exists():
            for line in f.read_text().splitlines():
                if line.strip():
                    v = json.loads(line)
                    out[(v["gallery"], v["repo"].lower())] = v
    return out


def candidates(ctx: Context) -> list[dict]:
    domains = {d["slug"]: d for d in json.loads(paths.DOMAIN_CATALOG.read_text())}
    out = []
    for e in ctx.catalog.entries():
        d = domains.get(e.gallery)
        if not d:
            continue
        keys = {norm(k) for k in (e.gallery, d.get("techName", "")) if k}
        p = e.project
        hay = " ".join([str(p.get(k) or "") for k in ("desc", "descriptionMd", "long1", "long2", "fullName")]
                       + [str(x) for x in (p.get("topics") or []) + (p.get("stack") or [])]
                       + [l.get("name", "") for l in (p.get("langs") or [])])
        if not any(k in norm(hay) for k in keys):
            out.append({"gallery": e.gallery, "tech": d.get("techName") or e.gallery, "repo": e.repo,
                        "stars": int(p.get("stars") or 0), "desc": p.get("desc") or ""})
    return out


def with_evidence(cands: list[dict]) -> list[dict]:
    sys.path.insert(0, str(paths.WORKERS / "projects"))
    import classify_tech as ct
    from madewith_scraper import db
    conn = db.connect()
    try:
        names, _ = ct.load_galleries()
        ct.load_gallery_topics(conn, names)
        repos = ct.load_repos(conn, sorted({c["repo"] for c in cands}))
    finally:
        conn.close()
    for c in cands:
        r = repos.get(c["repo"].lower())
        if not r:
            c["evidence"] = ["not in the database"]
            continue
        v = ct.classify(r, c["gallery"], names.get(c["gallery"], c["tech"]))
        c.update(classifier=f"{v.status} ({v.score})", evidence=v.evidence, topics=r.topics[:15],
                 languages=sorted(r.langs, key=lambda k: -r.langs[k])[:5],
                 readme=re.sub(r"\s+", " ", re.sub(r"<[^>]+>|!\[[^\]]*\]\([^)]*\)", " ", r.readme or ""))[:700])
    return cands


def judge_batch(batch: list[dict], model: str) -> list[dict]:
    items = [{"project": c["repo"], "gallery_technology": c["tech"], "stars": c["stars"], "description": c["desc"][:300],
              "topics": c.get("topics"), "languages": c.get("languages"), "classifier_evidence": c.get("evidence"),
              "readme_start": c.get("readme", "")} for c in batch]
    return [{"gallery": batch[v["id"]]["gallery"], "repo": batch[v["id"]]["repo"], "stars": batch[v["id"]]["stars"],
             "classifier": batch[v["id"]].get("classifier"), "verdict": v.get("verdict"), "reason": v.get("reason", ""),
             "source": f"claude:{model}"}
            for v in judge(PROMPT, items, model, caller="quality.gallery_fit")]


def reject(rows: list[dict]) -> None:
    sys.path.insert(0, str(paths.WORKERS / "projects"))
    from madewith_scraper.domains import technology_slug
    from madewith_scraper import db
    conn = db.connect()
    try:
        with conn.cursor() as cur:
            for v in rows:
                cur.execute("""UPDATE repository_technologies rt SET status = 'rejected',
                                 manual_override = true, override_source = 'claude-gallery-check',
                                 evidence = (COALESCE(rt.evidence::jsonb, '[]'::jsonb) || to_jsonb(%s::text))::json
                               FROM repositories r, technologies t
                               WHERE rt.repository_id = r.id AND rt.technology_id = t.id
                                 AND lower(r.full_name) = %s AND t.slug = %s AND rt.status <> 'rejected'""",
                            (f"claude gallery check: {v['reason']}", v["repo"].lower(), technology_slug(v["gallery"])))
        conn.commit()
    finally:
        conn.close()


def run(ctx: Context) -> Result:
    r = Result("projects.gallery-fit")
    known = verdicts()
    todo = sorted((c for c in candidates(ctx) if (c["gallery"], c["repo"].lower()) not in known), key=lambda c: -c["stars"])
    if ctx.limit:
        todo = todo[:ctx.limit]
    if todo and ctx.options.get("no_judge"):
        r.add("waiting", pairs=len(todo))
        ctx.log(f"{len(todo)} pairs wait for a verdict (--no-judge)")
    elif todo:
        ctx.log(f"{len(todo)} new pairs to judge")
        todo = with_evidence(todo)
        batches = [todo[i:i + BATCH] for i in range(0, len(todo), BATCH)]

        def safe(b):
            try:
                return judge_batch(b, ctx.model)
            except Exception as e:  # noqa: BLE001 — a failed batch is judged on the next run
                ctx.log(f"batch failed: {e}")
                return []
        LOG.parent.mkdir(parents=True, exist_ok=True)
        with ThreadPoolExecutor(max_workers=int(ctx.options.get("workers") or 4)) as pool:
            for rows in pool.map(safe, batches):
                for v in rows:
                    known[(v["gallery"], v["repo"].lower())] = v
                    r.add(f"judged_{v['verdict']}", repo=v["repo"], gallery=v["gallery"], reason=v["reason"])
                with LOG.open("a") as fh:
                    fh.writelines(json.dumps(v, ensure_ascii=False) + "\n" for v in rows)
    live = {(e.gallery, e.key) for e in ctx.catalog.entries()}
    out = [v for k, v in known.items() if v.get("verdict") == "no" and k in live]
    for v in out:
        r.add("to_remove", repo=v["repo"], gallery=v["gallery"], reason=v["reason"])
    if ctx.apply and out:
        reject(out)
        ctx.catalog.remove({(v["gallery"], v["repo"]) for v in out})
    r.summary = (f"{sum(n for k, n in r.counts.items() if k.startswith('judged_'))} pairs judged; "
                 f"{len(out)} listed in a gallery they do not belong to{' (removed)' if ctx.apply and out else ''}")
    return r
