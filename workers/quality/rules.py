"""What generated project text may claim, from shared/content-rules.json (also read by
src/admin/api/seo.mjs): license families and claims, prompt leaks, and the deterministic checks
run before a text is saved and over everything published.

  license_kind("AGPL-3.0") → "spdx";  license_kind("NOASSERTION") → "custom";  license_kind("—") → "none"
  check(text, name=…, license=…, source=…) → [(code, detail), …]
  fix_license_sentences(text, name, license) → (new text, replaced sentences)
"""
from __future__ import annotations

import json
import re
from collections import Counter
from typing import Iterable

from . import paths

_RULES = json.loads(paths.RULES.read_text(encoding="utf-8"))
FAMILIES: list[tuple[str, str, re.Pattern]] = [
    (f["name"], f["spdxPrefix"], re.compile(f["pattern"])) for f in _RULES["licenseFamilies"]]
CLAIM = re.compile(_RULES["licenseClaim"], re.I)
LEAK = re.compile(_RULES["promptLeak"], re.I)
NO_LICENSE = {s.upper() for s in _RULES["noLicense"]}
CUSTOM_LICENSE = {s.upper() for s in _RULES["customLicense"]}

# ---------------------------------------------------------------------------------------- licenses


def license_kind(spdx: str | None) -> str:
    """"spdx" (GitHub identified it), "custom" (a license file GitHub cannot identify:
    NOASSERTION) or "none" (no license file; stored as "—")."""
    s = (spdx or "").strip().upper()
    if s in NO_LICENSE:
        return "none"
    if s in CUSTOM_LICENSE:
        return "custom"
    return "spdx"


def family(spdx: str | None) -> str | None:
    s = (spdx or "").upper()
    if s.startswith("0BSD"):
        return "BSD"
    return next((name for name, prefix, _ in FAMILIES if s.startswith(prefix)), None)


def named_families(text: str) -> set[str]:
    return {name for name, _, rx in FAMILIES if rx.search(text)}


# Sentence ends followed by more text; a capital letter is not required ("…editor. drawDB is…").
SENTENCE = re.compile(r"(?<!\be\.g\.)(?<!\bi\.e\.)(?<!\bvs\.)(?<!\betc\.)(?<=[.!?])\s+(?=\S)")
BULLET = re.compile(r"^(\s*(?:[-*+]|\d+\.)\s+)")
LICENSED_ADJECTIVE = re.compile(r"\b(?:GPL|GPLv\d|AGPL|LGPL|MIT|Apache[- ]2(?:\.0)?|BSD|MPL|ISC)[\w.+-]*[- ]licen[cs]ed,?\s+")


def sentences(text: str) -> list[str]:
    return [s for line in text.split("\n") for s in SENTENCE.split(line) if s.strip()]


def wrong_license_claim(sentence: str, spdx: str | None) -> bool:
    """A sentence that states a license (not only names one: "Bootstrap CSS (Apache 2.0)" is a
    dependency's) other than the repository's. Never true for a custom license: what a text says
    about it cannot be checked either way."""
    kind = license_kind(spdx)
    if kind == "custom" or not CLAIM.search(sentence):
        return False
    named = named_families(sentence)
    own = family(spdx)
    return bool(named) and (kind == "none" or not own or bool(named - {own}))


def license_statement(name: str, spdx: str, bullet: bool) -> str | None:
    """What replaces a wrong claim; None (drop it) when the repository has no license file."""
    if license_kind(spdx) == "none":
        return None
    return f"**License**: {spdx}." if bullet else f"{name} is released under the {spdx} license."


def fix_license_sentences(text: str, name: str, spdx: str | None, short: bool = False) -> tuple[str, list[str]]:
    """The text with every sentence claiming another license replaced by one naming the right
    license (or dropped when there is none). A short field (summary, SEO description) of a project
    with no license only loses the adjective: dropping its sentence would empty the summary."""
    if not text or not any(wrong_license_claim(s, spdx) for s in sentences(text)):
        return text, []
    if short and license_kind(spdx) == "none":
        new = LICENSED_ADJECTIVE.sub("", text)
        return (new, [text]) if new != text and not any(wrong_license_claim(s, spdx) for s in sentences(new)) else (text, [])
    changed, lines = [], []
    for line in text.split("\n"):
        stripped = line.lstrip()
        if stripped.startswith(("#", "|")) or not any(wrong_license_claim(s, spdx) for s in SENTENCE.split(line)):
            lines.append(line)
            continue
        m = BULLET.match(line)
        if m:
            changed.append(line.strip())
            new = license_statement(name, spdx, True)
            if new:
                lines.append(m.group(1) + new)
            continue
        out = []
        for s in SENTENCE.split(line):
            if wrong_license_claim(s, spdx):
                changed.append(s.strip())
                new = license_statement(name, spdx, False)
                if new and new not in out:
                    out.append(new)
            else:
                out.append(s)
        lines.append(" ".join(out))
    return re.sub(r"\n{3,}", "\n\n", "\n".join(lines)).strip(), changed


# ------------------------------------------------------------------------------------ text checks

INSTALL = re.compile(
    r"\b(?:npm (?:i|install|add)|yarn add|pnpm (?:add|i|install)|bun add|pip3? install|uv add|poetry add|"
    r"composer require|cargo (?:add|install)|go (?:get|install)|gem install|dotnet add package)\s+((?:-{1,2}[\w-]+\s+)*)([@\w./:-]+)",
    re.I)
