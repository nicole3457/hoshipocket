#!/usr/bin/env bash
# Prueba el SQL (y el aislamiento entre cuentas) en un PostgreSQL temporal que solo
# escucha en 127.0.0.1. Lo crea, lo usa, lo apaga y borra sus datos.
# Simula lo mínimo de Supabase: auth y storage.
# Uso: bash supabase/tests/run.sh "/c/Program Files/PostgreSQL/18/bin"
set -euo pipefail
BIN="${1:-/c/Program Files/PostgreSQL/18/bin}"
PORT="${PGTEST_PORT:-54329}"
HERE="$(cd "$(dirname "$0")" && pwd)"
DIR="$(mktemp -d)"
cleanup() {
  "$BIN/pg_ctl" -D "$DIR/data" -m fast stop >/dev/null 2>&1 || true
  rm -rf "$DIR"
}
trap cleanup EXIT

"$BIN/initdb" -D "$DIR/data" -U postgres -A trust -E UTF8 --locale=C >/dev/null
"$BIN/pg_ctl" -D "$DIR/data" -l "$DIR/server.log" -w -o "-p $PORT -c listen_addresses=127.0.0.1" start >/dev/null

sql() { "$BIN/psql" -h 127.0.0.1 -p "$PORT" -U postgres -d postgres -X -q -t -A -v ON_ERROR_STOP=1 "$@"; }
export PGCLIENTENCODING=UTF8
sql -f "$HERE/shim.sql"
sql -f "$HERE/../migrations/0001_hoshipocket.sql" 2>/dev/null
sql -f "$HERE/../migrations/0001_hoshipocket.sql" 2>/dev/null # se puede repetir sin daño
OUT="$(sql -f "$HERE/rls.sql")"

printf '%s\n' "$OUT" | grep -E "^(PASS|FAIL)"
if printf '%s\n' "$OUT" | grep -q "^FAIL"; then echo "FALLÓ"; exit 1; fi
echo "SQL OK: $(printf '%s\n' "$OUT" | grep -c '^PASS') comprobaciones"
