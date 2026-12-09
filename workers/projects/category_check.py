#!/usr/bin/env python3
"""Confirm or correct a project's category with the LLM, from its drafted description.

The keyword classifier only sees the GitHub name, description and topics. Once
a project's description is drafted (discovery_worker.py), this reads that
description and asks the model whether the category fits; if another one
clearly fits better, the project is reclassified. Verdicts are kept in
src/config/project-categories.json (madewith_scraper/ai_categories.py) and
applied at every publish; a category edited by hand in the admin still wins.

discovery_worker.py runs the check right after it stores a description. This
script also checks the projects already on the site (resumable: projects
already checked are skipped unless --recheck):

    workers/.venv/bin/python workers/projects/category_check.py --limit 200
    ... --category Other --limit 500      # start with the catch-all
    ... --gallery laravel vue             # some galleries only
    ... --repo owner/name --dry-run       # one project, change nothing
    ... --moved-into Real-time Authentication   # re-judge earlier moves after a prompt change
    ... --gateway --limit 5000            # Neon AI Gateway (gpt-oss-20b), 16 at a time

By default it takes the projects most likely to be wrong first: Other, then the
weakest keyword matches. Reclassified projects are written straight into
src/data/<gallery>.json, so no publish is needed to see them.
"""
from __future__ import annotations

import argparse
import json
import os
import signal
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import date
from pathlib import Path
from typing import Any

from dotenv import load_dotenv
from openai import OpenAI

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
DATA_DIR = ROOT / "src" / "data"
CATEGORIES_FILE = ROOT / "src" / "config" / "categories.json"
OVERRIDES_FILE = ROOT / "src" / "config" / "project-overrides.json"
sys.path.insert(0, str(HERE))
load_dotenv(ROOT / ".env", override=True)

from madewith_scraper import ai_categories  # noqa: E402
from madewith_scraper.classify_engine import classify_detailed  # noqa: E402
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "utils"))
import llm_trace  # noqa: E402  every LLM call is logged with its full prompt (admin → Logs)
llm_trace.install()

LLM_BASE_URL = os.getenv("LLM_BASE_URL") or "http://localhost:1234/v1"
LLM_MODEL = os.getenv("LLM_MODEL") or "openai/gpt-oss-20b"
LLM_API_KEY = os.getenv("LLM_API_KEY") or "lm-studio"
README_CHARS = 3000

PROMPT = """You file open-source projects into the categories of MadeWithWhat, a directory of projects
grouped by the technology they are built with. Pick the one category that best says what this project is,
for someone browsing the directory.

Categories:
{categories}

How to choose:
- Judge by the project's main purpose, not by technologies it uses or features it mentions in passing.
- A specific category (E-commerce, Authentication, SaaS, Real-time, Dashboards, Testing, APIs, Blogs, Mobile,
  AI & ML, UI Kits, Docs) beats a generic one (Apps, Libraries, Templates, Examples, DevTools) only when the
  project itself is that thing: a shop engine is E-commerce, an auth library or identity server is
  Authentication, a chat server or sync engine is Real-time, an admin panel is Dashboards. An app that merely
  has a login, a live feed, a checkout, a chart or an AI feature is still Apps; a demo of one is Examples.
- Use only what the description says: do not call something a CLI, a library or an app unless it is one.
- Apps are complete applications people run or self-host. Templates are starters meant to be copied as the
  base of a new project. Examples are demos, tutorials, courses and sample code for learning. Libraries are
  packages, plugins and modules added to another project. DevTools are CLIs and utilities for developers.
- Docs covers documentation, books, cheat sheets, curated or "awesome" lists and interview-prep collections.
- Mobile is for mobile apps and mobile frameworks, not for content about mobile development.
- AI & ML when working with models, LLMs or agents is the point of the project.
- Other only when no category fits at all.
- The project is currently filed under "{current}". Keep it when it is a reasonable fit; change it only when
  another category is clearly better.

Project: {name} ({full_name}), listed under {gallery}
Topics: {topics}
Summary: {abstract}

Description:
{readme}

Answer with the category and one short sentence saying why."""


