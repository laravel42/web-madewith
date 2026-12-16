"""Where things live."""
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
WORKERS = ROOT / "workers"
DATA = ROOT / "src" / "data"
CONFIG = ROOT / "src" / "config"
GALLERY_COPY = DATA / "config"
SERVER_COPY = ROOT / "server" / ".data" / "config"
BLOG = ROOT / "src" / "content" / "blog"
DIST = ROOT / "dist"
LOGS = WORKERS / "logs" / "quality"
SITE = "https://madewithwhat.net"
OVERRIDES = CONFIG / "project-overrides.json"
HIDDEN = CONFIG / "hidden-projects.json"
REDIRECTS = DATA / "redirects.json"
MODERATION = CONFIG / "moderation.json"
DOMAIN_CATALOG = CONFIG / "domain-catalog.json"
RULES = ROOT / "shared" / "content-rules.json"
