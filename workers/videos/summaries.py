"""The video page's Summary tab: rules, a quality check, and a summary-only rewrite.

    workers/.venv/bin/python workers/videos/summaries.py --check          # list malformed summaries
    workers/.venv/bin/python workers/videos/summaries.py --fix [ID ...]   # rewrite them (all, or these)

enrich_transcripts.py writes the summary together with the chapters; some came
back as one callout box holding the whole document, a single section, or a few
lines. Those read badly on the page. `--fix` rewrites only the `summary` field
of src/data/transcripts/<id>.json from the video's existing clean transcription
(chapters and transcript are left alone), retrying until the result passes
summary_problems(). Uses the same LM Studio model as enrichment.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
import time
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "workers" / "utils"))
from content_skills import with_skills  # noqa: E402
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "utils"))
import llm_trace  # noqa: E402  every LLM call is logged with its full prompt (admin → Logs)
llm_trace.install()
OUT_DIR = ROOT / "src" / "data" / "transcripts"

SUMMARY_RULE = """- summary: a scannable Markdown "key concepts" document of 250-600 words. Start with the first `##`
  section (no `#` title: the page shows the video title). Use 3 to 6 `##` section headings in plain
  words (no numbering, no emoji anywhere in the summary), each followed by short paragraphs or bullet lists; **bold** key terms; put code, commands
  and identifiers in backticks (`__init__`, `self`, `npm run dev`). At most two short GitHub callouts
  (> [!TIP], > [!NOTE], > [!IMPORTANT]) for a single tip or warning each; never put a whole section,
  or the whole summary, inside a callout. Capture the most important concepts, decisions, examples,
  warnings and takeaways; add no facts absent from the speech."""

EMOJI = re.compile("[\U0001F000-\U0001FAFF\u2600-\u27BF\u2B00-\u2BFF\uFE0F\u20E3]")

_FORMAT = {"type": "json_schema", "json_schema": {"name": "summary", "schema": {
    "type": "object", "required": ["summary"], "properties": {"summary": {"type": "string", "minLength": 200}}}}}


def summary_problems(summary: str) -> list[str]:
    lines = [line for line in summary.splitlines() if line.strip()]
    if not lines:
        return ["empty"]
    problems = []
    quoted = sum(1 for line in lines if line.lstrip().startswith(">"))
    if quoted / len(lines) > 0.4:
        problems.append(f"{quoted} of {len(lines)} lines inside callouts")
    if len(re.findall(r"^#{2,3}\s", summary, re.M)) < 2:
        problems.append("fewer than 2 sections")
    if len(summary.split()) < 150:
        problems.append(f"only {len(summary.split())} words")
    if re.search(r"^#\s", summary, re.M):
        problems.append("a # title")
    if EMOJI.search(summary):
        problems.append("emoji")
    return problems


def summary_prompt(title: str, transcription: str, problems: list[str] | None = None) -> str:
    """The summary prompt, with the site's SEO skill guidelines in front (content_skills)."""
    return with_skills(_summary_prompt(title, transcription, problems), "video-summaries")


def _summary_prompt(title: str, transcription: str, problems: list[str] | None = None) -> str:
    fix = f"\nA previous attempt was rejected: {', '.join(problems)}. Fix that.\n" if problems else ""
    return f"""You write the Summary tab of a developer video page. Read the transcription of the video and
return JSON only: {{"summary": "<Markdown>"}}.

Requirements:
{SUMMARY_RULE}
{fix}
Video title: {title}

TRANSCRIPTION
{transcription[:60000]}
"""


def make_client() -> tuple[Any, str]:
    from dotenv import load_dotenv
    from openai import OpenAI

    load_dotenv(ROOT / ".env")
    base_url = os.getenv("VIDEO_LLM_URL") or os.getenv("LLM_BASE_URL") or "http://localhost:1234/v1"
    if not base_url.rstrip("/").endswith("/v1"):
        base_url = base_url.rstrip("/") + "/v1"
    if not any(h in base_url for h in ("localhost", "127.0.0.1")) and not os.getenv("LLM_ALLOW_REMOTE"):
        raise SystemExit(f"{base_url} is not LM Studio on this machine; set LLM_ALLOW_REMOTE=1 to override")
    model = os.getenv("ENRICH_MODEL") or os.getenv("LLM_MODEL") or "openai/gpt-oss-20b"
    return OpenAI(api_key=os.getenv("LLM_API_KEY") or "lm-studio", base_url=base_url), model


def regenerate_summary(client: Any, model: str, title: str, transcription: str,
                       attempts: int = 4, log: Any = print) -> str:
    """A summary for this transcription that passes summary_problems(); raises if none does."""
    problems: list[str] | None = None
    for attempt in range(attempts):
        try:
            response = client.chat.completions.create(
                model=model, max_tokens=8000, response_format=_FORMAT,
                messages=[{"role": "user", "content": summary_prompt(title, transcription, problems)}])
            raw = response.choices[0].message.content or ""
            summary = str(json.loads(raw[raw.find("{"): raw.rfind("}") + 1]).get("summary", "")).strip()
        except Exception as exc:  # noqa: BLE001 - retried below
            log(f"    attempt {attempt + 1}: {type(exc).__name__}: {str(exc)[:120]}")
            time.sleep(2)
            continue
        problems = summary_problems(summary)
        if not problems:
            return summary
        log(f"    attempt {attempt + 1}: {', '.join(problems)}")
    raise ValueError(f"no acceptable summary after {attempts} attempts ({', '.join(problems or ['errors'])})")


def video_titles() -> dict[str, str]:
    titles: dict[str, str] = {}
    for path in (ROOT / "src" / "data" / "videos").glob("*.json"):
        for video in json.loads(path.read_text(encoding="utf-8")).get("videos", []):
            titles.setdefault(video["id"], video.get("title", video["id"]))
    return titles


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("ids", nargs="*", help="video ids to rewrite (default: every malformed summary)")
    group = ap.add_mutually_exclusive_group(required=True)
    group.add_argument("--check", action="store_true")
    group.add_argument("--fix", action="store_true")
    args = ap.parse_args()

    titles = video_titles()
    paths = [OUT_DIR / f"{i}.json" for i in args.ids] if args.ids else sorted(OUT_DIR.glob("*.json"))
    bad = []
    for path in paths:
        data = json.loads(path.read_text(encoding="utf-8"))
        problems = summary_problems(data.get("summary") or "")
        if data.get("editedAt") and not args.ids:
            continue  # edited by hand in the control panel: only rewritten when asked by id
        if problems or args.ids:
            bad.append((path, data, problems))
    print(f"{len(bad)} of {len(paths)} summaries to {'rewrite' if args.fix else 'report'}")
    if args.check:
        for path, data, problems in bad:
            print(f"  {path.stem}  {titles.get(path.stem, '')[:60]}  — {', '.join(problems)}")
        return 0

    client, model = make_client()
    fixed = failed = 0
    for n, (path, data, problems) in enumerate(bad, 1):
        title = titles.get(path.stem, path.stem)
        print(f"[{n}/{len(bad)}] {path.stem}  {title[:60]}  ({', '.join(problems) or 'requested'})", flush=True)
        try:
            data["summary"] = regenerate_summary(client, model, title, data.get("transcription") or "")
        except ValueError as exc:
            failed += 1
            print(f"    FAILED: {exc}", flush=True)
            continue
        path.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        fixed += 1
        print(f"    ok — {len(data['summary'].split())} words", flush=True)
    print(f"\n{fixed} rewritten, {failed} failed")
    return 0 if not failed else 1


if __name__ == "__main__":
    sys.exit(main())
