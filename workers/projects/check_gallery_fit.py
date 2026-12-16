"""Second opinion, from Claude (the `claude` CLI, Sonnet by default), on gallery entries whose own
text, topics, stack and languages never name the gallery's technology: Next.js in the Express
gallery because its monorepo has express as a dev dependency, Bun in Preact because one internal
package uses it.

Each candidate goes to Claude with the classifier's evidence for the pair (classify_tech.classify:
which manifest depends on the tech, dev-only or not, config files, README mentions) and the
project's description, topics and README opening. Claude answers per pair:

  built — made with the technology (a real runtime dependency of the product)
  works — made for it or integrates with it (plugin, adapter, theme, client)
  no    — the tech is only a dev/test/example/tooling dependency, or unrelated

    workers/.venv/bin/python workers/projects/check_gallery_fit.py --dry-run --limit 20   # judge a few, print
    workers/.venv/bin/python workers/projects/check_gallery_fit.py                        # judge every candidate
    workers/.venv/bin/python workers/projects/check_gallery_fit.py --apply                # act on the "no" verdicts

Verdicts are kept in workers/logs/seo/gallery-fit.jsonl (judged pairs are skipped on the next
run). --apply marks each "no" pair rejected in repository_technologies (publish.py then leaves it
out of that gallery for good) and removes it from the gallery file, its page redirecting to the
gallery; the project stays in its other galleries.
"""
from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import classify_tech as ct  # noqa: E402
from madewith_scraper import db  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "src" / "data"
LOG = ROOT / "workers" / "logs" / "seo" / "gallery-fit.jsonl"
REDIRECTS = DATA / "redirects.json"
BATCH = 12


def norm(s: str) -> str:
    return re.sub(r"[^a-z0-9]", "", str(s).lower())


def candidates() -> list[dict]:
    """(gallery, project) pairs whose own fields never name the gallery's technology."""
    cat = {d["slug"]: d for d in json.loads((ROOT / "src" / "config" / "domain-catalog.json").read_text())}
    out = []
    for f in sorted(DATA.glob("*.json")):
        slug = f.stem
        if slug not in cat:
            continue
        keys = {norm(k) for k in (slug, cat[slug].get("techName", "")) if k}
        for p in json.loads(f.read_text(encoding="utf-8")).get("projects", []):
            hay = " ".join([str(p.get(k) or "") for k in ("desc", "descriptionMd", "long1", "long2", "fullName")]
                           + [str(x) for x in (p.get("topics") or []) + (p.get("stack") or [])]
                           + [l.get("name", "") for l in (p.get("langs") or [])])
            if not any(k in norm(hay) for k in keys):
                out.append({"gallery": slug, "tech": cat[slug].get("techName") or slug, "repo": p["fullName"],
                            "stars": int(p.get("stars") or 0), "relation": p.get("relation"), "desc": p.get("desc") or ""})
    return out


def with_evidence(cands: list[dict]) -> list[dict]:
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
        c["classifier"] = f"{v.status} ({v.score})"
        c["evidence"] = v.evidence
        c["topics"] = r.topics[:15]
        c["languages"] = sorted(r.langs, key=lambda k: -r.langs[k])[:5]
        c["readme"] = re.sub(r"\s+", " ", re.sub(r"<[^>]+>|!\[[^\]]*\]\([^)]*\)", " ", r.readme or ""))[:900]
    return cands


PROMPT = """You check entries of a website that lists open-source projects by the technology they are built with ("made with React", "made with Express"). Each entry below puts a GitHub project in a technology's gallery. Decide, for each, whether it belongs there.

Answer per entry:
- "built": the project is made with that technology (a runtime dependency of the product itself, e.g. its web UI is React, its server is Express).
- "works": the project is made for that technology or integrates with it (a plugin, adapter, theme, SDK, client, connector), so a visitor of that gallery would want it.
- "no": the technology is only a dev, test, docs-site, example or build-tooling dependency, one internal package among many, or unrelated. A visitor of that gallery would be misled.

Use the evidence given (dependency hits say which manifest and whether dev-only) and what you know about well-known projects. When in doubt between "built"/"works" and "no", prefer keeping it ("built" or "works"): only say "no" when you are confident.

Reply with JSON only, no prose: [{{"id": <id>, "verdict": "built"|"works"|"no", "reason": "<under 20 words>"}}, ...]

Entries:
{entries}"""


