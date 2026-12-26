#!/usr/bin/env bash
# Puts a backup back: deploy/restore.sh backups/daily/goto-2026-12-26.dump
# The current database is kept as goto_before_restore until you remove it yourself.
set -euo pipefail
cd "$(dirname "$0")/.."
f=${1:?Which backup? For example: deploy/restore.sh backups/daily/goto-2026-12-26.dump}
[ -f "$f" ] || { echo "No such file: $f"; exit 1; }
read -rp "Replace the live GoTo database with $f? Type yes: " a; [ "$a" = yes ] || exit 1
docker compose stop app backup
sql() { docker compose exec -T db psql -U goto -d postgres -v ON_ERROR_STOP=1 -qc "$1"; }
sql 'DROP DATABASE IF EXISTS goto_restoring'
sql 'CREATE DATABASE goto_restoring'
docker compose exec -T db pg_restore -U goto -d goto_restoring --no-owner --exit-on-error < "$f"
sql 'DROP DATABASE IF EXISTS goto_before_restore'
sql 'ALTER DATABASE goto RENAME TO goto_before_restore'
sql 'ALTER DATABASE goto_restoring RENAME TO goto'
src=${BACKUP_DIR:-$(. ./.env; echo "${BACKUP_DIR:-./backups}")}
if [ -d "$src/media" ]; then docker compose run --rm --no-deps -T -u root -v "$(realpath "$src/media"):/from:ro" --entrypoint sh app -c 'mkdir -p /data/media && cp -an /from/. /data/media/ && chown -R node:node /data/media'; fi
docker compose up -d
echo "Restored. Open the app on your phone and press Sync now: it uploads anything newer than this backup."
