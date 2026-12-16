"""Command line for the quality pipeline.

    python workers/quality list                         # stages and pipelines
    python workers/quality run projects                 # a pipeline, dry run: what would change
    python workers/quality run projects --apply         # change it
    python workers/quality run articles.links --apply   # one stage
    python workers/quality run nightly --apply          # projects, articles and videos
    python workers/quality run predeploy --check        # pre-deploy gate (exit 1 on a blocking problem)
    python workers/quality run site.crawl --live --sample 300

Options: --apply, --limit N, --model sonnet, --refresh new|all|none (projects.licenses), --workers N
(projects.gallery-fit), --no-judge (projects.gallery-fit: act on stored verdicts only), --check /
--live / --sample / --urls / --concurrency / --rate (site.crawl),
--current / --baseline START:END and --inspect N (site.search). Exit status 1 when a stage fails.
"""
from __future__ import annotations

import argparse

from .pipeline import run
from .stages import PIPELINES, STAGES
from .stages.base import Context


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="quality", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("list", help="stages and pipelines")
    p = sub.add_parser("run", help="run stages or pipelines")
    p.add_argument("names", nargs="+")
    p.add_argument("--apply", action="store_true", help="change files and the database (default: dry run)")
    p.add_argument("--limit", type=int, default=0)
    p.add_argument("--model", default="sonnet")
    p.add_argument("--refresh", choices=["new", "all", "none"], default="new")
    p.add_argument("--workers", type=int, default=4)
    p.add_argument("--no-judge", action="store_true")
    p.add_argument("--check", action="store_true")
    p.add_argument("--live", action="store_true")
    p.add_argument("--sample", type=int, default=200)
    p.add_argument("--urls")
    p.add_argument("--concurrency", type=int, default=4)
    p.add_argument("--rate", type=float, default=8)
    p.add_argument("--current", help="site.search: period START:END (default: last 28 days)")
    p.add_argument("--baseline", help="site.search: period START:END (default: the one before --current)")
    p.add_argument("--inspect", type=int, default=0, help="site.search: URL-inspect the N pages that lost most")
    args = ap.parse_args(argv)

    if args.cmd == "list":
        for name, mod in STAGES.items():
            print(f"{name:<22} {mod.DESCRIPTION}{'' if mod.WRITES else '  (read-only)'}")
        print("\npipelines:")
        for name, stages in PIPELINES.items():
            print(f"{name:<22} {' → '.join(stages)}")
        return 0
    options = {k: getattr(args, k) for k in ("refresh", "workers", "no_judge", "check", "live", "sample", "urls", "concurrency", "rate", "current", "baseline", "inspect")}
    ctx = Context(apply=args.apply, limit=args.limit, model=args.model, options=options)
    results = run(args.names, ctx)
    return 0 if all(r.ok for r in results) else 1
