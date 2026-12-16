"""
Checks for model-written project text (About, summary, SEO title and description) before it is
saved, and over everything already published (quality_report.py). Deterministic and offline: each
check returns a short code and the offending snippet, so a writer can retry with the reason and a
report can count problems by type.

  from content_checks import check
  problems = check(markdown, name="drawDB", license="AGPL-3.0", source=readme_text)
  # [("license_mismatch", "drawDB is open source under the MIT license."), ...]

Checks:
  license_mismatch   a sentence states a license other than the repository's (or any, when it has none)
  prompt_leak        the text talks about the prompt, the source block or itself as an AI
  install_unverified an install command for a package the source never names
  version_unverified a version number ("v5", "2.4.1") the source never gives
  repeated_paragraph the same paragraph twice
  keyword_stuffing   one word (not the project's name) making up more than 6% of a 250+ word text
  broken_markdown    an unclosed code fence or an empty link
  bad_link           a link that is not http(s), mailto, a site path or an in-page anchor
"""
from __future__ import annotations

import re
from collections import Counter

FAMILIES = [
    ("AGPL", r"\bAGPL|GNU Affero"),
    ("LGPL", r"\bLGPL|GNU Lesser"),
    ("GPL", r"\bGPL|GNU General Public"),
    ("MIT", r"\bMIT(?=[- ]licen|[- ]License|\b[^.]{0,12}\blicen)|under (?:the |an? )?MIT\b"),
    ("Apache", r"\bApache(?:[- ]2(?:\.0)?\b|[- ]licen|[- ]License)|under (?:the )?Apache\b"),
    ("BSD", r"\bBSD(?:-[234]|[- ]licen|[- ]License|[- ]style)|under (?:the |a )?BSD\b"),
    ("MPL", r"\bMPL\b|Mozilla Public"),
    ("ISC", r"\bISC(?=[- ]licen|[- ]License)|under (?:the |an )?ISC\b"),
    ("Unlicense", r"\bUnlicense\b"),
    ("CC0", r"\bCC0\b"),
]
FAM_RX = [(f, re.compile(rx)) for f, rx in FAMILIES]
CLAIM = re.compile(r"licen[cs]|released under|distributed under|available under|open[- ]source under|under the terms", re.I)
NO_LICENSE = {"", "—", "-", "NONE"}

LEAK = re.compile(
    r"grounding source|<<<SOURCE|SOURCE>>>|\bas an ai language model\b|\bI am an ai\b|\bthe (?:prompt|task|brief) (?:asks|says|requires)|"
    r"\bI (?:cannot|can't|don't have) (?:access|browse)|\bhere is the (?:rewritten|requested|readme|description)\b|"
    r"\b(?:target|required) word count\b",
    re.I)
INSTALL = re.compile(
    r"\b(?:npm (?:i|install|add)|yarn add|pnpm (?:add|i|install)|bun add|pip3? install|uv add|poetry add|"
    r"composer require|cargo (?:add|install)|go (?:get|install)|gem install|dotnet add package)\s+((?:-{1,2}[\w-]+\s+)*)([@\w./:-]+)",
    re.I)
VERSION = re.compile(r"(?<![\w.])(?:v\d+(?:\.\d+){0,2}|\d+\.\d+(?:\.\d+)?)(?![\w.])")
STOP = set("""a an and are as at be by can for from has have in into is it its of on or that the this to
with you your their they which will was were not but more most all any each also it's than then
when where what who how use uses using used""".split())


def family(spdx: str | None) -> str | None:
    s = (spdx or "").upper()
    if s.startswith("0BSD"):
        return "BSD"
    for f, _ in FAMILIES:
        if s.startswith(f.upper()):
            return f
    return None


def sentences(text: str) -> list[str]:
    out = []
    for line in text.split("\n"):
        out += [s for s in re.split(r"(?<=[.!?])\s+", line) if s.strip()]
    return out


def license_problems(text: str, license: str | None) -> list[str]:
    if (license or "").strip().upper() in ("NOASSERTION", "OTHER"):
        return []  # a license file GitHub cannot identify: claims about it cannot be checked
    own = family(license)
    unknown = (license or "").strip().upper() in NO_LICENSE
    bad = []
    for s in sentences(text):
        if not CLAIM.search(s):
            continue
        named = {f for f, rx in FAM_RX if rx.search(s)}
        if (unknown and named) or (own and named - {own}) or (not unknown and not own and named):
            bad.append(s.strip())
    return bad


def check(text: str, *, name: str = "", license: str | None = None, source: str | None = None) -> list[tuple[str, str]]:
    """Problems in one model-written text. `source` is what the model was given (README, facts):
    install commands and versions are checked against it only when it is passed."""
    text = text or ""
    problems: list[tuple[str, str]] = []
    for s in license_problems(text, license):
        problems.append(("license_mismatch", s[:200]))
    for m in LEAK.finditer(text):
        problems.append(("prompt_leak", text[max(0, m.start() - 40): m.end() + 40].strip()))
    if source is not None:
        src = source.lower()
        for m in INSTALL.finditer(text):
            pkg = m.group(2).strip("`'\".,;:)").lower()
            base = re.sub(r"@[^/]*$", "", pkg) if not pkg.startswith("@") else re.sub(r"(@[^/]+/[^@]+)@.*$", r"\1", pkg)
            if base and base not in src and base.split("/")[-1] not in src:
                problems.append(("install_unverified", m.group(0)[:120]))
        prose = re.sub(r"\]\([^)]*\)|https?://\S+", "", text)
        for v in sorted(set(VERSION.findall(prose))):
            if v.lower().lstrip("v") not in src:
                problems.append(("version_unverified", v))
    paras = [re.sub(r"\W+", " ", p).strip().lower() for p in re.split(r"\n\s*\n", text)]
    for p, n in Counter(p for p in paras if len(p) > 80).items():
        if n > 1:
            problems.append(("repeated_paragraph", p[:120]))
    words = [w for w in re.findall(r"[a-z][a-z0-9+#.-]*", text.lower()) if w not in STOP and len(w) > 2]
    if len(words) >= 250:
        own_name = {w for w in re.findall(r"[a-z][a-z0-9+#.-]*", (name or "").lower())}
        for w, n in Counter(words).most_common(3):
            if n / len(words) > 0.06 and w not in own_name:
                problems.append(("keyword_stuffing", f"{w} ×{n} of {len(words)} words"))
    if len(re.findall(r"^\s*```", text, re.M)) % 2:
        problems.append(("broken_markdown", "unclosed code fence"))
    for label, href in re.findall(r"(?<!!)\[([^\]]*)\]\(([^)]*)\)", text):
        h = href.strip().split(" ")[0]
        if not h:
            problems.append(("broken_markdown", f"empty link [{label[:40]}]()"))
        elif not re.match(r"^(https?://[^\s/]+\.[^\s]+|mailto:|/|#)", h):
            problems.append(("bad_link", h[:120]))
    return problems
