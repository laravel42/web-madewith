"""Decide whether a published repository really belongs in a gallery: is it
built with (or for) that technology, or did it only turn up in the search
because of a topic tag?

Evidence comes from the repo's dependency manifests and root files
(fetch_manifests.py → repository_manifests), its topics, name, description,
README and language mix, scored against tech_spec.SPEC:

  dependency on the tech's package (any manifest, incl. monorepo members)  +100
  composer "type" of the platform (wordpress-plugin, magento2-module, …)  +100
  framework config file (angular.json, next.config.js, artisan, …)         +80 (weak names +35)
  install command for the tech in the README                               +45
  official org (angular/*, laravel/*)                                       +60
  topic of the tech                                                         +35 (+12 if topic-stuffed)
  tech named in the repo name / description / README                        +20 / +15 / +15
  written in one of the tech's languages                                    +10
  ── against ──
  content repo (interview questions, awesome list, cheat sheet, book…)     −80
  has the tech's own kind of manifest but doesn't depend on it             −45
  written in a language the tech isn't used from                           −45

  score ≥ 60 → verified · score < 25 → rejected · otherwise uncertain

    workers/.venv/bin/python workers/projects/classify_tech.py --repo sudheerj/javascript-interview-questions
    workers/.venv/bin/python workers/projects/classify_tech.py --gold workers/projects/gold_tech.tsv
    workers/.venv/bin/python workers/projects/classify_tech.py --write      # store verdicts for every published pair
"""
from __future__ import annotations

import argparse
import fnmatch
import hashlib
import json
import re
import sys
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from madewith_scraper import db  # noqa: E402
from tech_spec import SPEC  # noqa: E402
from madewith_scraper.domains import technology_slug  # noqa: E402
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "utils"))
import llm_trace  # noqa: E402  every LLM call is logged with its full prompt (admin → Logs)
llm_trace.install()

try:
    from madewith_scraper.signals import SIGNALS
except Exception:  # noqa: BLE001
    SIGNALS = {}

REPO_ROOT = Path(__file__).resolve().parents[2]
VERIFIED, REJECTED = 60, 20

WEAK_FILES = {"readme.txt", "functions.php", "hooks.py", "plugin.php", "theme.yaml", "registration.php",
              "config.ru", "global.json", "default.hbs", "post.hbs", "*.sln", "*.csproj", "modelfile"}
DOC_LANGS = {"Markdown", "TeX", "Text", "reStructuredText", "AsciiDoc", "Roff"}

# Repos that are collections of text, not software: their topics say what they
# are ABOUT. Matched on the name and description only.
CONTENT_PATTERNS = [re.compile(p, re.I) for p in (
    r"\binterview[-\s_]*(questions?|prep|preparation|guide|q&a)\b",
    r"\bquestions?\s+(and|&)\s+answers?\b",
    r"^awesome[-_]|\bawesome[-\s](list|\w+)\b",
    r"\bcheat[-\s_]?sheets?\b",
    r"\bcurated\s+(list|collection)\b",
    r"\b(list|collection)\s+of\s+(\d+\s+)?(resources|links|awesome|tutorials?|books|articles|questions|tips|tools|interview)",
    r"\b(list|collection)\s+of\s+(helpful|useful|great|best|top|free|curated|recommended|essential)\b",
    r"\b(learning|study)\s+(material|resources)\b|\bresources\s+(for|to)\s+learn",
    r"\b(free|programming)[-\s_]books?\b|\bbooks?[-\s_](for|on|about)\b",
    r"\broadmap\b",
    r"\b(study|learning)[-\s_](notes|path|resources|materials)\b|\bnotes\b.*\b(learn|study|course)",
    r"\b(daily|weekly)[-\s_](interview|question)",
    r"\btips[-\s_](and|&)[-\s_]tricks\b",
    r"\bhandbook\b",
    r"\bstyle[-\s]?guide\b",
    r"\b(course|curso|bootcamp|workshop\s+materials?|lessons|classes)\b.*\b(learn|aprender|beginners|principiantes|from\s+scratch|desde\s+cero)\b",
    r"\b(learn|aprender)\b.*\b(from\s+scratch|desde\s+cero|for\s+beginners|para\s+principiantes)\b",
)]
# Docs sites, examples and playgrounds use the frameworks they document; a
# dependency found only there says nothing about the project itself.
SIDE_DIRS = ("website/", "docs/", "doc/", "documentation/", "examples/", "example/", "demo/", "demos/",
             "playground/", "sandbox/", "site/", "www/", "e2e/", "test/", "tests/", "benchmark/", "benchmarks/")

# Gallery topic sets: GitHub topics that tag a repo as one of the galleries.
GALLERY_TOPICS: dict[str, set[str]] = {}


@dataclass
class Repo:
    id: int
    full_name: str
    owner: str
    name: str
    description: str
    topics: list[str]
    language: str | None
    langs: dict[str, int]
    readme: str
    files: dict[str, str]          # manifest path → text
    trees: dict[str, list[str]]    # "" (root) / "<dir>" → names
    fetched: bool
    stars: int = 0
    raw: dict | None = None       # the stored GitHub record, for the publish filters
    parsed: tuple | None = None   # cached deps_by_ecosystem() result + dev-only set


@dataclass
class Verdict:
    slug: str
    score: int
    status: str
    evidence: list[str] = field(default_factory=list)


# --------------------------------------------------------------------------- parsing

def _name_of(spec: str) -> str:
    return re.split(r"[<>=!~;\[\s@]", spec.strip(), maxsplit=1)[0].lower().replace("_", "-")


DEV_ONLY: set[tuple[str, str]] = set()  # (ecosystem, name) seen only as a dev dependency in the last parse


