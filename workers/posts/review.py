"""Editorial review of blog drafts: advice for the editor, who decides.

    workers/.venv/bin/python workers/posts/review.py             # verdicts for every draft
    workers/.venv/bin/python workers/posts/review.py <slug> ...  # verdicts for these drafts
    workers/.venv/bin/python workers/posts/review.py --apply     # old behaviour: act on the verdicts

Articles are written on request from the admin and published only when the
editor approves and schedules them (approve.py), so by default this script
changes nothing: it prints each verdict and logs it.

Each draft (frontmatter "draft: true", see approve.py) goes through:
  1. fixed rules: no "X is not affected" / "no new release" / advisory pieces,
     no emoji headings or placeholder text, no second article on a topic the
     blog already covers;
  2. an editor pass by the local model (LM Studio): would a developer searching
     for this be glad to land on it, is it specific to its technologies, does
     anything read as invented?
With --apply, a draft that passes both is published (the draft line is removed)
and any other is deleted. Verdicts are printed and appended to
workers/logs/blog-review.log.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
import time
from datetime import date, datetime
from pathlib import Path

from dotenv import load_dotenv
from openai import OpenAI

sys.path.insert(0, str(Path(__file__).resolve().parent))
from approve import DRAFT_LINE, ROOT, SITE, drafts, field, frontmatter  # noqa: E402
from content_factory import TECHNOLOGIES, gh_get  # noqa: E402
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "utils"))
import llm_trace  # noqa: E402  every LLM call is logged with its full prompt (admin → Logs)
llm_trace.install()

load_dotenv(ROOT / ".env", override=True)
LLM_BASE_URL = os.getenv("FACTORY_BASE_URL") or os.getenv("LLM_BASE_URL") or "http://localhost:1234/v1"
if not LLM_BASE_URL.rstrip("/").endswith("/v1"):
    LLM_BASE_URL = LLM_BASE_URL.rstrip("/") + "/v1"
LLM_MODEL = os.getenv("FACTORY_MODEL") or os.getenv("LLM_MODEL") or "openai/gpt-oss-20b"
LOG = ROOT / "workers" / "logs" / "blog-review.log"

BANNED_TOPIC = re.compile(
    r"not\s+affected|no\s+impact|unaffected|no\s+(new|formal)\s+(github\s+)?release|"
    r"security\s+(alert|briefing|advisory)|\bcve-\d{4}-\d+|\bghsa-|\badvisory\b",
    re.I,
)
PLACEHOLDER = re.compile(r"lorem ipsum|\bTODO\b|\[insert[^\]]*\]|<placeholder|\bxx\.xx\b|\{\{[^}]+\}\}", re.I)
BROKEN_IMAGE_HEADING = re.compile(r"^#{1,6}\s*!\[|^#!\[", re.M)
PLACEHOLDER_ALT = re.compile(r"!\[(descriptive alt text|alt text|image)\]", re.I)
CITATION = re.compile(r"(?<![\[!\w])\[(\d{1,2})\](?![(:\[])")
REFERENCE = re.compile(r"^\s*(\[\d{1,2}\]:|\[\d{1,2}\]\s|\d{1,2}\.\s)", re.M)
FAQ_HEADING = re.compile(r"^#{2,3}\s*(faq|frequently asked questions)\b", re.I | re.M)
EMOJI_HEADING = re.compile(r"^#{1,6}\s*[\U0001F000-\U0001FAFF☀-➿⬀-⯿]", re.M)
WORD = re.compile(r"[a-z0-9]+")
STOP = {"a", "an", "the", "and", "or", "for", "to", "of", "in", "on", "with", "vs", "guide", "how", "what", "your", "is", "it"}

FORMAT = {"type": "json_schema", "json_schema": {"name": "review", "schema": {
    "type": "object",
    "required": ["decision", "reasons"],
    "properties": {
        "decision": {"type": "string", "enum": ["publish", "reject"]},
        "reasons": {"type": "array", "items": {"type": "string"}},
    },
}}}


def title_words(title: str) -> set[str]:
    return {w for w in WORD.findall(title.lower()) if w not in STOP}


def published_articles() -> list[dict[str, str]]:
    out = []
    for path in SITE.rglob("*.md"):
        text = path.read_text(encoding="utf-8")
        if DRAFT_LINE.search(frontmatter(text) + "\n"):
            continue
        out.append({"slug": field(text, "slug"), "title": field(text, "title"),
                    "primary": field(text, "primaryTechnology"), "secondary": field(text, "secondaryTechnology"),
                    "category": field(text, "category")})
    return out


def rule_problems(text: str, published: list[dict[str, str]]) -> list[str]:
    title, slug = field(text, "title"), field(text, "slug")
    # Code samples legitimately hold {{ }} template syntax and TODO comments.
    body = re.sub(r"```.*?```", "", text.split("\n---\n", 1)[-1], flags=re.S)
    body = re.sub(r"`[^`\n]*`", "", body)
    problems = []
    if BANNED_TOPIC.search(f"{title} {slug}"):
        problems.append("advisory, 'not affected' or 'no release' piece")
    if EMOJI_HEADING.search(body):
        problems.append("emoji in a heading")
    if PLACEHOLDER.search(body):
        problems.append("placeholder text")
    if PLACEHOLDER_ALT.search(body):
        problems.append("placeholder image alt text")
    if BROKEN_IMAGE_HEADING.search(body):
        problems.append("image inside a heading")
    if len(FAQ_HEADING.findall(body)) > 1:
        problems.append("FAQ section repeated")
    listed = {re.sub(r"\D", "", m) for m in REFERENCE.findall(body)}
    dangling = set(CITATION.findall(body)) - listed
    if dangling:
        problems.append(f"citation markers {', '.join('[' + n + ']' for n in sorted(dangling, key=int)[:4])} with no matching reference")
    words = title_words(title)
    primary, secondary, category = field(text, "primaryTechnology"), field(text, "secondaryTechnology"), field(text, "category")
    for other in published:
        if other["slug"] == slug:
            continue
        same_topic = (other["category"] == category and {other["primary"], other["secondary"]} == {primary, secondary})
        overlap = len(words & title_words(other["title"])) / max(1, len(words | title_words(other["title"])))
        if same_topic or overlap >= 0.6:
            problems.append(f"duplicates the published article '{other['title']}'")
            break
    return problems


REPO_BY_NAME = {t["name"].lower(): t["repo"] for t in TECHNOLOGIES.values()}
MANIFESTS = ("package.json", "composer.json", "pyproject.toml", "Cargo.toml", "go.mod", "Gemfile", "pom.xml")
_FACTS: dict[str, dict] = {}


def repo_facts(repo: str, token: str) -> dict:
    """What the writer tends to invent, read from GitHub: the folder layout, the
    license, recent releases and the root manifest's requirements."""
    if repo in _FACTS:
        return _FACTS[repo]
    info = gh_get(f"/repos/{repo}", token).json()
    branch = info["default_branch"]
    root = gh_get(f"/repos/{repo}/contents", token, params={"ref": branch}).json()
    top = sorted(f"{x['name']}/" if x["type"] == "dir" else x["name"] for x in root)
    facts: dict = {"repo": repo, "default_branch": branch, "stars": info.get("stargazers_count"),
                   "license_spdx": (info.get("license") or {}).get("spdx_id"), "top_level": top}
    for folder in ("packages", "apps", "src", "lib", "backend", "crates"):
        if f"{folder}/" in top:
            listing = gh_get(f"/repos/{repo}/contents/{folder}", token, params={"ref": branch}).json()
            facts[f"{folder}/"] = sorted(x["name"] for x in listing)[:80]
    lic = gh_get(f"/repos/{repo}/license", token, allow_404=True, accept="application/vnd.github.raw+json")
    if lic is not None:
        facts["license_text_start"] = lic.text[:400]
    releases = gh_get(f"/repos/{repo}/releases", token, params={"per_page": 8}).json()
    facts["recent_releases"] = [f"{r['tag_name']} ({(r.get('published_at') or '')[:10]})" for r in releases]
    for name in MANIFESTS:
        if name in top:
            raw = gh_get(f"/repos/{repo}/contents/{name}", token, params={"ref": branch},
                         accept="application/vnd.github.raw+json")
            facts[name] = raw.text[:1500] if raw is not None else ""
            break
    _FACTS[repo] = facts
    return facts


