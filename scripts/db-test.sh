#!/usr/bin/env bash
# -----------------------------------------------------------------------------
# Runs UPLEVEL's database security tests against a throwaway PostgreSQL server.
#
#   1. Creates a temporary database cluster (deleted afterwards).
#   2. Loads the TEST-ONLY Supabase shim (auth, storage, API roles).
#   3. Applies every migration in supabase/migrations in order.
#   4. Loads the fictional seed data.
#   5. Runs every pgTAP test in supabase/tests with pg_prove.
#
# Requirements: PostgreSQL 15+ server binaries, pgTAP, pg_prove.
# Nothing here touches a real Supabase project.
# -----------------------------------------------------------------------------
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PG_BIN="${PG_BIN:-$(pg_config --bindir)}"
PORT="${DB_TEST_PORT:-54329}"
WORK="$(mktemp -d)"
DATA="$WORK/data"
DB=uplevel_test

run_pg() {
  # PostgreSQL refuses to run as root, so use the postgres OS user if needed.
  if [ "$(id -u)" = "0" ]; then
    runuser -u postgres -- "$@"
  else
    "$@"
  fi
}

cleanup() {
  run_pg "$PG_BIN/pg_ctl" -D "$DATA" -m immediate stop >/dev/null 2>&1 || true
  rm -rf "$WORK"
}
trap cleanup EXIT

if [ "$(id -u)" = "0" ]; then chown postgres "$WORK"; fi

echo "==> Creating temporary PostgreSQL cluster"
run_pg "$PG_BIN/initdb" -D "$DATA" -U postgres --auth=trust --no-instructions >/dev/null
run_pg "$PG_BIN/pg_ctl" -D "$DATA" -l "$WORK/postgres.log" -w \
  -o "-p $PORT -k $WORK -c listen_addresses=''" start >/dev/null

PSQL=(psql -h "$WORK" -p "$PORT" -U postgres -v ON_ERROR_STOP=1 -q -X)
"${PSQL[@]}" -d postgres -c "create database $DB" >/dev/null
# Supabase databases search public and extensions by default.
"${PSQL[@]}" -d postgres -c "alter database $DB set search_path = \"\$user\", public, extensions" >/dev/null

echo "==> Loading test-only Supabase shim"
"${PSQL[@]}" -d "$DB" -f "$ROOT/scripts/db/supabase_shim.sql" >/dev/null

echo "==> Applying migrations"
for f in "$ROOT"/supabase/migrations/*.sql; do
  echo "    $(basename "$f")"
  "${PSQL[@]}" -d "$DB" -f "$f" >/dev/null
done

echo "==> Loading fictional seed data"
"${PSQL[@]}" -d "$DB" -f "$ROOT/supabase/seed.sql" >/dev/null

echo "==> Running pgTAP security tests"
pg_prove -h "$WORK" -p "$PORT" -U postgres -d "$DB" --ext .sql "$ROOT"/supabase/tests/*.test.sql "$@"