def deps_by_ecosystem(files: dict[str, str]) -> tuple[dict[str, dict[str, str]], list[str], set[str]]:
    """{ecosystem: {dep name: path}}, composer types, ecosystems with a manifest."""
    deps: dict[str, dict[str, str]] = defaultdict(dict)
    DEV_ONLY.clear()
    runtime: set[tuple[str, str]] = set()
    ctypes: list[str] = []
    present: set[str] = set()
    for path, text in files.items():
        base = path.rsplit("/", 1)[-1].lower()
        text = text or ""
        if base == "package.json":
            present.add("npm")
            try:
                data = json.loads(text)
            except json.JSONDecodeError:
                continue
            for sec in ("dependencies", "devDependencies", "peerDependencies", "optionalDependencies"):
                for k in (data.get(sec) or {}) if isinstance(data.get(sec), dict) else {}:
                    deps["npm"].setdefault(k.lower(), path)
                    (DEV_ONLY.add if sec == "devDependencies" else runtime.add)(("npm", k.lower()))
        elif base == "composer.json":
            present.add("composer")
            try:
                data = json.loads(text)
            except json.JSONDecodeError:
                continue
            for sec in ("require", "require-dev"):
                for k in (data.get(sec) or {}) if isinstance(data.get(sec), dict) else {}:
                    deps["composer"].setdefault(k.lower(), path)
                    (DEV_ONLY.add if sec == "require-dev" else runtime.add)(("composer", k.lower()))
            if isinstance(data.get("type"), str):
                ctypes.append(data["type"].lower())
        elif base in ("requirements.txt", "pipfile", "pyproject.toml", "setup.py", "setup.cfg", "environment.yml"):
            present.add("pip")
            for line in text.splitlines():
                m = re.match(r"\s*-?\s*([A-Za-z0-9][A-Za-z0-9_.\-]*)\s*(?:\[[^\]]*\])?\s*(?:[<>=!~;]|$)", line)
                if m and base in ("requirements.txt", "environment.yml"):
                    deps["pip"].setdefault(_name_of(m.group(1)), path)
                m = re.match(r"\s*([A-Za-z0-9][A-Za-z0-9_.\-]*)\s*=", line)
                if m and base in ("pipfile", "pyproject.toml"):
                    deps["pip"].setdefault(_name_of(m.group(1)), path)
            for q in re.findall(r"""["']([A-Za-z0-9][A-Za-z0-9_.\-]*(?:\[[^\]]*\])?\s*(?:[<>=!~][^"']*)?)["']""", text):
                if base != "requirements.txt":
                    deps["pip"].setdefault(_name_of(q), path)
        elif base == "gemfile":
            present.add("gem")
            for g in re.findall(r"""^\s*gem\s+["']([^"']+)["']""", text, re.M):
                deps["gem"].setdefault(g.lower(), path)
        elif base == "go.mod":
            present.add("go")
            for mod in re.findall(r"^\s*(?:require\s+)?([a-z0-9.\-]+\.[a-z]{2,}/\S+)\s+v", text, re.M | re.I):
                deps["go"].setdefault(mod.lower(), path)
        elif base == "cargo.toml":
            present.add("cargo")
            for k in re.findall(r"^\s*([A-Za-z0-9_\-]+)\s*=", text, re.M):
                deps["cargo"].setdefault(k.lower(), path)
            for k in re.findall(r"^\[(?:dev-)?dependencies\.([A-Za-z0-9_\-]+)\]", text, re.M):
                deps["cargo"].setdefault(k.lower(), path)
        elif base in ("pom.xml", "build.gradle", "build.gradle.kts"):
            present.add("maven")
            for tok in set(re.findall(r"[A-Za-z0-9_.\-]+", text)):
                deps["maven"].setdefault(tok.lower(), path)
        elif base == "mix.exs":
            present.add("hex")
            for k in re.findall(r"\{:([a-z0-9_]+)", text):
                deps["hex"].setdefault(k, path)
    DEV_ONLY.difference_update(runtime)
    return deps, ctypes, present


def _match(spec_names: list[str], names: dict[str, str], prefix_default: bool = False) -> tuple[str, str] | None:
    for s in spec_names:
        s = s.lower()
        is_prefix = s.endswith("/") or s.endswith("*") or s.endswith("-") or s.endswith("_") or prefix_default
        stem = s.rstrip("*")
        for name, path in names.items():
            if name == stem.rstrip("/") or (is_prefix and name.startswith(stem)):
                return name, path
    return None


def _file_hit(patterns: list[str], trees: dict[str, list[str]]) -> tuple[str, str] | None:
    for d, names in trees.items():
        low = [n.lower() for n in names]
        for pat in patterns:
            p = pat.lower()
            if "/" in p and not p.endswith("/"):           # e.g. bin/rails: check the sub-dir tree
                head, tail = p.split("/", 1)
                sub = trees.get(f"{d}/{head}".strip("/"))
                if sub and tail in [n.lower() for n in sub]:
                    return pat, d or "(root)"
                continue
            if any(fnmatch.fnmatch(n, p) for n in low):
                return pat, d or "(root)"
    return None


# --------------------------------------------------------------------------- features

def is_content(repo: Repo) -> str | None:
    hay = f"{repo.name.replace('-', ' ').replace('_', ' ')} {repo.name} {repo.description}"
    for p in CONTENT_PATTERNS:
        m = p.search(hay)
        if m:
            return m.group(0).strip()
    return None


def code_bytes(repo: Repo) -> int:
    return sum(v for k, v in repo.langs.items() if k not in DOC_LANGS)


def _mentions(text: str, words: list[str]) -> int:
    t = text.lower()
    return sum(len(re.findall(rf"(?<![a-z0-9]){re.escape(w.lower())}(?![a-z0-9])", t)) for w in words if w)


# Technologies named with an ordinary word ("next", "fiber", "ghost"): the bare
# word in a repo name or text proves nothing (react-three-fiber is not Go Fiber).
AMBIGUOUS = {"next", "express", "fiber", "gin", "rocket", "ghost", "monica", "koa", "lit", "phoenix", "hono",
             "astro", "alpine", "ionic", "medusa", "twenty-crm", "payload", "flask", "haystack", "twill",
             "octobercms", "rails", "solidjs", "preact"}
QUALIFIED = {
    "next": ["next.js", "nextjs"], "express": ["express.js", "expressjs"], "fiber": ["gofiber", "go-fiber", "fiber framework"],
    "gin": ["gin-gonic", "gin framework", "go-gin", "gin-gin"], "rocket": ["rocket.rs", "rocket-rs", "rocket framework"],
    "ghost": ["ghost cms", "ghost theme", "ghost blog", "tryghost"], "monica": ["monica crm", "monicahq"],
    "koa": ["koa.js", "koajs", "koa2"], "lit": ["lit-element", "lit-html", "lit element", "lit.dev", "litelement"],
    "phoenix": ["phoenix framework", "phoenix liveview", "liveview", "phoenix-liveview"], "hono": ["hono.js", "honojs"],
    "astro": ["astro.build", "astrojs", "astro-theme", "astro theme"], "alpine": ["alpine.js", "alpinejs"],
    "ionic": ["ionic framework", "ionic-framework", "ionic angular", "ionic react", "ionic vue"],
    "medusa": ["medusajs", "medusa.js", "medusa-plugin"], "twenty-crm": ["twenty crm", "twentyhq"],
    "payload": ["payload cms", "payloadcms"], "flask": ["flask app", "python flask", "flask-", "-flask"],
    "haystack": ["haystack-ai", "deepset haystack"], "twill": ["twill cms", "area17"], "octobercms": ["october cms", "octobercms"],
    "rails": ["ruby on rails", "rails app", "rails-", "-rails"], "solidjs": ["solidjs", "solid.js", "solid-js"],
    "preact": ["preact"],
}


