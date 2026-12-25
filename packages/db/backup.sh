#!/bin/sh
# libpq credentials come from PGSERVICE or PG* environment variables.
set -eu
umask 077
: "${PGDATABASE:?Set the source database name}" "${1:?Supply a new archive path}"
export PGSSLMODE=verify-full
test "$(psql -XAtw -v ON_ERROR_STOP=1 -c "select count(*)>0 from eventarc_migrations")" = t
tmp=$(mktemp "$1.partial.XXXXXX")
trap 'rm -f "$tmp"' EXIT
pg_dump -w -Fc --no-owner --no-privileges --exclude-table-data=public.sessions -f "$tmp"
pg_restore --list "$tmp" >/dev/null
# Link within the same directory so an existing backup is never overwritten.
test ! -d "$1"
ln "$tmp" "$1"