def ground_truth(text: str) -> list[dict]:
    token = os.getenv("GITHUB_TOKEN")
    if not token:
        return []
    out = []
    for name in (field(text, "primaryTechnology"), field(text, "secondaryTechnology")):
        repo = REPO_BY_NAME.get(name.lower()) if name else None
        if repo:
            try:
                out.append(repo_facts(repo, token))
            except Exception as exc:  # noqa: BLE001
                out.append({"repo": repo, "error": f"could not read GitHub: {exc}"})
    return out


def editor_prompt(text: str, related: list[str], facts: list[dict] | None = None) -> str:
    return (
        "You are the editor of a developer publication about open-source projects and the frameworks "
        "they are built with. Decide whether this draft gets published. The site was demoted by Google "
        "for low-value AI content, so reject anything that does not clearly help a reader.\n\n"
        f"Today is {date.today():%B %d, %Y}. Releases and version numbers newer than what you know are "
        "expected; do not reject a version or date only because you have not seen it. Do reject claims "
        "that contradict how a well-known project works, contradict each other, or name packages, APIs, "
        "CLI flags or settings you are confident do not exist.\n\n"
        "Publish only if ALL hold:\n"
        "- A developer would plausibly search for this topic, and the technologies paired in it are "
        "ones people actually use together.\n"
        "- It says specific things about these technologies (real APIs, trade-offs, steps, numbers with "
        "context), not generic advice that would fit any framework.\n"
        "- Nothing reads as invented: no version numbers, dates, benchmark figures, APIs or features that "
        "look made up or contradict what you know.\n"
        "- It does not repeat one of the already published articles listed below.\n\n"
        "GROUND TRUTH below was read from the projects' GitHub repositories today. Reject the draft if "
        "it contradicts it in any way: folders, packages or files that are not there, a different license, "
        "release versions or dates that do not match, runtime or language requirements that differ from "
        "the manifest. When you are unsure whether a specific claim is true, reject.\n\n"
        'Return JSON: {"decision": "publish" | "reject", "reasons": ["short reason", ...]}.\n\n'
        f"GROUND TRUTH:\n{json.dumps(facts or [], ensure_ascii=False)}\n\n"
        f"ALREADY PUBLISHED ON THE SAME TECHNOLOGIES:\n{chr(10).join(related) or '(none)'}\n\n"
        f"DRAFT:\n{text}"
    )


