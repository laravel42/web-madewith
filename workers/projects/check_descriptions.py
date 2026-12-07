"""Quality check for the LLM-written "About this project" descriptions.

Reads every repositories.metadata.generated_description from Postgres and runs
mechanical checks on it: the expected headings (two required, two optional), length, talk about the
future (the old Roadmap section invented plans), text about its own source,
links/code/HTML in the body, other languages, odd characters, the abstract,
filler words and sentences repeated across descriptions.

    workers/.venv/bin/python workers/projects/check_descriptions.py           # report
    workers/.venv/bin/python workers/projects/check_descriptions.py --list    # failing repos, one per line

`--list` prints owner/name for every description with a blocking problem, so
they can be rewritten:  ... --list | xargs -n1 discovery_worker.py --no-publish --repo
"""
from __future__ import annotations

import argparse
import collections
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from madewith_scraper import db  # noqa: E402

HEADINGS = ["Introduction", "Key Features", "Ecosystem and Community", "Use Cases"]
REQUIRED = HEADINGS[:2]
RETIRED = {"Conclusion", "Roadmap and Future Development"}
MIN_WORDS, MAX_WORDS = 120, 700
ABSTRACT_MAX = 300
# Typographic characters a careful English writer uses; anything else non-ASCII is flagged.
ALLOWED = set("—–’‘“”…•·×→←↔€£¥©®™°±é")

# (label, pattern, blocking). Blocking problems make --list.
CHECKS: list[tuple[str, str, bool]] = [
    ("talks about the future", r"\broadmap\b|\b(planned|upcoming) (features?|improvements?|releases?|support)\b"
                               r"|\bfuture (releases?|versions?|updates?)\b|\bplans to\b|\bwill (soon|add|introduce|expand)\b", True),
    ("talks about its source", r"\b(the|this) (provided|given|supplied) (readme|context|text|information|data|website|source)\b"
                               r"|\bbased on the (readme|provided|available|source)\b|\bthe readme (says|states|mentions|notes)\b"
                               r"|\bgrounding source\b", True),
    ("AI self-reference", r"\bas an ai\b|\bI (cannot|can't|don't have|am unable)\b", True),
    ("mentions the directory", r"\bmadewith|\bthe gallery\b|\bthe directory\b|\bcatalogued\b", True),
    ("HTML in the body", r"<(?!https?:)[a-zA-Z/][^>]*>", True),
    ("code block", r"```", False),
    ("URL in the body", r"https?://", False),
    ("placeholder", r"\b(TBD|TODO)\b|\[(insert|project name|your)", True),
    ("says something is unknown", r"\bnot (explicitly )?(mentioned|specified|documented|stated|disclosed)\b", False),
    ("star count in text", r"\b\d[\d,.]*\s*(k|K|thousand|million)?\+?\s*(GitHub )?stars\b", False),
]
FILLER = ["robust", "seamless", "empower", "leverag", "vibrant", "thriving", "cutting-edge",
          "harness", "unlock", "elevate", "whether you", "game-chang", "look no further"]
NON_LATIN = re.compile(r"[Ѐ-ӿ֐-ۿ฀-๿぀-ヿ㐀-鿿가-힯]")


def body_words(md: str) -> int:
    return len(re.findall(r"\b\w+\b", re.sub(r"(?m)^#.*$", "", md)))


