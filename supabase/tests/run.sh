#!/usr/bin/env bash
# Runs the database checks against a throwaway local Postgres with PostGIS.
# Usage: supabase/tests/run.sh   (needs initdb/pg_ctl/psql and the postgis extension)
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
bin="${PG_BIN:-$(dirname "$(ls /usr/lib/postgresql/*/bin/initdb | tail -1)")}"
dir="$(mktemp -d)"
port="${PG_PORT:-5499}"
trap '"$bin/pg_ctl" -D "$dir/data" stop -m fast >/dev/null 2>&1 || true' EXIT
"$bin/initdb" -D "$dir/data" -A trust -U postgres >/dev/null
"$bin/pg_ctl" -D "$dir/data" -o "-p $port -k $dir" -l "$dir/log" start >/dev/null
sleep 1
psql=(psql -h "$dir" -p "$port" -U postgres -q -v ON_ERROR_STOP=1)
"${psql[@]}" -c 'create database skipper_test'
"${psql[@]}" -d skipper_test -f "$here/supabase_stub.sql"
for f in "$here"/../migrations/*.sql; do "${psql[@]}" -d skipper_test -f "$f"; done
"${psql[@]}" -d skipper_test -c 'grant usage on schema public to authenticated; grant all on all tables in schema public to authenticated; grant execute on all functions in schema public to authenticated;'
for f in "$here"/*.test.sql; do "${psql[@]}" -d skipper_test -f "$f"; done
