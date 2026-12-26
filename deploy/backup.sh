#!/usr/bin/env bash
# Daily database backup, tested by restoring it. Keeps 14 daily, 8 weekly and 24 monthly copies.
#   backup.sh once    back up now       backup.sh loop    every day at BACKUP_HOUR
set -euo pipefail
B=/backups; T=goto_restore_test

verify() { # a backup only counts once it has been restored and holds as many rows as it should
  local file=$1 want=$2 got
  PGOPTIONS=--client-min-messages=warning psql -qd postgres -c "DROP DATABASE IF EXISTS $T" -c "CREATE DATABASE $T" || return 1
  pg_restore -d $T --no-owner --exit-on-error "$file" || return 1
  got=$(count $T) || return 1
  psql -qd postgres -c "DROP DATABASE $T"
  # Points may arrive between counting and dumping, so more is fine; fewer is not.
  [ "$got" -ge "$want" ] || { echo "restored $got rows, expected at least $want"; return 1; }
}
count() { psql -Atd "$1" -c "SELECT (SELECT count(*) FROM sync_records) + (SELECT count(*) FROM gps_track_points)"; }
keep() { { ls -1t "$B/$1"/*.dump 2>/dev/null || true; } | tail -n +"$(($2 + 1))" | xargs -r rm --; }

once() {
  mkdir -p $B/daily $B/weekly $B/monthly $B/media
  local day f rows; day=$(date +%F); f=$B/daily/goto-$day.dump
  if ! { rows=$(count "$PGDATABASE") && pg_dump -Fc -f "$f.part" && verify "$f.part" "$rows"; }; then
    echo "$(date -Is) FAILED: the backup of $day could not be made or did not restore" | tee $B/LAST_BACKUP_FAILED; rm -f "$f.part"; return 1
  fi
  mv "$f.part" "$f"
  if [ "$(date +%u)" = 7 ]; then cp "$f" $B/weekly/; fi
  if [ "$(date +%d)" = 01 ]; then cp "$f" $B/monthly/; fi
  # Photos and voice notes never change, so copying the new ones is enough. Deleted ones stay in the backup.
  if [ -d /data/media ]; then cp -an /data/media/. $B/media/; fi
  keep daily 14; keep weekly 8; keep monthly 24
  rm -f $B/LAST_BACKUP_FAILED
  echo "$(date -Is) ok: $rows rows, $(du -h "$f" | cut -f1), restore tested" | tee -a $B/backup.log
}

case ${1:-once} in
  once) once ;;
  loop)
    until psql -Atc "SELECT to_regclass('sync_records')" 2>/dev/null | grep -q sync_records; do sleep 5; done # first start: wait for the tables
    [ -e $B/daily/goto-$(date +%F).dump ] || { sleep 60; once || true; }
    while :; do
      now=$(date +%s); next=$(date -d "today $BACKUP_HOUR:00" +%s); [ "$next" -gt "$now" ] || next=$(date -d "tomorrow $BACKUP_HOUR:00" +%s)
      sleep $((next - now)); once || true
    done ;;
esac
