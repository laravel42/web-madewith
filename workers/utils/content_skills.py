"""SEO skills applied to the site's LLM content generators.

The skills are installed in .claude/skills (npx skills add ...; skills-lock.json) and
configured in src/config/content-skills.json, edited from the admin's Skills page:
which skills are on, for which generators, and a short digest of each skill's
rules for writing content.

- Claude Code generators (the article writer) load the full skills with the Skill
  tool: skill_names() lists them for the prompt.
- Every other generator gets the digests at the top of its prompt (with_skills),
  marked as guidance that gives way to the task's own rules below it, so a
  generator's format rules (JSON only, no links, fixed sections) still win.
"""
from __future__ import annotations

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CONFIG = ROOT / "src" / "config" / "content-skills.json"
SKILLS_DIR = ROOT / ".claude" / "skills"


def _skills(generator: str) -> list[dict]:
    try:
        config = json.loads(CONFIG.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return []
    return [s for s in config.get("skills", []) if s.get("enabled") and generator in s.get("generators", [])]


def skill_names(generator: str) -> list[str]:
    """Enabled skills for a generator that are installed in .claude/skills."""
    return [s["name"] for s in _skills(generator) if (SKILLS_DIR / s["name"] / "SKILL.md").exists()]


def guidelines(generator: str) -> str:
    """The digests of the generator's enabled skills, as one block ("" when none)."""
    parts = [f"{s['name']}:\n{s['digest'].strip()}" for s in _skills(generator) if s.get("digest", "").strip()]
    if not parts:
        return ""
    return ("House writing guidelines, from the site's SEO skills. Apply them only where they fit the task; "
            "when they conflict with the task's own rules below (format, length, links, sections), the task's "
            "rules win.\n\n" + "\n\n".join(parts))


def with_skills(prompt: str, generator: str) -> str:
    """The prompt with the generator's skill guidelines in front of it."""
    block = guidelines(generator)
    return f"{block}\n\n---\n\n{prompt}" if block else prompt