def tech_words(slug: str, tech_name: str) -> list[str]:
    if slug in AMBIGUOUS:
        return QUALIFIED.get(slug, [tech_name.lower()])
    words = {tech_name.lower(), slug.replace("-", " ")}
    if slug == "next":
        words = {"next.js", "nextjs"}
    elif slug == "vue":
        words = {"vue", "vue.js", "vuejs"}
    elif slug in ("react", "angular", "svelte", "express", "lit", "koa", "gin", "fiber", "rocket", "ghost", "monica", "medusa"):
        words = {tech_name.lower(), f"{slug}js", f"{slug}.js"}
    elif slug == "solidjs":
        words = {"solidjs", "solid.js", "solid-js"}
    return sorted(w for w in words if w)


INSTALL = {
    "npm": r"(?:npm\s+(?:i|install|add)|yarn\s+add|pnpm\s+(?:add|i|install)|bun\s+add|npx)\s+(?:-[-\w]+\s+)*",
    "pip": r"(?:pip3?\s+install|uv\s+(?:add|pip\s+install)|poetry\s+add)\s+(?:-[-\w]+\s+)*",
    "composer": r"composer\s+(?:require|create-project)\s+(?:-[-\w]+\s+)*",
    "gem": r"(?:gem\s+install\s+|gem\s+['\"])",
    "go": r"go\s+(?:get|install)\s+",
    "cargo": r"cargo\s+(?:add|install)\s+",
}


def classify(repo: Repo, slug: str, tech_name: str) -> Verdict:
    if slug in LANGUAGE_GALLERIES:
        if repo.parsed is None:
            d, c, pr = deps_by_ecosystem(repo.files)
            repo.parsed = (d, c, pr, set(DEV_ONLY))
        lang = primary_language(repo)
        if lang in LANGUAGE_GALLERIES[slug]:
            return Verdict(slug, 100, "verified", [f"+100 written in {lang}"])
        return Verdict(slug, 0, "rejected", [f"written in {lang or 'no detected language'}, not {tech_name}"])
    spec = SPEC.get(slug, {})
    ev: list[str] = []
    score = 0
    if repo.parsed is None:
        d, c, pr = deps_by_ecosystem(repo.files)
        repo.parsed = (d, c, pr, set(DEV_ONLY))
    deps, ctypes, present, dev_only = repo.parsed

    hard = False  # dependency / composer type / strong config file
    for eco in ("npm", "pip", "composer", "gem", "go", "cargo", "maven", "hex"):
        names = spec.get(eco) or []
        if not names:
            continue
        own = {n: p for n, p in deps.get(eco, {}).items() if not p.lower().startswith(SIDE_DIRS)}
        hit = _match(names, own, prefix_default=eco in ("go", "maven"))
        side = None if hit else _match(names, deps.get(eco, {}), prefix_default=eco in ("go", "maven"))
        if side:
            score += 30
            ev.append(f"+30 used only in {side[1].split('/')[0]}/ ({side[0]})")
            break
        if hit:
            if spec.get("server") and (eco, hit[0]) in dev_only:
                score += 25
                ev.append(f"+25 dev-only dependency on {hit[0]} ({hit[1]})")
            else:
                score += 100; hard = True
                ev.append(f"+100 depends on {hit[0]} ({hit[1]})")
            break
    if not hard and spec.get("composer_types") and set(ctypes) & set(spec["composer_types"]):
        score += 100; hard = True
        ev.append(f"+100 composer type {sorted(set(ctypes) & set(spec['composer_types']))[0]}")
    if not hard and spec.get("files"):
        hit = _file_hit(spec["files"], repo.trees)
        if hit:
            weak = hit[0].lower() in WEAK_FILES
            pts = 35 if weak else 80
            score += pts; hard = hard or not weak
            ev.append(f"+{pts} has {hit[0]} in {hit[1]}")

    owner = repo.owner.lower()
    if owner in {o.lower() for o in spec.get("orgs", [])}:
        score += 60; ev.append(f"+60 official org {repo.owner}")

    topics = {t.lower() for t in repo.topics}
    gal_topics = GALLERY_TOPICS.get(slug, {slug})
    if topics & gal_topics:
        breadth = sum(1 for s, ts in GALLERY_TOPICS.items() if topics & ts)
        if breadth >= 3:
            score += 12; ev.append(f"+12 topic {sorted(topics & gal_topics)[0]} (tagged with {breadth} galleries)")
        else:
            score += 35; ev.append(f"+35 topic {sorted(topics & gal_topics)[0]}")

    words = tech_words(slug, tech_name) + [w.lower() for w in spec.get("text", [])]
    name_l = repo.name.lower().replace("_", "-")
    def _in_name(w: str) -> bool:
        if w.startswith("-") or w.endswith("-"):  # affix forms: "flask-…", "…-rails"
            return w in name_l
        w = w.replace(" ", "-").replace(".", "-")
        return re.search(rf"(?<![a-z0-9]){re.escape(w)}(?![a-z0-9])", name_l.replace(".", "-")) is not None
    named = any(_in_name(w) for w in words) or (slug not in AMBIGUOUS and name_l.startswith(slug.replace("-", "")) and len(slug) >= 4)
    if named:
        score += 20; ev.append("+20 named after it")
    if _mentions(repo.description, words):
        score += 15; ev.append("+15 description mentions it")
    readme = repo.readme or ""
    inst = None
    for eco, cmd in INSTALL.items():
        for n in spec.get(eco, []):
            stem = n.rstrip("*").rstrip("/")
            if stem and re.search(cmd + r"[^\n]*?(?<![\w@/.-])" + re.escape(stem), readme, re.I):
                inst = f"{eco}: {stem}"; break
        if inst:
            break
    if inst and not hard:
        score += 45; ev.append(f"+45 README installs it ({inst})")
    elif _mentions(readme, words) >= 3:
        score += 15; ev.append("+15 README mentions it repeatedly")

    langs = spec.get("langs") or []
    cb = code_bytes(repo)
    if langs and repo.language and repo.langs:  # no language breakdown stored: nothing to compare
        if cb:
            share = sum(v for k, v in repo.langs.items() if k in langs) / cb
        else:  # byte counts missing: any of the tech's languages among the listed ones is enough
            share = 1.0 if (repo.language in langs or set(repo.langs) & set(langs)) else 0.0
        if repo.language in langs:
            score += 10; ev.append(f"+10 written in {repo.language}")
        elif share == 0 and not hard and not named:  # none of its languages anywhere in the repo
            score -= 45; ev.append(f"−45 written in {repo.language}, not {'/'.join(langs[:3])}")

    # A project that ships a package.json/composer.json of the tech's own
    # ecosystem without depending on it is not built with it — unless it is a
    # workspace root (the members hold the dependencies) or an ecosystem
    # add-on named after the tech (plugins often don't declare the host).
    if spec.get("server") and hard and not any(e.startswith(("+35 topic", "+12 topic", "+20 named", "+15 desc", "+15 README", "+60 official")) for e in ev):
        score -= 55; ev.append("−55 server framework dependency that the project never mentions")

    eco = spec.get("ecosystem")
    root = {n.lower() for n in repo.trees.get("", [])}
    workspace = bool(root & {"pnpm-workspace.yaml", "lerna.json", "turbo.json", "nx.json", "rush.json"}) or \
        any('"workspaces"' in (repo.files.get(p) or "") for p in ("package.json",))
    # Only ecosystems whose manifest lists every dependency directly: Ruby gems
    # keep theirs in .gemspec, Maven/Gradle builds in sub-modules, and Composer
    # apps often get a framework through another package (Flarum → Laravel).
    # A non-JS app's root package.json is just its asset build.
    js_app = repo.language in ("JavaScript", "TypeScript", "Vue", "Svelte", "Astro")
    # Python projects often keep requirements in requirements/*.txt or a
    # template sub-folder, which the root fetch doesn't see: only trust a root
    # requirements.txt / pyproject.toml when there is no requirements/ folder.
    pip_complete = bool({"requirements.txt", "pyproject.toml"} & root) and "requirements/" not in root
    if eco in ("npm", "pip", "go", "cargo", "hex") and eco in present and not hard and not inst and not named \
            and not (eco == "npm" and (workspace or not js_app)) and not (eco == "pip" and not pip_complete):
        score -= 30; ev.append(f"−30 has a {eco} manifest without {tech_name}")

    alt = re.search(rf"\b({'|'.join(re.escape(w) for w in words)})[-\s]+(alternative|replacement)\b|\b(alternative|replacement)\s+(to|for)\s+({'|'.join(re.escape(w) for w in words)})\b",
                    repo.description, re.I)
    if alt:  # vetoes even a dependency: alternatives keep the original around for comparison tests
        score -= 100; ev.append(f"−100 an alternative to it ({alt.group(0)!r})")

    content = is_content(repo)
    if content and not hard:
        score -= 80; ev.append(f"−80 content repo ({content!r})")

    # Galleries whose topic is stuffed (spec "topic_alone": False): a topic tag
    # with nothing else that ties the repo to the tech counts for nothing, so
    # the repo falls below KEEP_FLOOR and moves to its language gallery.
    # A weak file (readme.txt, functions.php) still ties it, as does a main PHP
    # file named after the repo (kirki/kirki.php): the WordPress plugin layout.
    root_names = {n.lower() for n in repo.trees.get("", [])}
    main_file = f"{repo.name.lower()}.php" in root_names
    if spec.get("topic_alone") is False and not hard and not main_file \
            and any(e.startswith(("+35 topic", "+12 topic")) for e in ev) \
            and not any(e.startswith(("+20 named", "+15 desc", "+15 README", "+60 official", "+45 README", "+35 has")) for e in ev):
        score = min(score, 0); ev.append(f"only the {tech_name} topic ties it to {tech_name}: not enough")

    status = "verified" if score >= VERIFIED else "rejected" if score < REJECTED else "uncertain"
    if alt:
        status = "rejected"
    return Verdict(slug, score, status, ev)