def check(name: str, md: str, abstract: str) -> list[tuple[str, bool, str]]:
    """Problems as (label, blocking, excerpt)."""
    out: list[tuple[str, bool, str]] = []
    # Retired sections are stripped at publish, so judge the text as it renders.
    md = re.sub(r"(?ms)^#+\s*(?:Conclusion|Roadmap and Future Development)\s*$.*?(?=^#+\s|\Z)", "", md)
    heads = [h.strip() for h in re.findall(r"(?m)^#+\s*(.+?)\s*$", md)]
    if heads[:2] != REQUIRED or heads != [h for h in HEADINGS if h in heads]:
        out.append(("wrong headings", True, " | ".join(heads)))
    w = body_words(md)
    if not MIN_WORDS <= w <= MAX_WORDS:
        out.append((f"length outside {MIN_WORDS}-{MAX_WORDS} words", w < 150, f"{w} words"))
    for label, pat, blocking in CHECKS:
        m = re.search(pat, md, flags=re.I)
        if m:
            out.append((label, blocking, md[max(0, m.start() - 60):m.end() + 60].replace("\n", " ")))
    if NON_LATIN.search(md):
        out.append(("non-English text", True, NON_LATIN.search(md).group(0)))
    odd = sorted({c for c in md if ord(c) > 127 and c not in ALLOWED and not NON_LATIN.match(c)})
    if odd:
        out.append(("odd characters", False, " ".join(f"U+{ord(c):04X}" for c in odd)))
    short = name.split("/")[-1].lower().replace("-", " ").replace("_", " ")
    intro = md.split("\n#", 2)[0].lower().replace("-", " ").replace("_", " ")
    if short not in intro:
        out.append(("project name missing from the Introduction", False, name))
    if not abstract:
        out.append(("no abstract", False, ""))
    elif len(abstract) > ABSTRACT_MAX:
        out.append((f"abstract over {ABSTRACT_MAX} characters", False, f"{len(abstract)} chars"))
    return out


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--list", action="store_true", help="Print only the repos with a blocking problem.")
    parser.add_argument("--examples", type=int, default=4, help="Examples per problem in the report.")
    args = parser.parse_args()

    conn = db.connect()
    with conn.cursor() as cur:
        cur.execute("""SELECT full_name,
                              metadata->'generated_description'->>'markdown' AS md,
                              metadata->'generated_description'->>'model' AS model,
                              metadata->'generated_abstract'->>'text' AS abstract
                       FROM repositories WHERE metadata->'generated_description' IS NOT NULL""")
        rows = cur.fetchall()
    conn.close()

    problems: dict[str, list[tuple[str, str]]] = collections.defaultdict(list)
    blocking: set[str] = set()
    sentences: collections.Counter[str] = collections.Counter()
    filler: collections.Counter[str] = collections.Counter()
    words: list[int] = []
    for r in rows:
        name, md = r["full_name"], r["md"] or ""
        words.append(body_words(md))
        for label, is_blocking, excerpt in check(name, md, (r["abstract"] or "").strip()):
            problems[label].append((name, excerpt))
            if is_blocking:
                blocking.add(name)
        low = md.lower()
        for f in FILLER:
            if f in low:
                filler[f] += 1
        short = re.escape(name.split("/")[-1])
        for s in re.split(r"(?<=[.!?])\s+|\n", md):
            s = re.sub(short, "X", s.strip(), flags=re.I)
            if len(s) > 50 and not s.startswith("#"):
                sentences[s] += 1

    if args.list:
        print("\n".join(sorted(blocking)))
        return 0

    n = len(rows)
    if not n:
        print("no descriptions yet")
        return 0
    words.sort()
    print(f"{n} descriptions · models: {dict(collections.Counter(r['model'] for r in rows))}")
    print(f"length: min {words[0]}, median {words[n // 2]}, max {words[-1]} words")
    print(f"clean: {n - len({x for v in problems.values() for x, _ in v})} · "
          f"with a blocking problem: {len(blocking)} ({100 * len(blocking) / n:.1f}%)\n")
    for label, items in sorted(problems.items(), key=lambda kv: -len(kv[1])):
        print(f"## {label}: {len(items)}")
        for name, excerpt in items[:args.examples]:
            print(f"   {name}: {excerpt[:200]}")
    repeated = [(c, s) for s, c in sentences.most_common(10) if c >= 3]
    print(f"\n## sentences repeated in 3+ descriptions: {len(repeated)}")
    for c, s in repeated:
        print(f"   {c}× {s[:160]}")
    print("\n## filler words (descriptions using each): "
          + ", ".join(f"{w} {c} ({100 * c / n:.0f}%)" for w, c in filler.most_common()))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
