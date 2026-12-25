#!/bin/sh
set -eu
: "${PGDATABASE:?Set a new, empty recovery database}" "${1:?Supply a trusted archive}"
export PGSSLMODE=verify-full
test -f "$1"
test "$(psql -XAtw -v ON_ERROR_STOP=1 -c "select not exists(select from pg_tables where schemaname not in ('pg_catalog','information_schema'))")" = t || {
  echo "Restore requires an empty database" >&2
  exit 1
}
pg_restore -w --no-owner --no-privileges --single-transaction --exit-on-error --dbname="$PGDATABASE" "$1"
psql -XAtw -v ON_ERROR_STOP=1 -c 'select count(*) from eventarc_migrations'