# --------------------------------------------------------------------------- LLM judge (uncertain only)

JUDGE_PROMPT = """You decide whether a GitHub repository belongs in a showcase gallery of projects "made with {tech}".

It BELONGS when it is built with {tech} (its code uses {tech}), or it is a library, plugin, theme,
template, starter or developer tool made specifically for {tech}, or an official {tech} project.
It does NOT belong when it is mainly text (a list, guide, course, book, notes, interview questions),
when {tech} is just one of many frameworks or providers it supports or integrates with,
when it is an alternative/replacement for {tech}, or when the {tech} tag is unrelated (another meaning of the word).

Repository: {full_name}
Description: {description}
Topics: {topics}
Languages: {langs}
Root files: {root}
Dependencies mentioning known frameworks: {deps}
README (start): {readme}

Answer with JSON only: {{"belongs": true or false, "reason": "<one short sentence>"}}"""

KEYDEP = re.compile(r"react|vue|angular|svelte|next|nuxt|astro|solid|preact|qwik|lit|jquery|alpine|ionic|express|nest|fastify|hono|koa|"
                    r"strapi|directus|ghost|payload|medusa|laravel|illuminate|symfony|drupal|wordpress|magento|shopware|django|flask|fastapi|"
                    r"langchain|langgraph|llama|ollama|haystack|vllm|gin-gonic|gofiber|actix|rocket|phoenix|spring|rails|frappe|odoo|saleor|dify|flowise", re.I)


def llm_judge(repo: Repo, slug: str, tech_name: str) -> tuple[bool, str] | None:
    import os
    from openai import OpenAI
    deps, _, _ = deps_by_ecosystem(repo.files)
    rel = sorted({d for eco in deps.values() for d in eco if KEYDEP.search(d) and not d.startswith(("@types/", "eslint"))})[:20]
    tot = sum(repo.langs.values())
    langs = ", ".join(f"{k} {v * 100 // tot}%" if tot else k for k, v in sorted(repo.langs.items(), key=lambda kv: -kv[1])[:5])
    readme = re.sub(r"\s+", " ", re.sub(r"<[^>]+>|!\[[^\]]*\]\([^)]*\)|\[!\[.*?\]\(.*?\)\]\(.*?\)", " ", repo.readme or ""))[:1200]
    prompt = JUDGE_PROMPT.format(tech=tech_name, full_name=repo.full_name, description=repo.description[:400],
                                 topics=", ".join(repo.topics[:20]) or "none", langs=langs or "unknown",
                                 root=", ".join(repo.trees.get("", [])[:40]) or "unknown", deps=", ".join(rel) or "none",
                                 readme=readme or "none")
    client = OpenAI(base_url=os.getenv("LLM_BASE_URL") or "http://localhost:1234/v1", api_key=os.getenv("LLM_API_KEY") or "lm-studio")
    for _ in range(3):
        try:
            r = client.chat.completions.create(model=os.getenv("LLM_MODEL") or "openai/gpt-oss-20b", temperature=0, max_tokens=1200,
                                               messages=[{"role": "system", "content": "Reasoning: low"}, {"role": "user", "content": prompt}])
            text = r.choices[0].message.content or ""
            m = re.search(r"\{.*\}", text, re.S)
            data = json.loads(m.group(0)) if m else None
            if data and isinstance(data.get("belongs"), bool):
                return data["belongs"], str(data.get("reason", ""))[:200]
        except Exception:  # noqa: BLE001
            continue
    return None