def category_defs() -> list[dict[str, Any]]:
    return json.loads(CATEGORIES_FILE.read_text(encoding="utf-8"))["categories"]


GATEWAY_MODEL = "gpt-oss-20b"


def make_client(gateway: bool = False) -> OpenAI:
    """The local LM Studio server (as the description writer), or with gateway=True the
    Neon AI Gateway (NEON_AI_GATEWAY_BASE_URL/TOKEN from `neon env pull`), which takes
    many requests at once and bills prepaid Neon credits."""
    if gateway:
        base, token = os.getenv("NEON_AI_GATEWAY_BASE_URL"), os.getenv("NEON_AI_GATEWAY_TOKEN")
        if not base or not token:
            sys.exit("NEON_AI_GATEWAY_BASE_URL / NEON_AI_GATEWAY_TOKEN are missing from .env (neon env pull).")
        return OpenAI(api_key=token, base_url=base.rstrip("/") + "/v1", max_retries=4)
    # The llm.laravel42.com edge rejects the openai-python User-Agent, so send another one.
    return OpenAI(api_key=LLM_API_KEY, base_url=LLM_BASE_URL,
                  default_headers={"User-Agent": "MadeWithWhat-CategoryCheck/1.0"})


# Models that answered "structured output is not supported": asked for plain JSON instead.
_NO_SCHEMA: set[str] = set()


def check_category(client: OpenAI, *, name: str, full_name: str, gallery: str, topics: list[str] | None,
                   abstract: str, readme: str, current: str, model: str = LLM_MODEL,
                   retries: int = 3) -> dict[str, Any] | None:
    """{"category", "reason", "changed"} from the drafted description, or None when the model fails."""
    defs = category_defs()
    labels = [d["label"] for d in defs]
    prompt = PROMPT.format(
        categories="\n".join(f"- {d['label']}: {d['blurb']}" for d in defs),
        current=current, name=name, full_name=full_name, gallery=gallery or "its technology",
        topics=", ".join(topics or []) or "none", abstract=(abstract or "").strip() or "none",
        readme=(readme or "").strip()[:README_CHARS] or "none",
    )
    schema = {
        "type": "object",
        "properties": {"category": {"type": "string", "enum": labels}, "reason": {"type": "string"}},
        "required": ["category", "reason"],
        "additionalProperties": False,
    }
    for attempt in range(retries):
        try:
            if model in _NO_SCHEMA:
                # Plain JSON in the text; the category is still checked against the list below.
                # (These models also reject a temperature setting.)
                response = client.chat.completions.create(
                    model=model, max_tokens=400,
                    messages=[{"role": "user", "content": prompt + '\n\nReply with only this JSON: {"category": "<one category>", "reason": "<one sentence>"}'}])
                text = response.choices[0].message.content or ""
                out = json.loads(text[text.find("{"):text.rfind("}") + 1])
            else:
                try:
                    response = client.chat.completions.create(
                        model=model, messages=[{"role": "user", "content": prompt}], temperature=0, max_tokens=1500,
                        response_format={"type": "json_schema", "json_schema": {"name": "category", "strict": True, "schema": schema}},
                    )
                except Exception as exc:  # noqa: BLE001
                    # Newer Claude models on the Neon AI Gateway reject structured output.
                    if "Structured output is not supported" in str(exc):
                        _NO_SCHEMA.add(model)
                        continue
                    raise
                out = json.loads(response.choices[0].message.content or "")
            category = out.get("category")
            if category in labels:
                return {"category": category, "reason": str(out.get("reason") or "").strip(),
                        "changed": category != current}
        except Exception as exc:  # noqa: BLE001 — a bad answer or a hiccup: retry, then give up quietly
            print(f"  category check attempt {attempt + 1} for {full_name} failed: {exc}", file=sys.stderr)
        time.sleep(2 * (attempt + 1))
    return None


