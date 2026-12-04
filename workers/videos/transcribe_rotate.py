#!/usr/bin/env python3
"""Rotate VPN exit locations between transcription chunks.

A YouTube IP flag on one exit location would otherwise stall the whole queue.
transcribe_youtube.py fails fast after 3 consecutive blocked requests and exits
75; this driver catches that, switches to the next location, and resumes. The
queue is DB-driven and idempotent, so nothing is lost when a chunk is cut short.

Works with any provider offering manual WireGuard configs (SurfShark: dashboard
→ VPN → Manual setup → WireGuard → one .conf per location).

Setup (macOS):
    brew install wireguard-tools bash
    mkdir -p ~/vpn-wg && <download configs there>

Usage (run as your normal user; sudo is used only for wg-quick):
    python workers/videos/transcribe_rotate.py ~/vpn-wg [--chunk N] [--sleep S] [--workers W]

--workers is concurrent fetchers per location. They share one exit IP, so more
workers means faster fetching but faster location burn; 2-3 is the sweet spot
and rotation absorbs the burns.
"""

from __future__ import annotations

import argparse
import atexit
import fcntl
import os
import queue
import re
import signal
import threading
import shutil
import subprocess
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
VENV_PYTHON = HERE.parents[1] / ".venv" / "bin" / "python"
TRANSCRIBER = HERE / "transcribe_youtube.py"

BLOCK_EXIT = 75          # transcribe_youtube.py's "this IP is flagged" signal
MAX_PASSES = 3           # full cycles through every location before giving up
QUEUE_EMPTY_MARKER = "Processing 0 videos"
CHUNK_GAP_SECONDS = 3
# A chunk that prints nothing for this long is stuck on a dead connection (a
# tunnel that came up but passes no traffic): end it and rotate.
STALL_SECONDS = int(os.getenv("TRANSCRIBE_STALL_SECONDS", "180"))
# One run at a time: two runs bring up two tunnels that fight over the same
# routing table, so neither passes traffic and both hang.
LOCK_PATH = Path(os.getenv("XDG_RUNTIME_DIR", "/tmp")) / "madewith-transcribe-rotate.lock"

_active_config: Path | None = None


def die(message: str) -> None:
    print(message, file=sys.stderr)
    raise SystemExit(1)


def python_executable() -> str:
    return str(VENV_PYTHON) if VENV_PYTHON.exists() else sys.executable


def find_modern_bash() -> str:
    """wg-quick is a bash script needing bash 4+. macOS ships 3.2, and sudo's
    PATH finds only that one, so the interpreter has to be passed explicitly."""
    for candidate in ("/opt/homebrew/bin/bash", "/usr/local/bin/bash", "/usr/bin/bash", "/bin/bash"):
        if not os.access(candidate, os.X_OK):
            continue
        probe = subprocess.run(
            [candidate, "-c", 'echo "${BASH_VERSINFO[0]}"'],
            capture_output=True, text=True,
        )
        if probe.returncode == 0 and probe.stdout.strip().isdigit() and int(probe.stdout.strip()) >= 4:
            return candidate
    die("wg-quick needs bash 4+ and only bash 3 was found — run: brew install bash")
    raise AssertionError("unreachable")