# --------------------------------------------------------------------------- reassignment

MAX_ADDED = 3  # new galleries per repo, best first
GALLERY_SIZE: dict[str, int] = {}  # projects per gallery, filled by load_galleries()
MIN_STARS: dict[str, int] = {}     # each gallery's publish threshold (scrape.minStars)
# Language galleries (domain-catalog.json entries with scrape.languages and
# scrape.crawl false: JavaScript, Python, Go, Docker, …). They are not crawled and never compete with the technology
# galleries: a repo lands in one only when it fits no technology gallery at all
# (see plan_repo), judged by its GitHub primary language alone.
LANGUAGE_GALLERIES: dict[str, set[str]] = {}   # slug → GitHub language names
LANGUAGE_TO_GALLERY: dict[str, str] = {}       # GitHub language name → slug
# How low a repo that fits no gallery may score in its current one and still be
# kept there; below it, it moves to its language gallery (or leaves the site).
KEEP_FLOOR = 15
# Repos that fit no gallery and look harmful: exploit kits, RATs, malware
# loaders, payload generators, game cheats. Matched on name, description, topics.
HARMFUL = re.compile(
    r"\b(malware|ransomware|keylogger|(info)?stealer|crypter|rootkit|backdoor|botnet|rat\b|remote access trojan|trojan"
    r"|reverse[ -]?shell|payloads? (generator|builder)|shellcode|exploit(s|ation|er)?\b|rce\b|0day|zero[- ]day"
    r"|privilege escalation|(av|edr|amsi|uac)[ -]?(evasion|bypass)|bypass(es|ing)? (antivirus|av|edr|amsi|uac)"
    r"|fud\b|phishing|credential (harvest|steal)\w*|ddos|booter|stresser|carding|aimbot|wallhack|cheat (tool|engine|menu)"
    r"|undetected cheat|game hack|spoofer|hwid|keygen)", re.I)
NOT_HARMFUL = re.compile(r"fail2ban|anti[- ]?cheat|licen[cs]e manager|block ?list|ransomware notes", re.I)
# Description → owners: the same text published by many unrelated accounts is
# a spam campaign (e.g. 180 "ai--manus" clones from 126 throwaway accounts).
CLONE_OWNERS: dict[str, set[str]] = defaultdict(set)
CLONE_MIN_OWNERS = 5


def primary_language(repo: Repo) -> str | None:
    if repo.language:
        return repo.language
    code = {k: v for k, v in repo.langs.items() if k not in DOC_LANGS}
    return max(code, key=code.get) if code else None


def is_harmful(repo: Repo) -> str | None:
    hay = f"{repo.full_name} {repo.description} {' '.join(repo.topics)}"
    m = HARMFUL.search(hay)
    return m.group(0) if m and not NOT_HARMFUL.search(hay) else None


def _clone_key(repo: Repo) -> str:
    return re.sub(r"\W+", " ", repo.description.lower()).strip()


def is_clone_spam(repo: Repo) -> bool:
    key = _clone_key(repo)
    return len(key) >= 30 and len(CLONE_OWNERS.get(key, ())) >= CLONE_MIN_OWNERS


def candidate_galleries(repo: Repo, names: dict[str, str]) -> set[str]:
    """Galleries worth scoring this repo against: where any strong or tag signal points."""
    if repo.parsed is None:
        classify(repo, next(iter(names)), "")  # fills repo.parsed
    deps, ctypes, _, _ = repo.parsed
    topics = {t.lower() for t in repo.topics}
    out = set()
    for slug in names:
        if slug in LANGUAGE_GALLERIES:
            continue
        spec = SPEC.get(slug, {})
        if topics & GALLERY_TOPICS.get(slug, {slug}):
            out.add(slug); continue
        if repo.owner.lower() in {o.lower() for o in spec.get("orgs", [])}:
            out.add(slug); continue
        if spec.get("composer_types") and set(ctypes) & set(spec["composer_types"]):
            out.add(slug); continue
        for eco in ("npm", "pip", "composer", "gem", "go", "cargo", "maven", "hex"):
            if spec.get(eco) and _match(spec[eco], deps.get(eco, {}), prefix_default=eco in ("go", "maven")):
                out.add(slug); break
        else:
            if spec.get("files") and _file_hit([f for f in spec["files"] if f.lower() not in WEAK_FILES], repo.trees):
                out.add(slug)
    return out


_DOMAINS: dict[str, dict] = {}


def publishable_in(repo: Repo, slug: str) -> bool:
    """Would publish.py list this repo in that gallery? Same filters it applies."""
    from madewith_scraper.normalize import categorize_repo, is_noise
    if not _DOMAINS:
        from madewith_scraper.domains import load_domains
        _DOMAINS.update({d["slug"]: d for d in load_domains()})
    domain = _DOMAINS.get(slug)
    raw = repo.raw or {}
    if not domain or raw.get("fork") or raw.get("archived"):
        return False
    if repo.stars < int(domain["scrape"].get("minStars", 0) or 0):
        return False
    return categorize_repo(raw, domain) and not is_noise(raw, domain)


@dataclass
class Plan:
    keep: dict[str, Verdict]      # current galleries it stays in
    add: dict[str, Verdict]       # galleries it moves into
    remove: dict[str, Verdict]    # current galleries it leaves
    fallback: str | None = None   # nothing fits: kept in its best current gallery


