#!/usr/bin/env python3
"""
Project texts that name a different license than the repository has ("released under the MIT
license" for an AGPL-3.0 project). The repository's license on GitHub is the truth:

  1. --upstream  looks up every project's current license on GitHub (GraphQL, through `gh`) and
                 caches it in workers/logs/seo/licenses-upstream.json; a project whose license
                 changed gets the new one in the gallery files (no license → NOASSERTION, which
                 hides the license badge).
  2. Each sentence of a project text (summary, About, SEO title and description) that names another
     license is replaced by a plain one naming the right license. Texts set by hand or by the SEO
     rewrites are fixed in src/config/project-overrides.json, the rest in the gallery files.

  python3 workers/utils/fix_license_claims.py --dry-run           # list what would change
  python3 workers/utils/fix_license_claims.py --upstream          # check GitHub, then fix
  python3 workers/utils/fix_license_claims.py --upstream=claims    # check only projects whose text names a license
"""
import glob
import json
import os
import re
import subprocess
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
OVERRIDES = os.path.join(ROOT, "src", "config", "project-overrides.json")
CACHE = os.path.join(ROOT, "workers", "logs", "seo", "licenses-upstream.json")
DRY = "--dry-run" in sys.argv
UPSTREAM = next((a.split("=", 1)[1] if "=" in a else "all" for a in sys.argv if a.startswith("--upstream")), None)
FIELDS = ["desc", "long1", "long2", "descriptionMd", "seoTitle", "seoDescription"]

# License families and how a text names them. AGPL and LGPL are not GPL ("\bGPL" does not match
# inside "AGPL"); MIT, Apache and BSD only count next to "license"/"under" so "Apache Kafka" or
# "BSD sockets" are not license claims.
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


def family(spdx):
    s = (spdx or "").upper()
    if s.startswith("0BSD"):
        return "BSD"
    for f, _ in FAMILIES:
        if s.startswith(f.upper()):
            return f
    return None


def named(text):
    return {f for f, rx in FAM_RX if rx.search(text)}


def no_license(spdx):
    """No license file at all (GitHub reports none; the site stores "—")."""
    return not spdx or spdx in ("-", "—")


def custom_license(spdx):
    """A license file GitHub cannot identify (NOASSERTION): custom or compound terms, e.g.
    Gutenberg's GPL with extra notices. What the text says about it cannot be checked either way,
    so it is left alone."""
    return spdx in ("NOASSERTION", "Other", "OTHER")


def statement(name, spdx, bullet):
    """The sentence that replaces a wrong claim; None (drop it) when the repository states no license
    GitHub recognises: a README may still name one, but nothing verified backs the claim."""
    if no_license(spdx):
        return None
    return f"**License**: {spdx}." if bullet else f"{name} is released under the {spdx} license."


CLAIM = re.compile(r"licen[cs]|released under|distributed under|available under|open[- ]source under|under the terms", re.I)
# Any sentence end followed by more text: a capital is not required ("…editor. drawDB is…" is two
# sentences). Common abbreviations do not end a sentence.
SENTENCE = re.compile(r"(?<!\be\.g\.)(?<!\bi\.e\.)(?<!\bvs\.)(?<!\betc\.)(?<=[.!?])\s+(?=\S)")
BULLET = re.compile(r"^(\s*(?:[-*+]|\d+\.)\s+)")


LICENSED_ADJ = re.compile(r"\b(?:GPL|GPLv\d|AGPL|LGPL|MIT|Apache[- ]2(?:\.0)?|BSD|MPL|ISC)[\w.+-]*[- ]licen[cs]ed,?\s+")


def fix_text(text, name, spdx, short=False):
    """The text with each sentence naming another license replaced; (new text, replaced sentences).
    A short field (summary, SEO description) of a project with no license only loses the adjective
    ("a GPL-licensed, community-driven tool" → "a community-driven tool"): dropping its sentence
    would leave the summary empty."""
    if custom_license(spdx):
        return text, []
    fam = family(spdx)
    # Only a claim about the project's own license: "Bootstrap CSS (Apache 2.0)" names a dependency's.
    wrong = lambda s: bool(CLAIM.search(s)) and bool(named(s) - ({fam} if fam else set()))
    if not text or not wrong(text):
        return text, []
    if short and no_license(spdx):
        new = LICENSED_ADJ.sub("", str(text))
        return (new, [str(text)]) if new != text and not wrong(new) else (text, [])
    changed, lines = [], []
    for line in str(text).split("\n"):
        if not wrong(line) or line.lstrip().startswith("#") or line.lstrip().startswith("|"):
            lines.append(line)
            continue
        m = BULLET.match(line)
        if m:
            changed.append(line.strip())
            new = statement(name, spdx, True)
            if new:
                lines.append(m.group(1) + new)
            continue
        parts = SENTENCE.split(line)
        out = []
        for s in parts:
            if wrong(s):
                changed.append(s.strip())
                new = statement(name, spdx, False)
                if new and new not in out:
                    out.append(new)
            else:
                out.append(s)
        lines.append(" ".join(out))
    return re.sub(r"\n{3,}", "\n\n", "\n".join(lines)).strip(), changed


