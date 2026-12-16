"""What every stage shares: the run context and the result it returns.

A stage is a function `run(ctx) -> Result`. It looks at the catalog (or the build, or the
database), works out what is wrong and, only when `ctx.apply` is set, changes it. Without
--apply every stage is a dry run that reports what it would do. Stages are idempotent: run twice,
the second run finds nothing left to do.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from ..catalog import Catalog


@dataclass
class Context:
    apply: bool = False
    limit: int = 0
    model: str = "sonnet"
    options: dict[str, Any] = field(default_factory=dict)
    verbose: bool = False
    _catalog: Catalog | None = None

    @property
    def catalog(self) -> Catalog:
        """Loaded once per run and shared, so later stages see earlier stages' changes."""
        if self._catalog is None:
            self._catalog = Catalog.load()
        return self._catalog

    def log(self, msg: str) -> None:
        print(f"  {msg}", flush=True)


@dataclass
class Result:
    stage: str
    summary: str = ""
    counts: dict[str, int] = field(default_factory=dict)
    items: list[dict] = field(default_factory=list)   # affected records, with evidence
    written: list[str] = field(default_factory=list)  # files changed (with --apply)
    ok: bool = True                                    # False fails the pipeline (e.g. a crawl check)

    def add(self, kind: str, **item) -> None:
        self.counts[kind] = self.counts.get(kind, 0) + 1
        if len(self.items) < 2000:
            self.items.append({"kind": kind, **item})
