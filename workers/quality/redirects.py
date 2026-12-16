"""The site's redirect map as the build computes it (src/lib/redirect-map.mjs, run through bun):
old path → destination. Project pages whose repo is on no gallery are absent (they answer 404)."""
from __future__ import annotations

import json
import subprocess

from . import paths

SCRIPT = """
import { buildRedirectMap } from "./src/lib/redirect-map.mjs";
console.log(JSON.stringify(Object.fromEntries(buildRedirectMap(new URL(`file://${process.cwd()}/`)))));
"""


def redirect_map() -> dict[str, str]:
    r = subprocess.run(["bun", "-e", SCRIPT], cwd=paths.ROOT, capture_output=True, text=True)
    if r.returncode:
        raise RuntimeError(f"redirect map: {r.stderr.strip()[:300]}")
    return json.loads(r.stdout)