def plan_repo(repo: Repo, current: list[str], names: dict[str, str]) -> Plan:
    verdicts = {s: classify(repo, s, names.get(s, s)) for s in set(current) | candidate_galleries(repo, names)}
    keep = {s: v for s, v in verdicts.items() if s in current and v.status != "rejected"}
    # New galleries need hard evidence (a dependency, config file or package
    # type), not just a tag: that is what makes the move safe.
    # A gallery publishing would not list the repo in (star minimum, the
    # gallery's own categorizer, its noise rules) is no destination: the repo
    # would vanish from the site.
    new = sorted((v for s, v in verdicts.items() if s not in current and v.status == "verified"
                  and publishable_in(repo, s)
                  and any(e.startswith(("+100", "+80")) for e in v.evidence)), key=lambda v: -v.score)[:MAX_ADDED]
    remove = {s: v for s, v in verdicts.items() if s in current and v.status == "rejected"}
    # Only projects that leave a gallery move somewhere new; correctly placed
    # ones are left alone (a Next.js app is not also pushed into React).
    # Lists, guides and courses are not made with anything: never move them in.
    add = {v.slug: v for v in new} if remove and not is_content(repo) else {}
    fallback = None
    if not keep and not add and current:
        best_score = max(verdicts[s].score for s in current)
        if best_score < KEEP_FLOOR:
            # Fits nowhere: a tool or app in some language, not built with any
            # of our technologies. Move it to its language gallery, unless it
            # is a list/guide (not made with anything), looks harmful or is a
            # spam clone — those leave the site.
            reason = (("content: " + c) if (c := is_content(repo)) else
                      ("harmful: " + h) if (h := is_harmful(repo)) else
                      "spam: same description as many unrelated repos" if is_clone_spam(repo) else None)
            lang_slug = LANGUAGE_TO_GALLERY.get(primary_language(repo) or "")
            for s in current:
                verdicts[s].evidence.append(f"fits no gallery (best score {best_score})"
                                            + (f"; removed — {reason}" if reason else ""))
            if not reason and lang_slug and publishable_in(repo, lang_slug):
                if lang_slug in current:
                    keep = {lang_slug: verdicts[lang_slug]}
                    remove.pop(lang_slug, None)
                else:
                    v = classify(repo, lang_slug, names.get(lang_slug, lang_slug))
                    add = {lang_slug: v}
            return Plan(keep, add, remove, None)

        # Ties (a JavaScript question list tagged angular + react scores the
        # same in both): prefer the technology the repo talks about most, then
        # the larger, more general gallery.
        text = f"{repo.name} {repo.description} {repo.readme}"
        best = max(current, key=lambda s: (verdicts[s].score,
                                           _mentions(text, tech_words(s, names.get(s, s))),
                                           GALLERY_SIZE.get(s, 0)))
        verdicts[best].status = "kept"
        verdicts[best].evidence.append("kept: no gallery fits better, so it stays where it was")
        keep = {best: verdicts[best]}
        remove.pop(best, None)
        fallback = best
    return Plan(keep, add, remove, fallback)


# --------------------------------------------------------------------------- data

