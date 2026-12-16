"""`python workers/quality <command>`: put workers/ on the path so `quality` imports as a package."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from quality.cli import main  # noqa: E402

sys.exit(main())