class Vpn:
    def __init__(self, wg_quick: str, bash: str) -> None:
        self.wg_quick = wg_quick
        self.bash = bash
        self.wg = shutil.which("wg")
        # Why the last up() failed: "handshake" (the server never answered) or
        # "traffic" (it answered, but nothing gets through). See up().
        self.last_failure = ""
        self.last_probe_error = ""
        # Passwordless mode (install-vpn-sudoers.sh): the configs live in
        # /etc/wireguard, owned by root, and sudo allows exactly
        # "wg-quick up|down <name>" and "wg show <name> latest-handshakes".
        # Tunnels are then addressed by name and sudo never prompts, so the
        # nightly cron job can rotate. Otherwise: config paths and a prompt.
        self.system = False

    def detect_system_mode(self, stems: list[str]) -> None:
        if stems and sys.platform.startswith("linux") and self.wg:
            # Actually run an allowed, harmless command: `sudo -l` would also
            # say yes for a password-protected "(ALL) ALL" admin rule. Without
            # the passwordless rule sudo answers "sudo: ... password"; with it,
            # wg itself runs (and may just report the tunnel is not up).
            probe = self._quiet("sudo", "-n", self.wg, "show", stems[0], "latest-handshakes")
            self.system = not probe.stderr.lstrip().startswith("sudo:")
        if self.system:
            print("VPN: passwordless mode (/etc/wireguard + sudoers rule)")
        elif not sys.stdin.isatty():
            die("No terminal to type the sudo password and no passwordless VPN rule — "
                "run once: sudo workers/videos/install-vpn-sudoers.sh")

    def _target(self, config: Path) -> str:
        return config.stem if self.system else str(config)

    @staticmethod
    def _quiet(*cmd: str) -> subprocess.CompletedProcess:
        return subprocess.run(list(cmd), capture_output=True, text=True)

    def clean_stale(self, configs: list[Path]) -> None:
        """Remove what a killed run leaves behind: tunnel interfaces still up
        (half torn down, without an address) and wg-quick's policy-routing
        rules pointing at now-empty tables. Left in place, a new tunnel reuses
        the same table number and its traffic is steered into the dead ones."""
        stale = [c for c in configs if self._quiet("ip", "link", "show", "dev", c.stem).returncode == 0]
        for config in stale:
            print(f"Removing leftover tunnel interface {config.stem}")
            # wg-quick down removes the interface and its own routing rules;
            # it is also all the passwordless sudo rule allows.
            if self._run("down", self._target(config), quiet=True) != 0 and not self.system:
                subprocess.run(["sudo", "ip", "link", "delete", "dev", config.stem], check=False)
        if self.system:
            return  # orphan rules are harmless and need a broader sudo rule
        # Any other WireGuard tunnel still up (not one of ours) keeps its rules.
        other_wg_up = bool(self._quiet("ip", "-br", "link", "show", "type", "wireguard").stdout.strip())
        for family in ("-4", "-6"):
            rules = self._quiet("ip", family, "rule", "show").stdout.splitlines()
            for line in rules:
                pref, _, rule = line.partition(":")
                rule = rule.strip()
                table = rule.rsplit("lookup ", 1)[-1] if "lookup " in rule else ""
                orphan_fwmark = "fwmark" in rule and table.isdigit() and 51820 <= int(table) < 51900 \
                    and not self._quiet("ip", family, "route", "show", "table", table).stdout.strip()
                # wg-quick's "main suppress_prefixlength 0" rule: only meaningful
                # while a tunnel is up.
                orphan_suppress = "suppress_prefixlength 0" in rule and not other_wg_up
                if orphan_fwmark or orphan_suppress:
                    subprocess.run(["sudo", "ip", family, "rule", "del", "pref", pref.strip()], check=False)

    def handshake_seen(self, iface: str) -> bool:
        if not self.wg:
            return True  # can't tell: don't blame the key
        out = subprocess.run(["sudo", *(["-n"] if self.system else []), self.wg, "show", iface, "latest-handshakes"],
                             capture_output=True, text=True).stdout.split()
        return len(out) >= 2 and out[1] != "0"

    def _run(self, *args: str, quiet: bool = False) -> int:
        stream = subprocess.DEVNULL if quiet else None
        # The sudoers rule names wg-quick itself, so call it directly (no bash
        # wrapper, which only macOS's bash 3 needs) and never prompt.
        cmd = ["sudo", "-n", self.wg_quick, *args] if self.system else ["sudo", self.bash, self.wg_quick, *args]
        return subprocess.run(cmd, stdout=stream, stderr=stream).returncode

    def down(self) -> None:
        global _active_config
        if _active_config is not None:
            self._run("down", self._target(_active_config), quiet=True)
            _active_config = None

    def up(self, config: Path) -> bool:
        global _active_config
        self.down()
        if self._run("up", self._target(config)) != 0:
            print(f"wg-quick up failed for {config.name} — skipping location", file=sys.stderr)
            return False
        _active_config = config
        ip = self.exit_ip()
        print(f"\n=== location {config.stem} — exit IP {ip} ===", flush=True)
        if ip == "?":
            # Up but not passing traffic: transcribing through it would just hang.
            if self.handshake_seen(config.stem):
                self.last_failure = "traffic"
                why = (f"the server answered, but no traffic gets through ({self.last_probe_error or 'no reply'}); "
                       "this server may be overloaded")
            else:
                self.last_failure = "handshake"
                why = ("no handshake with the server: the key was not accepted "
                       "(expired or removed in the Surfshark dashboard?) or UDP 51820 is blocked on this network")
            print(f"{config.stem}: no internet through this tunnel — {why} — skipping location", file=sys.stderr)
            self.down()
            return False
        self.last_failure = ""
        return True

    # A fresh tunnel can take a few seconds for its first DNS answer; one 10 s
    # try against one service skipped working locations. Try three services.
    IP_PROBES = ("https://api.ipify.org", "https://ifconfig.me/ip", "https://icanhazip.com")
    # curl exit codes worth naming when every probe fails.
    CURL_ERRORS = {6: "DNS lookup failed", 7: "connection refused", 28: "timed out", 35: "TLS handshake failed"}

    def exit_ip(self) -> str:
        self.last_probe_error = ""
        time.sleep(2)  # let the first handshake and DNS settle
        for url in self.IP_PROBES:
            try:
                probe = subprocess.run(
                    ["curl", "-s", "--max-time", "8", url],
                    capture_output=True, text=True, timeout=12,
                )
            except (subprocess.SubprocessError, OSError):
                continue
            ip = probe.stdout.strip()
            # A block page is HTML, not an address.
            if probe.returncode == 0 and ip and len(ip) <= 45 and " " not in ip and "<" not in ip:
                return ip
            self.last_probe_error = self.CURL_ERRORS.get(probe.returncode, f"curl exit {probe.returncode}")
        return "?"