def ov_for(overrides: dict, full_name: str) -> dict:
    """A project's override entry: the editor keys them by the lowercased name, older entries by
    the name as written. (Missing the lowercase ones left every rewritten text unchecked.)"""
    return overrides.get(full_name.lower()) or overrides.get(full_name) or {}


def load_galleries():
    files = {}
    for f in sorted(glob.glob(os.path.join(ROOT, "src", "data", "*.json"))):
        try:
            d = json.load(open(f))
        except Exception:
            continue
        if isinstance(d, dict) and isinstance(d.get("projects"), list):
            files[f] = d
    return files


def upstream_licenses(names):
    cache = json.load(open(CACHE)) if os.path.exists(CACHE) else {}
    todo = [n for n in names if n not in cache]
    print(f"GitHub: {len(names) - len(todo)} licenses cached, looking up {len(todo)}.", flush=True)
    for i in range(0, len(todo), 50):
        chunk = todo[i:i + 50]
        q = "query{" + " ".join(
            f'r{j}: repository(owner:{json.dumps(n.split("/")[0])}, name:{json.dumps(n.split("/", 1)[1])}){{licenseInfo{{spdxId}}}}'
            for j, n in enumerate(chunk)) + "}"
        r = subprocess.run(["gh", "api", "graphql", "-f", f"query={q}"], capture_output=True, text=True)
        try:
            data = json.loads(r.stdout or "{}").get("data") or {}
        except json.JSONDecodeError:
            data = {}
        if not data:
            print(f"  lookup failed at {i}: {r.stderr.strip()[:200]}", flush=True)
            break
        for j, n in enumerate(chunk):
            v = data.get(f"r{j}")
            if v is not None:  # a repository that is gone or renamed stays unknown
                cache[n] = (v.get("licenseInfo") or {}).get("spdxId")
        if (i // 50) % 20 == 19:
            json.dump(cache, open(CACHE, "w"), indent=1)
            print(f"  {min(i + 50, len(todo))}/{len(todo)}", flush=True)
    os.makedirs(os.path.dirname(CACHE), exist_ok=True)
    json.dump(cache, open(CACHE, "w"), indent=1)
    return cache


def main():
    overrides = json.load(open(OVERRIDES))
    galleries = load_galleries()
    eff = {}
    for d in galleries.values():
        for p in d["projects"]:
            fn = p.get("fullName")
            if fn and fn not in eff:
                eff[fn] = {**p, **ov_for(overrides, fn)}

    if UPSTREAM:
        names = sorted(eff) if UPSTREAM == "all" else sorted(
            fn for fn, q in eff.items() if named(" ".join(str(q.get(k) or "") for k in FIELDS)))
        up = upstream_licenses(names)
    else:
        up = json.load(open(CACHE)) if os.path.exists(CACHE) else {}

    # 1. Licenses that changed on GitHub.
    relicensed = {}
    for fn, q in eff.items():
        if fn in up:
            # None = no license file ("—" on the site); NOASSERTION = a file GitHub cannot identify.
            new = up[fn] or "—"
            old = q.get("license") or "—"
            if new != old and not (no_license(new) and no_license(old)):
                relicensed[fn] = (q.get("license"), new)
    for fn, (old, new) in sorted(relicensed.items()):
        print(f"license {fn}: {old} → {new}")

    # 2. Sentences naming another license.
    touched_files, fixed_projects, sentences = set(), set(), 0
    for f, d in galleries.items():
        for p in d["projects"]:
            fn = p.get("fullName")
            if fn in relicensed:
                if p.get("license") != relicensed[fn][1]:
                    p["license"] = relicensed[fn][1]
                    touched_files.add(f)
            spdx = relicensed.get(fn, (None, eff.get(fn, p).get("license")))[1]
            name = eff.get(fn, p).get("name") or p.get("name") or fn
            for k in FIELDS:
                ov = ov_for(overrides, fn)
                target = ov if k in ov else p
                new, changed = fix_text(target.get(k), name, spdx, short=k != "descriptionMd")
                if changed:
                    target[k] = new
                    sentences += len(changed)
                    fixed_projects.add(fn)
                    if target is p:
                        touched_files.add(f)
                    else:
                        touched_files.add(OVERRIDES)
                    if DRY or len(fixed_projects) <= 3:
                        for c in changed:
                            print(f"{fn} [{k}] {spdx}: {c[:160]}")
    print(f"{len(relicensed)} licenses updated from GitHub; {sentences} sentences fixed in {len(fixed_projects)} projects; "
          f"{len(touched_files)} files{' (dry run)' if DRY else ''}.")
    if DRY:
        return
    for f in touched_files:
        if f == OVERRIDES:
            open(f, "w").write(json.dumps(overrides, indent=1, ensure_ascii=False) + "\n")
        else:
            open(f, "w").write(json.dumps(galleries[f], indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
