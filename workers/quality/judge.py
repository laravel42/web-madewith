"""Batch judgments from Claude through the `claude` CLI (the signed-in subscription), as JSON:
one call per batch, every call logged like the workers' other model calls (workers/utils/llm_trace).

    verdicts = judge(PROMPT, items, model="sonnet")   # items: list of dicts, each gets an "id"
"""
from __future__ import annotations

import json
import re
import subprocess
import sys
import time

from . import paths

sys.path.insert(0, str(paths.WORKERS / "utils"))
import llm_trace  # noqa: E402


def judge(prompt_template: str, items: list[dict], model: str = "sonnet", caller: str = "quality.judge") -> list[dict]:
    """`prompt_template` has one `{entries}` slot; each item is sent as a JSON line with an `id`
    (its index). Returns the model's list, each element with that `id`. Raises on a reply that is
    not a JSON list, so the caller can retry or skip the batch."""
    entries = "\n".join(json.dumps({"id": i, **item}, ensure_ascii=False) for i, item in enumerate(items))
    prompt = prompt_template.replace("{entries}", entries)
    t0 = time.monotonic()
    r = subprocess.run(["claude", "-p", "--model", model, "--output-format", "json", "--tools", ""],
                       input=prompt, capture_output=True, text=True, timeout=600)
    ms = round((time.monotonic() - t0) * 1000)
    try:
        reply = json.loads(r.stdout)
    except json.JSONDecodeError:
        reply = {}
    text = reply.get("result", "") if isinstance(reply, dict) else ""
    m = re.search(r"\[.*\]", text, re.S)
    error = None if m else f"no JSON list in reply: {(text or r.stderr)[:200]}"
    llm_trace.record(provider="claude-cli", endpoint="claude", model=model, prompt=prompt, response=text, ms=ms,
                     error=error, usage={"costUsd": reply.get("total_cost_usd")} if isinstance(reply, dict) else None,
                     caller=caller)
    if error:
        raise RuntimeError(error)
    return [v for v in json.loads(m.group(0)) if isinstance(v, dict) and isinstance(v.get("id"), int) and 0 <= v["id"] < len(items)]