def record(verdicts: dict[str, tuple[str, dict[str, Any]]], model: str = LLM_MODEL) -> None:
    """Save verdicts: {full name: (category before the check, check result)}."""
    today = date.today().isoformat()
    with ai_categories.updating() as store:
        for full_name, (was, result) in verdicts.items():
            entry: dict[str, Any] = {"category": result["category"], "model": model, "checked": today}
            if result["changed"]:
                entry.update({"was": was, "reason": result["reason"]})
            store[full_name.lower()] = entry


# --- backfill over the published catalog --------------------------------------

def gallery_files() -> list[tuple[Path, dict[str, Any], str]]:
    out = []
    for path in sorted(DATA_DIR.glob("*.json")):
        raw = path.read_text(encoding="utf-8")
        try:
            data = json.loads(raw)
        except json.JSONDecodeError:
            continue
        if isinstance(data, dict) and isinstance(data.get("projects"), list):
            out.append((path, data, raw))
    return out


def manual_categories() -> set[str]:
    try:
        overrides = json.loads(OVERRIDES_FILE.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return set()
    return {name for name, edit in overrides.items() if "category" in edit}


def apply_to_catalog(files: list[tuple[Path, dict[str, Any], str]], moves: dict[str, str]) -> int:
    """Write reclassified categories into the gallery files (same format, so the diff is only those lines)."""
    written = 0
    for path, data, raw in files:
        changed = False
        for p in data["projects"]:
            new = moves.get((p.get("fullName") or "").lower())
            if new and p.get("category") != new:
                p["category"] = new
                changed = True
        if changed:
            path.write_text(json.dumps(data, indent=2, ensure_ascii=False) + ("\n" if raw.endswith("\n") else ""),
                            encoding="utf-8")
            written += 1
    return written


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--gallery", nargs="*", default=[], help="only these gallery slugs")
    ap.add_argument("--repo", nargs="*", default=[], help="only these projects (owner/name)")
    ap.add_argument("--category", nargs="*", default=[], help="only projects currently in these categories")
    ap.add_argument("--limit", type=int, default=0, help="check at most this many projects (0: all)")
    ap.add_argument("--recheck", action="store_true", help="also check projects checked before")
    ap.add_argument("--moved-into", nargs="*", default=[], metavar="CATEGORY",
                    help="re-judge projects an earlier check moved into these categories, from their original "
                         "category (after a prompt change)")
    ap.add_argument("--dry-run", action="store_true", help="print the verdicts, save and change nothing")
    ap.add_argument("--gateway", action="store_true",
                    help=f"use the Neon AI Gateway ({GATEWAY_MODEL} unless --model) instead of LM Studio")
    ap.add_argument("--model", default=None, help=f"default: {LLM_MODEL} locally, {GATEWAY_MODEL} on the gateway")
    ap.add_argument("--workers", type=int, default=0, help="checks at once (default: 1 locally, 16 on the gateway)")
    args = ap.parse_args()
    args.model = args.model or (GATEWAY_MODEL if args.gateway else LLM_MODEL)
    workers = max(1, args.workers or (16 if args.gateway else 1))

    files = gallery_files()
    tech = {d["slug"]: d.get("techName") or d["slug"]
            for d in json.loads((ROOT / "src" / "config" / "domain-catalog.json").read_text(encoding="utf-8"))}
    checked = ai_categories.load()
    manual = manual_categories()
    wanted_repos = {r.lower() for r in args.repo}
    projects: dict[str, tuple[dict[str, Any], str]] = {}
    for _path, data, _raw in files:
        if args.gallery and data.get("slug") not in args.gallery:
            continue
        for p in data["projects"]:
            key = (p.get("fullName") or "").lower()
            entry = checked.get(key) or {}
            if args.moved_into:
                if not key or key in projects or key in manual or "was" not in entry or entry.get("category") not in args.moved_into:
                    continue
            elif (not key or key in projects or key in manual
                    or (wanted_repos and key not in wanted_repos)
                    or (args.category and p.get("category") not in args.category)
                    or (key in checked and not args.recheck and not wanted_repos)):
                continue
            projects[key] = (p, tech.get(data.get("slug"), data.get("slug") or ""))

    # Most likely wrong first: the catch-all, then the weakest keyword matches.
    def priority(item: tuple[str, tuple[dict[str, Any], str]]) -> tuple[int, float]:
        p = item[1][0]
        conf = classify_detailed(p.get("name"), p.get("desc"), p.get("topics"))["confidence"]
        return (0 if p.get("category") == "Other" else 1, conf)

    queue = sorted(projects.items(), key=priority)
    if args.limit:
        queue = queue[:args.limit]
    print(f"Checking {len(queue)} project(s) with {args.model}{' via the Neon AI Gateway' if args.gateway else ''}, "
          f"{workers} at a time{' (dry run)' if args.dry_run else ''}; {len(checked)} checked before.", flush=True)

    client = make_client(args.gateway)
    pending: dict[str, tuple[str, dict[str, Any]]] = {}
    moves: dict[str, str] = {}
    verdicts: dict[str, str] = {}
    confirmed = failed = 0
    started = time.time()

    def flush() -> None:
        if pending and not args.dry_run:
            record(pending, args.model)
        pending.clear()

    def judge(key: str, p: dict[str, Any], gallery: str) -> tuple[str, dict[str, Any], str, dict[str, Any] | None]:
        # --moved-into judges again from the category before the earlier move, so the
        # model is not anchored on the verdict being questioned.
        base = checked[key]["was"] if args.moved_into else (p.get("category") or "Other")
        result = check_category(client, name=p.get("name") or "", full_name=p.get("fullName") or key,
                                gallery=gallery, topics=p.get("topics"), abstract=p.get("desc") or "",
                                readme=p.get("descriptionMd") or "", current=base, model=args.model)
        return key, p, base, result

    # A stopped job (SIGTERM) saves what was checked, like Ctrl+C.
    signal.signal(signal.SIGTERM, lambda *_: (_ for _ in ()).throw(KeyboardInterrupt()))
    pool = ThreadPoolExecutor(max_workers=workers)
    try:
        futures = [pool.submit(judge, key, p, gallery) for key, (p, gallery) in queue]
        # Results are handled here, in one thread: the store and the counters need no locks.
        for i, future in enumerate(as_completed(futures), 1):
            key, p, base, result = future.result()
            shown = p.get("category") or "Other"
            if result is None:
                failed += 1
                continue
            pending[p.get("fullName") or key] = (base, result)
            # Every verdict goes to every gallery listing the project, so galleries
            # that disagreed (one said Testing, the rest DevTools) are brought in line.
            verdicts[key] = result["category"]
            if result["category"] != shown:
                moves[key] = result["category"]
                print(f"[{i}/{len(queue)}] {p.get('fullName')}: {shown} → {result['category']}"
                      f" — {result['reason']}", flush=True)
            else:
                confirmed += 1
            if len(pending) >= 25:
                flush()
            if i % 50 == 0:
                rate = (time.time() - started) / i
                print(f"  … {i} checked, {len(moves)} reclassified, ~{rate:.2f}s each", flush=True)
    except KeyboardInterrupt:
        print("\nInterrupted: saving what was checked.", flush=True)
    finally:
        pool.shutdown(wait=False, cancel_futures=True)
        flush()
        written = apply_to_catalog(files, verdicts) if verdicts and not args.dry_run else 0

    print(f"\n{confirmed} confirmed, {len(moves)} reclassified, {failed} failed"
          + (f"; {written} gallery file(s) updated" if written else "") + ".")
    return 1 if failed and not (confirmed or moves) else 0


if __name__ == "__main__":
    sys.exit(main())
