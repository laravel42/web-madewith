"""gate: no new content problems since the last deploy that passed.

Runs the deterministic text checks (rules.check) over every published project text and article
body, and compares the problems found with those recorded at the last passing run
(workers/logs/quality/gate-last-pass.json). A problem that is new (a record and code that were
clean before) in a critical check fails the gate: a wrong license claim, prompt leakage, a bad
link or broken Markdown. Problems that already existed are reported, not blocking, so the backlog
can be worked down without stopping deploys. Documented exceptions live in
src/config/quality-exceptions.json ({"code", "record", "reason"}).

With --check the stage fails on a regression and, when it passes, records the new state.
"""
from __future__ import annotations

import json
from datetime import datetime, timezone

from ... import articles, paths, rules
from ..base import Context, Result

DESCRIPTION = "no new critical content problems since the last passing deploy"
WRITES = False
CRITICAL = ("license_mismatch", "prompt_leak", "bad_link", "broken_markdown")
FIELDS = ("desc", "descriptionMd", "seoTitle", "seoDescription")
LAST_PASS = paths.LOGS / "gate-last-pass.json"
EXCEPTIONS = paths.CONFIG / "quality-exceptions.json"


def current_problems(ctx: Context) -> set[str]:
    """"code|record" for every critical problem in published text."""
    cat = ctx.catalog
    out: set[str] = set()
    for key, listings in cat.repos().items():
        p = cat.effective(listings[0])
        for field in FIELDS:
            for code, _ in rules.check(p.get(field) or "", name=p.get("name") or "", license=p.get("license")):
                if code in CRITICAL:
                    out.add(f"{code}|project:{key}:{field}")
    for a in articles.load():
        if not a.live:
            continue
        for code, _ in rules.check(a.body):
            if code in CRITICAL and code != "license_mismatch":  # articles compare licenses, they don't state the repo's
                out.add(f"{code}|article:{a.slug}")
    return out


def run(ctx: Context) -> Result:
    r = Result("site.gate")
    try:
        allowed = {f"{x['code']}|{x['record']}" for x in json.loads(EXCEPTIONS.read_text())}
    except (OSError, ValueError):
        allowed = set()
    now = current_problems(ctx) - allowed
    try:
        before = set(json.loads(LAST_PASS.read_text())["problems"])
        first_run = False
    except (OSError, ValueError, KeyError):
        before, first_run = set(), True
    new = sorted(now - before) if not first_run else []
    fixed = sorted(before - now)
    for p in new:
        code, record = p.split("|", 1)
        r.add("new_" + code, record=record)
    r.counts.update({"critical_problems": len(now), "fixed_since_last_pass": len(fixed)})
    r.items.append({"kind": "fixed", "records": fixed[:500]})
    r.ok = not new
    if ctx.options.get("check") and r.ok:
        LAST_PASS.parent.mkdir(parents=True, exist_ok=True)
        LAST_PASS.write_text(json.dumps({"at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                                         "problems": sorted(now)}, indent=1) + "\n")
    if first_run:
        state = "no earlier pass: " + ("recorded as the baseline" if ctx.options.get("check") else "run with --check to record the baseline")
    else:
        state = f"{len(new)} new, {len(fixed)} fixed since the last pass"
    r.summary = (f"{len(now)} critical text problems ({state})"
                 + ("" if r.ok else ": the deploy would add them; fix them or list them in src/config/quality-exceptions.json"))
    return r
