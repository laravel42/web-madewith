"""Runs stages and named pipelines, prints a summary per stage and records each result in
workers/logs/quality/<date>/<time>-<stage>.json."""
from __future__ import annotations

import json
import time
from dataclasses import asdict
from datetime import datetime, timezone

from . import paths
from .stages import PIPELINES, STAGES
from .stages.base import Context, Result


def run_stage(name: str, ctx: Context) -> Result:
    stage = STAGES[name]
    print(f"▸ {name}{'' if ctx.apply or not stage.WRITES else ' (dry run)'}: {stage.DESCRIPTION}", flush=True)
    t0 = time.monotonic()
    try:
        result = stage.run(ctx)
    except Exception as e:  # noqa: BLE001 — one failing stage is reported, the run goes on
        result = Result(name, summary=f"failed: {e}", ok=False)
    if ctx.apply and ctx._catalog is not None:
        result.written += ctx.catalog.save()
    seconds = round(time.monotonic() - t0)
    print(f"  {'✓' if result.ok else '✗'} {result.summary} ({seconds}s)", flush=True)
    now = datetime.now(timezone.utc)
    out = paths.LOGS / now.strftime("%Y-%m-%d") / f"{now:%H%M%S}-{name}.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps({"at": now.isoformat(timespec="seconds"), "applied": ctx.apply, "seconds": seconds,
                               **asdict(result)}, indent=1, default=str))
    return result


def run(names: list[str], ctx: Context) -> list[Result]:
    order = [s for n in names for s in (PIPELINES.get(n, [n]))]
    unknown = [n for n in order if n not in STAGES]
    if unknown:
        raise SystemExit(f"unknown stage(s): {', '.join(unknown)}. Stages: {', '.join(STAGES)}; pipelines: {', '.join(PIPELINES)}")
    return [run_stage(n, ctx) for n in order]