def load_galleries() -> tuple[dict[str, str], dict[str, list[str]]]:
    """slug → techName, and repo full_name (lower) → gallery slugs it is published in."""
    catalog = json.loads((REPO_ROOT / "src" / "config" / "domain-catalog.json").read_text())
    names = {d["slug"]: d.get("techName") or d["slug"] for d in catalog}
    LANGUAGE_GALLERIES.clear(); LANGUAGE_TO_GALLERY.clear()
    for d in catalog:
        scrape = d.get("scrape") or {}
        if scrape.get("languages") and scrape.get("crawl") is False:
            langs = set(scrape["languages"])
            LANGUAGE_GALLERIES[d["slug"]] = langs
            for lang in langs:
                LANGUAGE_TO_GALLERY[lang] = d["slug"]
    MIN_STARS.clear()
    MIN_STARS.update({d["slug"]: int((d.get("scrape") or {}).get("minStars") or 0) for d in catalog})
    member: dict[str, list[str]] = defaultdict(list)
    for f in (REPO_ROOT / "src" / "data").glob("*.json"):
        try:
            d = json.loads(f.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            continue
        if isinstance(d, dict) and f.stem in names:
            for p in d.get("projects") or []:
                if p.get("fullName"):
                    member[p["fullName"].lower()].append(f.stem)
    GALLERY_SIZE.clear()
    for slugs in member.values():
        for s in slugs:
            GALLERY_SIZE[s] = GALLERY_SIZE.get(s, 0) + 1
    return names, member


def load_gallery_topics(conn, names: dict[str, str]) -> None:
    with conn.cursor() as cur:
        cur.execute("SELECT slug, search_topics FROM technologies")
        rows = {r["slug"]: r["search_topics"] for r in cur.fetchall()}
    for slug in names:
        ts = rows.get(technology_slug(slug)) or rows.get(slug) or []
        ts = json.loads(ts) if isinstance(ts, str) else ts
        GALLERY_TOPICS[slug] = {t.lower() for t in ts} | {slug} | {a.lower() for a in SIGNALS.get(slug, {}).get("aliases", [])}


def load_repos(conn, full_names: list[str]) -> dict[str, Repo]:
    out: dict[str, Repo] = {}
    with conn.cursor() as cur:
        cur.execute("""SELECT id, full_name, metadata->'raw' AS raw FROM repositories
                       WHERE lower(full_name) = ANY(%s)""", ([n.lower() for n in full_names],))
        rows = cur.fetchall()
        ids = [r["id"] for r in rows]
        cur.execute("SELECT repository_id, path, content FROM repository_manifests WHERE repository_id = ANY(%s)", (ids,))
        mans: dict[int, list[tuple[str, str]]] = defaultdict(list)
        for m in cur.fetchall():
            mans[m["repository_id"]].append((m["path"], m["content"] or ""))
    for r in rows:
        raw = r["raw"] if isinstance(r["raw"], dict) else json.loads(r["raw"] or "{}")
        files, trees, fetched = {}, {}, False
        for path, text in mans.get(r["id"], []):
            if path == "(tree)":
                fetched = True
                trees[""] = json.loads(text) if text else []
            elif path.endswith("/(tree)"):
                trees[path[:-7]] = json.loads(text) if text else []
            else:
                files[path] = text
        langs = {l.get("name"): int(l.get("size") or 0) for l in (raw.get("_langs") or []) if isinstance(l, dict)}
        out[r["full_name"].lower()] = Repo(
            id=r["id"], full_name=r["full_name"], owner=(raw.get("owner") or {}).get("login") or r["full_name"].split("/")[0],
            name=raw.get("name") or r["full_name"].split("/")[-1], description=raw.get("description") or "",
            topics=raw.get("topics") or [], language=raw.get("language"), langs=langs,
            readme=raw.get("_readme") or "", files=files, trees=trees, fetched=fetched,
            stars=int(raw.get("stargazers_count") or raw.get("stars") or 0), raw=raw)
    return out


# --------------------------------------------------------------------------- incremental runs
# A project's galleries only change when what the rules read changes: its GitHub record (name,
# description, topics, languages, README, owner, fork, archived), its dependency files, its
# current galleries, the star minimums it clears, or whether it looks like clone spam. Each run
# stores a fingerprint of those per project, computed in the database (the files by their
# GitHub sha), so the next run only downloads and re-sorts the projects whose fingerprint
# changed. A change to the rules themselves, --full, or a week since the last full run
# re-sorts everything.

STATE_FILE = REPO_ROOT / "workers" / "projects" / ".gallery-state.json"
FULL_EVERY_DAYS = 7
RULE_FILES = [Path(__file__), Path(__file__).parent / "tech_spec.py",
              Path(__file__).parent / "madewith_scraper" / "signals.py",
              Path(__file__).parent / "madewith_scraper" / "normalize.py",
              Path(__file__).parent / "madewith_scraper" / "domains.py",
              REPO_ROOT / "src" / "config" / "domain-catalog.json"]


def rules_hash() -> str:
    h = hashlib.sha1()
    for f in RULE_FILES:
        h.update(f.read_bytes() if f.exists() else b"-")
    h.update(json.dumps({k: sorted(v) for k, v in sorted(GALLERY_TOPICS.items())}).encode())
    return h.hexdigest()


def fingerprint_rows(conn, full_names: list[str]) -> dict[str, dict]:
    """Per project (full_name lower): id, a hash of what the rules read, description, owner, stars."""
    with conn.cursor() as cur:
        cur.execute("""
            SELECT r.id, lower(r.full_name) AS full, coalesce((m->>'stargazers_count')::int, r.stars, 0) AS stars,
                   coalesce(m->>'description', '') AS description,
                   coalesce(m->'owner'->>'login', split_part(r.full_name, '/', 1)) AS owner,
                   md5(concat_ws('|', m->>'name', m->>'full_name', m->>'description', (m->'topics')::text, m->>'language',
                                 (m->'_langs')::text, md5(coalesce(m->>'_readme', '')), m->'owner'->>'login',
                                 m->>'fork', m->>'archived')) AS meta,
                   (SELECT md5(string_agg(f.path || ':' || coalesce(f.sha, md5(coalesce(f.content, ''))), ',' ORDER BY f.path))
                      FROM repository_manifests f WHERE f.repository_id = r.id) AS files
              FROM repositories r CROSS JOIN LATERAL (SELECT r.metadata->'raw' AS m) x
             WHERE lower(r.full_name) = ANY(%s)""", ([n.lower() for n in full_names],))
        return {row["full"]: row for row in cur.fetchall()}


def load_state() -> dict:
    try:
        return json.loads(STATE_FILE.read_text())
    except (OSError, json.JSONDecodeError):
        return {}


# --------------------------------------------------------------------------- CLI

def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--repo", action="append", help="owner/name: print the verdict for each gallery it is in")
    ap.add_argument("--gallery", help="with --repo: judge against this gallery instead")
    ap.add_argument("--gold", help="TSV of full_name, gallery, label (1 belongs / 0 does not): print accuracy")
    ap.add_argument("--report", action="store_true", help="counts of verdicts per gallery over everything published")
    ap.add_argument("--write", action="store_true", help="store verdicts in repository_technologies")
    ap.add_argument("--llm", action="store_true", help="let LM Studio settle the uncertain pairs")
    ap.add_argument("--full", action="store_true", help="re-sort every project, not only the ones that changed")
    args = ap.parse_args()

    conn = db.connect()
    names, member = load_galleries()
    load_gallery_topics(conn, names)

    if args.repo:
        repos = load_repos(conn, args.repo)
        for full in args.repo:
            repo = repos.get(full.lower())
            if not repo:
                print(f"{full}: not in the database"); continue
            for slug in ([args.gallery] if args.gallery else member.get(full.lower(), [])):
                v = classify(repo, slug, names.get(slug, slug))
                print(f"{repo.full_name} in {slug}: {v.status.upper()} ({v.score}){'' if repo.fetched else '  [manifests not fetched yet]'}")
                for e in v.evidence:
                    print("   ", e)
        return 0

    if args.gold:
        rows = [l.rstrip("\n").split("\t") for l in Path(args.gold).read_text().splitlines() if l.strip() and not l.startswith("#")]
        repos = load_repos(conn, [r[0] for r in rows])
        tally = Counter(); wrong = []
        for full, slug, label, *_ in rows:
            repo = repos.get(full.lower())
            if not repo:
                continue
            v = classify(repo, slug, names.get(slug, slug))
            if v.status == "uncertain" and args.llm:
                j = llm_judge(repo, slug, names.get(slug, slug))
                if j is not None:
                    v.status = "verified" if j[0] else "rejected"
                    v.evidence.append(f"LLM: {'belongs' if j[0] else 'does not belong'} — {j[1]}")
            pred = 1 if v.status == "verified" else 0 if v.status == "rejected" else None
            truth = int(label)
            if pred is None:
                tally["uncertain"] += 1; tally[f"uncertain_{truth}"] += 1
                wrong.append(("?", full, slug, truth, v))
            elif pred == truth:
                tally["right"] += 1; tally[f"tp" if truth else "tn"] += 1
            else:
                tally["wrong"] += 1; tally["fp" if pred else "fn"] += 1
                wrong.append(("✗", full, slug, truth, v))
        decided = tally["right"] + tally["wrong"]
        keep_ok = tally["tp"] + tally["uncertain_1"] + tally["tn"]
        total = decided + tally["uncertain"]
        base = sum(1 for r in rows if r[0].lower() in repos and r[2] == "1")
        print(f"publishing accuracy (uncertain kept): {keep_ok}/{total} = {keep_ok / max(total, 1):.1%}"
              f"   · today, everything published: {base}/{total} = {base / max(total, 1):.1%}")
        print(f"gold pairs: {decided + tally['uncertain']} · decided {decided} · accuracy on decided {tally['right'] / max(decided, 1):.1%}"
              f" · uncertain {tally['uncertain']} (true {tally['uncertain_1']}, false {tally['uncertain_0']})")
        print(f"  true positives {tally['tp']} · true negatives {tally['tn']} · false positives {tally['fp']} · false negatives {tally['fn']}")
        for mark, full, slug, truth, v in wrong:
            print(f"{mark} {full} in {slug}: truth={'belongs' if truth else 'NOT'} got {v.status} ({v.score}) — " + "; ".join(v.evidence))
        return 0

    # Which projects changed since the last run (see "incremental runs" above).
    rows = fingerprint_rows(conn, list(member))
    CLONE_OWNERS.clear()
    for row in rows.values():
        CLONE_OWNERS[re.sub(r"\W+", " ", row["description"].lower()).strip()].add(row["owner"].lower())
    thresholds = sorted({v for v in MIN_STARS.values() if v > 0})
    fps: dict[str, str] = {}
    for full, current in member.items():
        row = rows.get(full)
        if not row:
            continue
        key = re.sub(r"\W+", " ", row["description"].lower()).strip()
        spam = len(key) >= 30 and len(CLONE_OWNERS.get(key, ())) >= CLONE_MIN_OWNERS
        band = sum(row["stars"] >= t for t in thresholds)
        fps[full] = hashlib.sha1(json.dumps([sorted(current), row["meta"], row["files"], band, spam]).encode()).hexdigest()
    state = load_state()
    rules = rules_hash()
    last_full = state.get("fullAt") or ""
    stale = not last_full or datetime.fromisoformat(last_full) < datetime.now(timezone.utc) - timedelta(days=FULL_EVERY_DAYS)
    why_full = ("--full" if args.full else "no earlier run" if not state else "the rules changed" if state.get("rules") != rules
                else f"{FULL_EVERY_DAYS} days since the last full run" if stale else "")
    known = {} if why_full else state.get("repos", {})
    todo = [full for full in member if full in fps and known.get(full) != fps[full]]
    print(f"{len(todo)} of {len(member)} repos to sort " + (f"(full run: {why_full})" if why_full else "(the rest are unchanged since the last run)"))

    repos = load_repos(conn, todo) if todo else {}
    plans: list[tuple[Repo, Plan]] = []
    skipped = len(member) - len(fps)
    for full in todo:
        repo = repos.get(full)
        if not repo or not repo.fetched:   # no manifests yet: leave it as it is
            skipped += 1
            continue
        plans.append((repo, plan_repo(repo, member[full], names)))

    tot = Counter()
    moved: dict[str, Counter] = defaultdict(Counter)
    for repo, plan in plans:
        tot["pairs kept"] += len(plan.keep); tot["pairs added"] += len(plan.add); tot["pairs removed"] += len(plan.remove)
        tot["repos moved"] += bool(plan.add or plan.remove)
        tot["repos kept by fallback"] += bool(plan.fallback)
        for s in plan.remove:
            moved[s]["out"] += 1
        for s in plan.add:
            moved[s]["in"] += 1
    print(f"{len(plans)} repos classified ({skipped} without manifests left unchanged)")
    print("  " + " · ".join(f"{k} {v}" for k, v in tot.items()))
    if args.report or not args.write:
        for s, c in sorted(moved.items(), key=lambda kv: -(kv[1]["in"] + kv[1]["out"]))[:25]:
            print(f"  {s:14} +{c['in']:4} in   -{c['out']:4} out")
    if args.write:
        updates, inserts = [], []
        with conn.cursor() as cur:
            cur.execute("SELECT id, slug FROM technologies")
            tech_ids = {r["slug"]: r["id"] for r in cur.fetchall()}
            tid = lambda s: tech_ids.get(technology_slug(s)) or tech_ids.get(s)
            # Only pairs whose status, confidence or evidence changed are written, in one batch:
            # the database is remote, and one statement per pair took minutes.
            cur.execute("""SELECT repository_id, technology_id, status, confidence, evidence FROM repository_technologies
                            WHERE repository_id = ANY(%s)""", ([repo.id for repo, _ in plans],))
            stored = {(row["repository_id"], row["technology_id"]): row for row in cur.fetchall()}

            def same(row, v) -> bool:
                ev = row["evidence"] if isinstance(row["evidence"], list) else json.loads(row["evidence"] or "null")
                return (row["status"] == v.status and ev == v.evidence
                        and abs(float(row["confidence"] or 0) - max(0, min(99.99, v.score))) < 0.01)

            for repo, plan in plans:
                for v in [*plan.keep.values(), *plan.remove.values()]:
                    t = tid(v.slug)
                    row = stored.get((repo.id, t))
                    if t and not (row and same(row, v)):
                        updates.append((v.status, max(0, min(99.99, v.score)), json.dumps(v.evidence), repo.id, t))
                for v in plan.add.values():
                    if tid(v.slug):
                        inserts.append((repo.id, tid(v.slug), max(0, min(99.99, v.score)), json.dumps(v.evidence)))
            if updates:
                cur.executemany("""UPDATE repository_technologies SET status = %s, confidence = %s, evidence = %s,
                                       verified_at = now(), updated_at = now()
                                   WHERE repository_id = %s AND technology_id = %s
                                     AND NOT manual_override""", updates)
            if inserts:
                cur.executemany("""INSERT INTO repository_technologies
                                       (repository_id, technology_id, confidence, status, auto_approved, evidence, verified_at)
                                   VALUES (%s, %s, %s, 'verified', true, %s, now())
                                   ON CONFLICT (repository_id, technology_id) DO UPDATE
                                     SET status = 'verified', confidence = EXCLUDED.confidence, evidence = EXCLUDED.evidence,
                                         auto_approved = true, verified_at = now(), updated_at = now()
                                     WHERE NOT repository_technologies.manual_override""", inserts)
        conn.commit()
        print(f"wrote {len(updates)} changed pairs and {len(inserts)} new ones")
        # The publish-time cross-gallery scrub reads this, so it never undoes a
        # verdict or takes a project out of its last gallery. Unchanged projects keep their
        # earlier verdicts; projects no longer in any gallery drop out.
        verdict_file = REPO_ROOT / "workers" / "projects" / ".gallery-verdicts.json"
        sorted_now = {r.full_name.lower() for r, _ in plans}
        try:
            verdicts = {} if why_full else json.loads(verdict_file.read_text())
        except (OSError, json.JSONDecodeError):
            verdicts = {}
        verdicts = {k: v for k, v in verdicts.items() if k.split("|")[0] in member and k.split("|")[0] not in sorted_now}
        verdicts.update({f"{r.full_name.lower()}|{s}": v.status for r, pl in plans for s, v in {**pl.keep, **pl.add}.items()})
        verdict_file.write_text(json.dumps(verdicts))
        print(f"stored verdicts for {len(plans)} repos ({len(verdicts)} pairs in all) → {verdict_file.name}")
        # Remember what was sorted, so the next run skips what has not changed since.
        repos_state = {} if why_full else {k: v for k, v in state.get("repos", {}).items() if k in member}
        repos_state.update({r.full_name.lower(): fps[r.full_name.lower()] for r, _ in plans})
        STATE_FILE.write_text(json.dumps({"rules": rules, "fullAt": datetime.now(timezone.utc).isoformat() if why_full else last_full,
                                          "repos": repos_state}))
    return 0

if __name__ == "__main__":
    raise SystemExit(main())
