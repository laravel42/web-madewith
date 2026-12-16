#!/usr/bin/env python3
"""Run the workers' offline tests without pytest: every test_* function in tests/test_*.py.

    workers/.venv/bin/python workers/run_tests.py

Tests that need the local database or a missing fixture are listed in SKIP with the reason.
"""
import importlib.util
import sys
import traceback
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DIRS = ["quality/tests", "projects/tests", "github/tests", "videos/tests"]
SKIP = {
    "test_categorize_laravel.py": "needs DATABASE_URL",
    "test_classify_engine.py": "its fixture worker/test/fixtures/golden.json no longer exists",
}


def main() -> int:
    passed, failed, skipped = 0, [], []
    for d in DIRS:
        for f in sorted((ROOT / d).glob("test_*.py")):
            if f.name in SKIP:
                skipped.append(f"{d}/{f.name}: {SKIP[f.name]}")
                continue
            sys.path.insert(0, str(f.parent.parent))
            sys.path.insert(0, str(f.parent))
            spec = importlib.util.spec_from_file_location(f"{d.replace('/', '_')}_{f.stem}", f)
            mod = importlib.util.module_from_spec(spec)
            try:
                spec.loader.exec_module(mod)
            except Exception:  # noqa: BLE001
                failed.append(f"{d}/{f.name}: import failed\n{traceback.format_exc(limit=3)}")
                continue
            for name in sorted(n for n in dir(mod) if n.startswith("test_")):
                fn = getattr(mod, name)
                if not callable(fn):
                    continue
                try:
                    fn() if fn.__code__.co_argcount == 0 else (_ for _ in ()).throw(TypeError("needs fixtures"))
                    passed += 1
                except TypeError as e:
                    if "needs fixtures" in str(e):
                        skipped.append(f"{d}/{f.name}::{name}: takes pytest fixtures")
                    else:
                        failed.append(f"{d}/{f.name}::{name}\n{traceback.format_exc(limit=4)}")
                except Exception:  # noqa: BLE001
                    failed.append(f"{d}/{f.name}::{name}\n{traceback.format_exc(limit=4)}")
    for s in skipped:
        print(f"skip  {s}")
    for f in failed:
        print(f"FAIL  {f}")
    print(f"{passed} passed, {len(failed)} failed, {len(skipped)} skipped")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