VERSION = re.compile(r"(?<![\w.])(?:v\d+(?:\.\d+){0,2}|\d+\.\d+(?:\.\d+)?)(?![\w.])")
FENCE = re.compile(r"^\s*```", re.M)   # a fence opens a line; ``` inside inline code does not count
LINK = re.compile(r"(?<!!)\[([^\]]*)\]\(([^)]*)\)")
STOP = set("""a an and are as at be by can for from has have in into is it its of on or that the this to
with you your their they which will was were not but more most all any each also it's than then
when where what who how use uses using used""".split())

CHECKS = {
    "license_mismatch": "a sentence states a license other than the repository's (or any, when it has none)",
    "prompt_leak": "the text talks about the prompt, the source block or itself as an AI",
    "install_unverified": "an install command for a package the source never names",
    "version_unverified": 'a version number ("v5", "2.4.1") the source never gives',
    "repeated_paragraph": "the same paragraph twice",
    "keyword_stuffing": "one word (not the project's name, topics or technology) making up over 6% of a 250+ word text",
    "broken_markdown": "an unclosed code fence or an empty link",
    "bad_link": "a link that is not http(s), mailto, a site path or an in-page anchor",
}
# What a writer must not save: facts the source does not back.
BLOCKING = ("license_mismatch", "prompt_leak", "install_unverified", "version_unverified", "bad_link")


def check(text: str, *, name: str = "", license: str | None = None, source: str | None = None,
          subject: Iterable[str] = ()) -> list[tuple[str, str]]:
    """Problems in one model-written text. Install commands and versions are checked against
    `source` (what the model was given) only when it is passed."""
    text = text or ""
    problems: list[tuple[str, str]] = []
    problems += [("license_mismatch", s.strip()[:200]) for s in sentences(text) if wrong_license_claim(s, license)]
    problems += [("prompt_leak", text[max(0, m.start() - 40): m.end() + 40].strip()) for m in LEAK.finditer(text)]
    if source is not None:
        src = source.lower()
        for m in INSTALL.finditer(text):
            pkg = m.group(2).strip("`'\".,;:)").lower()
            base = re.sub(r"(@[^/]+/[^@]+)@.*$", r"\1", pkg) if pkg.startswith("@") else re.sub(r"@[^/]*$", "", pkg)
            if base and base not in src and base.split("/")[-1] not in src:
                problems.append(("install_unverified", m.group(0)[:120]))
        prose = re.sub(r"\]\([^)]*\)|https?://\S+", "", text)
        problems += [("version_unverified", v) for v in sorted(set(VERSION.findall(prose))) if v.lower().lstrip("v") not in src]
    # Code samples are left out: two near-identical examples (async and sync) are not a repeat.
    no_code = re.sub(r"^\s*```.*?^\s*```", "", text, flags=re.S | re.M)
    paras = [re.sub(r"\W+", " ", p).strip().lower() for p in re.split(r"\n\s*\n", no_code)]
    problems += [("repeated_paragraph", p[:120]) for p, n in Counter(p for p in paras if len(p) > 80).items() if n > 1]
    # Prose only: identifiers repeat in code samples (Str:: calls, set_* methods) without stuffing.
    prose_text = re.sub(r"`[^`\n]*`", " ", re.sub(r"^\s*\|.*$", " ", no_code, flags=re.M))  # tables repeat their values
    words = [w for w in re.findall(r"[a-z][a-z0-9+#.-]*", prose_text.lower()) if w not in STOP and len(w) > 2]
    if len(words) >= 250:
        # Words the text is about may dominate it: the project's name (also split at - _ .), its
        # topics and its technologies (`subject`). An icon library says "icon" a lot.
        own = set(re.findall(r"[a-z][a-z0-9+#.-]*", (name or "").lower()))
        own |= {w for w in re.split(r"[^a-z0-9+#]+", " ".join([name or "", *subject]).lower()) if w}
        stem = lambda w: re.sub(r"(?<=[a-z])s$", "", re.sub(r"\d+$", "", w))  # noqa: E731  bootstrap3, modules
        own_stems = {stem(w) for w in own}
        problems += [("keyword_stuffing", f"{w} ×{n} of {len(words)} words")
                     for w, n in Counter(words).most_common(3) if n / len(words) > 0.06 and w not in own and stem(w) not in own_stems]
    if len(FENCE.findall(text)) % 2:
        problems.append(("broken_markdown", "unclosed code fence"))
    # Links are read outside code: `Urls['admin:login']()` in a code span is not an empty link.
    prose = re.sub(r"^\s*```.*?^\s*```", "", text, flags=re.S | re.M)
    prose = re.sub(r"`[^`\n]*`", "", prose)
    for label, href in LINK.findall(prose):
        h = href.strip().split(" ")[0]
        if not h:
            problems.append(("broken_markdown", f"empty link [{label[:40]}]()"))
        elif not re.match(r"^(https?://[^\s/]+\.[^\s]+|mailto:|/|#)", h):
            problems.append(("bad_link", h[:120]))
    return problems


def blocking(problems: list[tuple[str, str]]) -> list[tuple[str, str]]:
    return [p for p in problems if p[0] in BLOCKING]


def exceptions() -> set[str]:
    """Documented false positives ("code|record", src/config/quality-exceptions.json), skipped by
    the report and the deploy gate."""
    try:
        return {f"{x['code']}|{x['record']}" for x in json.loads((paths.CONFIG / "quality-exceptions.json").read_text())}
    except (OSError, ValueError, KeyError):
        return set()