_FETCHED = re.compile(r"fetched=(\d+)")


def run_chunk(chunk: int, sleep_seconds: float, workers: int) -> tuple[int, bool, int]:
    """Stream one transcription chunk, returning (exit code, queue emptied,
    videos fetched).

    Output is echoed live and scanned at the same time — the shell version
    piped through `tee` for exactly this reason.
    """
    process = subprocess.Popen(
        [
            python_executable(), str(TRANSCRIBER),
            "--limit", str(chunk),
            "--sleep", str(sleep_seconds),
            "--workers", str(workers),
        ],
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, bufsize=1,
        # Unbuffered child: through a pipe Python block-buffers its output, so
        # progress showed up in bursts (or not at all) and looked like a hang
        # — and the stall watchdog would kill a healthy chunk.
        env={**os.environ, "PYTHONUNBUFFERED": "1"},
    )
    queue_empty = False
    fetched = 0
    assert process.stdout is not None
    lines: queue.Queue[str | None] = queue.Queue()

    def pump() -> None:
        for line in process.stdout:  # type: ignore[union-attr]
            lines.put(line)
        lines.put(None)

    threading.Thread(target=pump, daemon=True).start()
    while True:
        try:
            line = lines.get(timeout=STALL_SECONDS)
        except queue.Empty:
            print(f"\nNo output for {STALL_SECONDS}s — connection looks dead; ending this chunk and rotating.",
                  file=sys.stderr, flush=True)
            process.kill()
            process.wait()
            return BLOCK_EXIT, False, fetched
        if line is None:
            break
        sys.stdout.write(line)
        sys.stdout.flush()
        if QUEUE_EMPTY_MARKER in line:
            queue_empty = True
        if (m := _FETCHED.search(line)):
            fetched += int(m.group(1))
    return process.wait(), queue_empty, fetched


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("conf_dir", type=Path, help="Directory of WireGuard .conf files.")
    parser.add_argument("--chunk", type=int, default=100, help="Videos per chunk (default 100).")
    parser.add_argument("--sleep", type=float, default=1.0, help="Seconds between fetches (default 1).")
    parser.add_argument("--workers", type=int, default=2, help="Concurrent fetchers per location (default 2).")
    parser.add_argument("--limit", type=int, default=0,
                        help="Stop after this many videos are fetched in total (default 0: until the queue is empty).")
    args = parser.parse_args()

    if not TRANSCRIBER.exists():
        die(f"{TRANSCRIBER} not found")
    configs = sorted(args.conf_dir.expanduser().glob("*.conf"))
    if not configs:
        die(f"No .conf files in {args.conf_dir}")
    wg_quick = shutil.which("wg-quick")
    if not wg_quick:
        die("wg-quick not found — brew install wireguard-tools, or dnf/apt install wireguard-tools")

    lock = open(LOCK_PATH, "w")
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        die("Another transcription run is already active (only one VPN tunnel at a time). "
            "Wait for it, or stop it with Ctrl-C.")

    vpn = Vpn(wg_quick, find_modern_bash())
    atexit.register(vpn.down)
    # `kill`/`pkill` sends SIGTERM, which skips atexit by default and left the
    # tunnel up; turn it into a normal exit so the tunnel comes down.
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(143))

    vpn.detect_system_mode([c.stem for c in configs])
    vpn.clean_stale(configs)

    print(
        f"{len(configs)} location(s), chunk={args.chunk}, "
        f"sleep={args.sleep}s, workers={args.workers}"
    )

    came_up = False
    index = 0
    passes = 0
    no_handshake = 0
    total = 0
    try:
        while passes < MAX_PASSES:
            config = configs[index % len(configs)]
            if not vpn.up(config):
                # Every location failing the handshake is one problem (the key
                # or the network), not 20 bad servers: say so instead of looping.
                no_handshake = no_handshake + 1 if vpn.last_failure == "handshake" else 0
                if no_handshake >= min(len(configs), 5):
                    die(
                        f"{no_handshake} locations in a row never completed a WireGuard handshake. "
                        "Check the key pair in the Surfshark dashboard (VPN → Manual setup → WireGuard: "
                        "is the public key still listed and not expired?), and whether this network "
                        "blocks UDP port 51820."
                    )
            else:
                no_handshake = 0
                came_up = True
                # Keep feeding this location chunks until it burns or the
                # queue drains.
                while True:
                    size = min(args.chunk, args.limit - total) if args.limit else args.chunk
                    code, queue_empty, fetched = run_chunk(size, args.sleep, args.workers)
                    total += fetched
                    if queue_empty:
                        print("\nQueue empty — all pending videos transcribed.")
                        return 0
                    if args.limit and total >= args.limit:
                        print(f"\nReached --limit {args.limit}: {total} video(s) transcribed this run.")
                        return 0
                    if code == BLOCK_EXIT:
                        print("Location burned — rotating.")
                        break
                    if code != 0:
                        print(
                            f"Transcriber failed with exit {code} (not an IP block) — stopping.",
                            file=sys.stderr,
                        )
                        return code
                    time.sleep(CHUNK_GAP_SECONDS)
            index += 1
            if index % len(configs) == 0:
                passes += 1
    except KeyboardInterrupt:
        print("\nInterrupted — bringing the tunnel down.", file=sys.stderr)
        return 130

    if not came_up:
        die(
            "No location could be brought up at all — see the wg-quick errors above "
            "(VPN app still connected? bad configs?)."
        )
    print(
        f"Every location was blocked across {MAX_PASSES} passes — wait a few hours and re-run.",
        file=sys.stderr,
    )
    return BLOCK_EXIT


if __name__ == "__main__":
    raise SystemExit(main())
