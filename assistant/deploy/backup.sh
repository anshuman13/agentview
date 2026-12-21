#!/bin/zsh
# Runs every hour: a snapshot of all AgentView data kept 24 hours,
# and on the first run of each day the dated copies (with all transcripts) kept 3 days.
# With --local (a Mac without the hub) it skips the hub database, writes to ~/.agentview/backups
# and keeps the dated copies by keepBackups (prune.ts), like the hub copies pulled to mini-backups.
set -euo pipefail
umask 077
HERE=${0:A:h}
LOCAL=
[[ ${1:-} == --local ]] && LOCAL=1

STATE_DIR="${STATE_DIR:-$HOME/.agentview}"
ASSISTANT_DIR="${ASSISTANT_DIR:-$STATE_DIR/assistant}"
TRAVEL_DIR="${TRAVEL_DIR:-$STATE_DIR/travel}"
BACKUPS_DIR="$ASSISTANT_DIR/backups"
[[ -n $LOCAL ]] && BACKUPS_DIR="$STATE_DIR/backups"
QUARTER_DIR="$BACKUPS_DIR/quarter"
DAY=$(date +%Y-%m-%d)
mkdir -p "$BACKUPS_DIR" "$QUARTER_DIR"
# A failed tar or cp exits under set -e with its .tmp left, and no later name or prune ever matches it.
# An hour is past any run, so this never removes the file a running backup is writing.
find "$BACKUPS_DIR" "$QUARTER_DIR" -maxdepth 1 -name '*.tmp' -mmin +60 -delete

SNAP=$(mktemp -d)
trap 'rm -r "$SNAP"' EXIT
mkdir "$SNAP/databases"

# Databases are copied consistently with VACUUM INTO, never as live files. sqlite3 would create a missing hub
# database and back up an empty one, so a missing file stops the run instead.
if [[ -z $LOCAL ]]; then
  [[ -f "$ASSISTANT_DIR/assistant.db" ]] || { echo "backup: no hub database at $ASSISTANT_DIR/assistant.db" >&2; exit 1; }
  sqlite3 "$ASSISTANT_DIR/assistant.db" "VACUUM INTO '$SNAP/databases/assistant.sqlite'"
fi
# Empty .db files are skipped: they are not databases and would clash with the hub copy.
for db in "$STATE_DIR"/*.db(N.L+0); do
  sqlite3 "$db" "VACUUM INTO '$SNAP/databases/${db:t:r}.sqlite'"
done

# state.tgz: every file in ~/.agentview except the browser profile, logs, backups, live databases and travel.
# $1 is the target, the rest extra tar excludes.
state_tar() {
  local target=$1; shift
  tar -czf "$target.tmp" -C "$STATE_DIR" \
    --exclude ./chrome --exclude ./logs --exclude ./assistant --exclude ./travel --exclude ./mini-backups --exclude ./backups --exclude ./transcripts \
    --exclude './*.db' --exclude './*.db-wal' --exclude './*.db-shm' --exclude './*.sock' --exclude ./notify.fifo --exclude './*.log' \
    "$@" . -C "$SNAP" databases
  mv -f "$target.tmp" "$target"
}

state_tar "$QUARTER_DIR/state-$(date +%Y-%m-%d-%H%M).tgz" --exclude ./claude-ref
find "$QUARTER_DIR" -name 'state-*.tgz' -mmin +1440 -delete

if [ ! -f "$BACKUPS_DIR/state-$DAY.tgz" ]; then
  if [[ -z $LOCAL ]]; then
    cp "$SNAP/databases/assistant.sqlite" "$BACKUPS_DIR/assistant-$DAY.db.tmp"
    mv -f "$BACKUPS_DIR/assistant-$DAY.db.tmp" "$BACKUPS_DIR/assistant-$DAY.db"
  fi
  if [ -d "$TRAVEL_DIR" ]; then
    tar -czf "$BACKUPS_DIR/travel-$DAY.tgz.tmp" -C "$TRAVEL_DIR" .
    mv -f "$BACKUPS_DIR/travel-$DAY.tgz.tmp" "$BACKUPS_DIR/travel-$DAY.tgz"
  fi
  # Claude and Codex transcripts, archived transcripts and the last-chat file, as they sit under $HOME.
  cd "$HOME"
  sources=(./.claude*/projects(N) ./.codex/sessions(N) ./.agentview-last.json(N) ./.agentview/transcripts(N))
  if (( $#sources )); then
    tar -czf "$BACKUPS_DIR/transcripts-$DAY.tgz.tmp" "$sources[@]"
    mv -f "$BACKUPS_DIR/transcripts-$DAY.tgz.tmp" "$BACKUPS_DIR/transcripts-$DAY.tgz"
  fi
  # Written last: it marks the day as done, so a failure above leaves it out and the next hourly run retries.
  state_tar "$BACKUPS_DIR/state-$DAY.tgz"
fi
if [[ -n $LOCAL ]]; then
  bun "$HERE/prune.ts" "$BACKUPS_DIR"
  exit
fi
find "$BACKUPS_DIR" -maxdepth 1 \( -name 'assistant-*.db' -o -name 'travel-*.tgz' -o -name 'state-*.tgz' -o -name 'transcripts-*.tgz' \) -mtime +2 -delete