def editor_verdict(client: OpenAI, text: str, related: list[str]) -> tuple[str, list[str]]:
    facts = ground_truth(text)
    for attempt in range(4):
        try:
            response = client.chat.completions.create(
                model=LLM_MODEL,
                messages=[{"role": "user", "content": editor_prompt(text, related, facts)}],
                max_tokens=16_000,
                response_format=FORMAT,
            )
            raw = response.choices[0].message.content or ""
            data = json.loads(raw[raw.find("{"): raw.rfind("}") + 1])
            decision = str(data.get("decision", "")).lower()
            if decision not in {"publish", "reject"}:
                raise ValueError(f"no decision in {raw[:120]!r}")
            return decision, [str(r) for r in data.get("reasons", [])][:5]
        except Exception as exc:  # noqa: BLE001
            if attempt == 3:
                return "reject", [f"editor pass failed: {exc}"]
            time.sleep(2 ** attempt)
    return "reject", ["editor pass failed"]


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("slugs", nargs="*")
    ap.add_argument("--apply", action="store_true", help="publish passing drafts and delete the others")
    ap.add_argument("--dry-run", action="store_true", help="the default: verdicts only (kept for old callers)")
    ap.add_argument("--rules-only", action="store_true",
                    help="skip the local model's editor pass (for drafts whose facts were checked by a stronger model)")
    args = ap.parse_args()
    args.dry_run = not args.apply

    found = drafts()
    todo = {s: p for s, p in found.items() if not args.slugs or s in args.slugs}
    if not todo:
        print("No drafts to review.")
        return 0
    published = published_articles()
    client = OpenAI(api_key=os.getenv("LLM_API_KEY") or "lm-studio", base_url=LLM_BASE_URL)
    published_count = rejected = 0
    LOG.parent.mkdir(parents=True, exist_ok=True)
    for slug, paths in sorted(todo.items()):
        text = paths[0].read_text(encoding="utf-8")
        problems = rule_problems(text, published)
        if problems:
            decision, reasons = "reject", problems
        elif args.rules_only:
            decision, reasons = "publish", ["passes the fixed checks"]
        else:
            primary, secondary = field(text, "primaryTechnology"), field(text, "secondaryTechnology")
            related = [f"- {a['title']}" for a in published if {a["primary"], a["secondary"]} & {primary, secondary} - {""}][:40]
            decision, reasons = editor_verdict(client, text, related)
        print(f"{decision.upper():8} {slug}\n         " + "\n         ".join(reasons or ["(no reasons given)"]))
        with LOG.open("a", encoding="utf-8") as log:
            log.write(json.dumps({"at": datetime.now().isoformat(timespec="seconds"), "slug": slug,
                                  "decision": decision, "reasons": reasons, "dry_run": args.dry_run}) + "\n")
        if args.dry_run:
            continue
        for path in paths:
            if decision == "publish":
                path.write_text(DRAFT_LINE.sub("", path.read_text(encoding="utf-8"), count=1), encoding="utf-8")
            else:
                path.unlink()
        if decision == "publish":
            published_count += 1
            published.append({"slug": slug, "title": field(text, "title"), "primary": field(text, "primaryTechnology"),
                              "secondary": field(text, "secondaryTechnology"), "category": field(text, "category")})
        else:
            rejected += 1
    print(f"\nReviewed {len(todo)}: {published_count} published, {rejected} rejected"
          + (" (advice only: nothing changed; you decide in the admin)" if args.dry_run else ""))
    return 0


if __name__ == "__main__":
    sys.exit(main())
