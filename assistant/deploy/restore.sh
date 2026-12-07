#!/bin/zsh
# Puts a hub backup (assistant-<day>.db, or databases/assistant.sqlite from a state tarball) in place of the live
# database. The hub must be stopped first. The old database and its -wal/-shm move aside as assistant.db.before-restore-*.
# The hub meta key is deleted, so the hub mints a new id on start and a device that reads it (the phone) drops its cache
# and pulls from 0. The version counter carries on from the old database's, so a device that ignores the id (the
# browser) still gets every row written after the restore instead of skipping those up to its saved version.
set -euo pipefail

STATE_DIR="${STATE_DIR:-$HOME/.agentview}"
ASSISTANT_DIR="${ASSISTANT_DIR:-$STATE_DIR/assistant}"
PORT="${ASSISTANT_PORT:-7790}"
DB="$ASSISTANT_DIR/assistant.db"

(( $# == 1 )) && [[ -f "$1" ]] || { echo "usage: restore.sh <backup.db>" >&2; exit 1; }
BACKUP=$1

if curl -s --noproxy "*" -o /dev/null -m 2 "http://127.0.0.1:$PORT/health"; then
  echo "restore: the hub answers on :$PORT, stop the hub first (launchctl bootout gui/\$(id -u) no.pradhan.assistant)" >&2
  exit 1
fi

# The new file is prepared beside the live one, so a bad backup stops here with nothing moved.
cp "$BACKUP" "$DB.restore.tmp"
sqlite3 "$DB.restore.tmp" "PRAGMA integrity_check; DELETE FROM meta WHERE key = 'hub';" | grep -qx ok \
  || { rm -f "$DB.restore.tmp"; echo "restore: $BACKUP is not a sound hub database" >&2; exit 1; }

# A database too broken to read leaves the backup's counter, and the browser may then miss rows until it is cleared.
OLD=0
[[ -f "$DB" ]] && OLD=$(sqlite3 "$DB" "SELECT CAST(value AS INTEGER) FROM meta WHERE key = 'version'" 2>/dev/null) || OLD=0
sqlite3 "$DB.restore.tmp" "UPDATE meta SET value = CAST(MAX(CAST(value AS INTEGER), ${OLD:-0}) AS TEXT) WHERE key = 'version'"

STAMP=$(date +%Y-%m-%d-%H%M%S)
for f in "$DB" "$DB-wal" "$DB-shm"; do
  [[ -e "$f" ]] && mv "$f" "$DB.before-restore-$STAMP${f#$DB}"
done
mv "$DB.restore.tmp" "$DB"
echo "restore: $BACKUP is in place, the old database is $DB.before-restore-$STAMP; start the hub"
