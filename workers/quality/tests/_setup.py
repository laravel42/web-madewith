"""Import path for the tests: workers/ on sys.path so `quality` imports as a package."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
