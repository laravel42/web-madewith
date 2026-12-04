#!/usr/bin/env bash
# A private Postgres for this project: its own data dir and port, no sudo, no
# changes to any system Postgres. Uses the installed server binaries.
#
#   bun run db:init     create the cluster + "madewith" database, point .env at it
#   bun run db:start    start it (it does not start on boot)
#   bun run db:stop     stop it
#   bun run db:status   is it running?
#
# Overridable: MADEWITH_PGDATA (default ~/.local/share/madewith/pgdata),
# MADEWITH_PGPORT (default 5433), PG_BIN (default: auto-detected).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
DATA="${MADEWITH_PGDATA:-$HOME/.local/share/madewith/pgdata}"
PORT="${MADEWITH_PGPORT:-5433}"
DB=madewith
ROLE=madewith

find_pg_bin() {
  if [[ -n "${PG_BIN:-}" ]]; then echo "$PG_BIN"; return; fi
  for d in /usr/pgsql-*/bin /usr/lib/postgresql/*/bin /opt/homebrew/opt/postgresql@*/bin /usr/local/opt/postgresql@*/bin; do
    [[ -x "$d/initdb" ]] && { echo "$d"; return; }
  done
  command -v initdb >/dev/null && { dirname "$(command -v initdb)"; return; }
  echo "No Postgres server binaries found (initdb). Install postgresql-server or set PG_BIN." >&2
  exit 1
}
BIN="$(find_pg_bin)"

# With the user service installed (workers/systemd/madewith-postgres.service),
# go through systemd: a server started from a terminal or app shell is killed
# when that session closes, taking every running worker's connection with it.
has_service() { systemctl --user cat madewith-postgres.service >/dev/null 2>&1; }

start() {
  if has_service; then
    systemctl --user start madewith-postgres.service && echo "running on port $PORT (madewith-postgres service)"
    return
  fi
  if "$BIN/pg_ctl" -D "$DATA" status >/dev/null 2>&1; then echo "already running on port $PORT"; return; fi
  "$BIN/pg_ctl" -D "$DATA" -l "$DATA/server.log" -w -o "-p $PORT -k $DATA -c listen_addresses=127.0.0.1" start >/dev/null
  echo "started on 127.0.0.1:$PORT (data: $DATA)"
}

case "${1:-}" in
  init)
    if [[ -s "$DATA/PG_VERSION" ]]; then echo "cluster already exists at $DATA"; start; exit 0; fi
    mkdir -p "$DATA"; chmod 700 "$DATA"
    pass="$(openssl rand -hex 24)"
    pwfile="$(mktemp)"; trap 'rm -f "$pwfile"' EXIT
    printf '%s' "$pass" >"$pwfile"
    "$BIN/initdb" -D "$DATA" -U "$ROLE" --pwfile="$pwfile" --auth=scram-sha-256 -E UTF8 --locale=C.UTF-8 >/dev/null
    start
    PGPASSWORD="$pass" "$BIN/createdb" -h 127.0.0.1 -p "$PORT" -U "$ROLE" "$DB"
    # Point the repo's .env at it. The previous DATABASE_URL stays, commented out.
    url="postgresql://$ROLE:$pass@127.0.0.1:$PORT/$DB"
    touch "$ROOT/.env"
    if grep -qE '^DATABASE_URL=' "$ROOT/.env"; then
      sed -i -E "s|^DATABASE_URL=|# (before db:init) DATABASE_URL=|" "$ROOT/.env"
    fi
    printf '\nDATABASE_URL=%s\n' "$url" >>"$ROOT/.env"
    echo "created database '$DB'; DATABASE_URL in .env now points at it (password not shown)"
    echo "next: bun run db:migrate"
    ;;
  start)  start ;;
  stop)   if has_service; then systemctl --user stop madewith-postgres.service; else "$BIN/pg_ctl" -D "$DATA" -m fast stop; fi ;;
  status) "$BIN/pg_ctl" -D "$DATA" status | head -1 ;;
  *) echo "usage: $0 init|start|stop|status" >&2; exit 2 ;;
esac