def judge(batch: list[dict], model: str) -> list[dict]:
    entries = []
    for i, c in enumerate(batch):
        entries.append(json.dumps({
            "id": i, "project": c["repo"], "gallery_technology": c["tech"], "stars": c["stars"],
            "description": c["desc"][:300], "topics": c.get("topics"), "languages": c.get("languages"),
            "classifier_evidence": c.get("evidence"), "readme_start": c.get("readme", "")[:700],
        }, ensure_ascii=False))
    prompt = PROMPT.format(entries="\n".join(entries))
    r = subprocess.run(["claude", "-p", "--model", model, "--output-format", "json", "--tools", ""],
                       input=prompt, capture_output=True, text=True, timeout=600)
    try:
        text = json.loads(r.stdout).get("result", "")
    except json.JSONDecodeError:
        raise RuntimeError(f"claude failed: {(r.stderr or r.stdout)[:300]}")
    m = re.search(r"\[.*\]", text, re.S)
    if not m:
        raise RuntimeError(f"no JSON in reply: {text[:200]}")
    out = []
    for v in json.loads(m.group(0)):
        c = batch[int(v["id"])]
        out.append({"gallery": c["gallery"], "repo": c["repo"], "stars": c["stars"], "relation": c["relation"],
                    "classifier": c.get("classifier"), "verdict": v.get("verdict"), "reason": v.get("reason", "")})
    return out


def done() -> dict[tuple[str, str], dict]:
    if not LOG.exists():
        return {}
    rows = [json.loads(l) for l in LOG.read_text().splitlines() if l.strip()]
    return {(r["gallery"], r["repo"].lower()): r for r in rows}


def apply(verdicts: list[dict], dry: bool) -> None:
    no = [v for v in verdicts if v["verdict"] == "no"]
    by_gallery: dict[str, set[str]] = {}
    for v in no:
        by_gallery.setdefault(v["gallery"], set()).add(v["repo"].lower())
    print(f"{len(no)} pairs to take out of {len(by_gallery)} galleries{' (dry run)' if dry else ''}")
    if dry:
        return
    conn = db.connect()
    try:
        with conn.cursor() as cur:
            for v in no:
                cur.execute("""UPDATE repository_technologies rt SET status = 'rejected',
                                 manual_override = true, override_source = 'claude-gallery-check',
                                 evidence = (COALESCE(rt.evidence::jsonb, '[]'::jsonb) || to_jsonb(%s::text))::json
                               FROM repositories r, technologies t
                               WHERE rt.repository_id = r.id AND rt.technology_id = t.id
                                 AND lower(r.full_name) = %s AND t.slug = %s""",
                            (f"claude gallery check: {v['reason']}", v["repo"].lower(), ct.technology_slug(v["gallery"])))
        conn.commit()
    finally:
        conn.close()
    redirects = json.loads(REDIRECTS.read_text(encoding="utf-8")) if REDIRECTS.exists() else {}
    removed = 0
    for slug, names in by_gallery.items():
        path = DATA / f"{slug}.json"
        data = json.loads(path.read_text(encoding="utf-8"))
        keep = []
        for p in data["projects"]:
            if p["fullName"].lower() in names:
                redirects[f"/{slug}/project/{p['slug']}/"] = {"repo": p["fullName"], "to": f"/{slug}/"}
                removed += 1
            else:
                keep.append(p)
        data["projects"] = keep
        path.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")
    REDIRECTS.write_text(json.dumps(redirects, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"removed {removed} gallery entries; marked rejected in the database; pages redirect to their gallery")


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--model", default="sonnet")
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--workers", type=int, default=4)
    ap.add_argument("--dry-run", action="store_true", help="judge without saving verdicts, or with --apply list without changing")
    ap.add_argument("--apply", action="store_true", help="act on the stored 'no' verdicts")
    args = ap.parse_args()

    if args.apply:
        apply(list(done().values()), args.dry_run)
        return 0

    seen = done()
    cands = [c for c in candidates() if (c["gallery"], c["repo"].lower()) not in seen]
    cands.sort(key=lambda c: -c["stars"])
    if args.limit:
        cands = cands[:args.limit]
    print(f"{len(cands)} pairs to judge ({len(seen)} already judged)", flush=True)
    cands = with_evidence(cands)
    batches = [cands[i:i + BATCH] for i in range(0, len(cands), BATCH)]
    LOG.parent.mkdir(parents=True, exist_ok=True)
    tally: dict[str, int] = {}
    finished = 0

    def run(b):
        for attempt in range(2):
            try:
                return judge(b, args.model)
            except Exception as e:  # noqa: BLE001
                err = e
        print(f"  batch failed: {err}", flush=True)
        return []

    with ThreadPoolExecutor(max_workers=args.workers) as pool:
        for res in pool.map(run, batches):
            finished += 1
            for v in res:
                tally[v["verdict"]] = tally.get(v["verdict"], 0) + 1
                if args.dry_run or v["verdict"] == "no":
                    print(f"  {v['verdict']:<5} {v['gallery']:<12} {v['repo']} — {v['reason']}", flush=True)
            if not args.dry_run and res:
                with LOG.open("a") as fh:
                    fh.writelines(json.dumps(v, ensure_ascii=False) + "\n" for v in res)
            print(f"[{finished}/{len(batches)}] {tally}", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
