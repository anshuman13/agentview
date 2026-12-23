#!/bin/bash
# Starts a server (and with --hub a hub) whose state all lives in a fresh temp dir, for audit measurements that must not
# touch ~/.mekk, the live server on :7777 or the live hub on :7790.
#   scripts/audit/sandbox.sh [--hub] [--seed] [--large]   start; prints the dir and ports, writes <dir>/sandbox.env;
#                                               --large adds the hub rows of a year of use (seed-large.ts) and
#                                               makes demo a repository with 3,000 changed files (seed-repo.ts)
#   scripts/audit/sandbox.sh stop <dir>         stop the processes started for <dir>
#   scripts/audit/sandbox.sh quit <dir>         stop them as the menu bar's Quit does, and check the host saved and left
#
# Every state path the server and hub use comes from os.homedir() (which follows HOME) or from the variables set
# below. The hub database and its backups follow ASSISTANT_DIR (since 7539d2272). Variables that
# would point a process back at the live apps (ASSISTANT_HUB, AGENTVIEW_URL, AGENTVIEW_PORT, ASSISTANT_PUBLIC) are
# set to the sandbox ports, and self update is off. The script refuses to start if HOME would not take effect.
set -euo pipefail
repo="$(cd "$(dirname "$0")/../.." && pwd)"

if [ "${1:-}" = stop ]; then
  dir="${2:?usage: sandbox.sh stop <dir>}"
  [ -f "$dir/pids" ] || { echo "no pids in $dir" >&2; exit 1; }
  while read -r pid; do kill "$pid" 2>/dev/null || true; done <"$dir/pids"
  # The agent host is detached and outlives the server; its command line carries the sandbox folder.
  pkill -f "$dir/workspace/demo" 2>/dev/null || true
  rm -f "$dir/pids"
  echo "stopped sandbox $dir"
  exit 0
fi

# Quit's order: the server first, then SIGTERM to the host pid from the file beside its socket, then the host's group.
# Passes when no process names the sandbox project within 10 s and restore.json was written by that SIGTERM.
if [ "${1:-}" = quit ]; then
  dir="${2:?usage: sandbox.sh quit <dir>}"
  # shellcheck disable=SC1091
  . "$dir/sandbox.env"
  pidfile="$dir/.mekk/host-$PORT.sock.pid"
  [ -f "$pidfile" ] || { echo "FAIL no host pid file $pidfile" >&2; exit 1; }
  host="$(cat "$pidfile")"
  while read -r pid; do kill "$pid" 2>/dev/null || true; done <"$dir/pids"
  rm -f "$dir/pids"
  before="$(date +%s)"
  kill -TERM "$host"
  for _ in $(seq 100); do kill -0 "$host" 2>/dev/null || break; sleep 0.1; done
  kill -TERM -- "-$host" 2>/dev/null || true
  for _ in $(seq 100); do pgrep -f "$dir/workspace/demo" >/dev/null || break; sleep 0.1; done
  left="$(pgrep -f "$dir/workspace/demo" || true)"
  saved="$(stat -f %m "$dir/.mekk/restore.json" 2>/dev/null || echo 0)"
  [ -z "$left" ] || { echo "FAIL still running after 10 s: $left" >&2; exit 1; }
  [ "$saved" -ge "$before" ] || { echo "FAIL restore.json not written on SIGTERM" >&2; exit 1; }
  [ ! -f "$pidfile" ] || { echo "FAIL host pid file left behind" >&2; exit 1; }
  echo "quit ok: host $host left, restore.json written $(( saved - before )) s after SIGTERM, pid file removed"
  exit 0
fi

hub=0 seed=0 large=0
for a in "$@"; do
  case "$a" in
    --hub) hub=1 ;;
    --seed) seed=1 ;;
    --large) hub=1 seed=1 large=1 ;;
    *) echo "unknown option $a" >&2; exit 2 ;;
  esac
done

free_port() { bun -e 'const s = Bun.serve({ port: 0, fetch: () => new Response() }); console.log(s.port); s.stop(true)'; }

# The real path: macOS links /var to /private/var, and a saved chat only reopens in a folder under the roots.
dir="$(cd "$(mktemp -d -t agentview-audit)" && pwd -P)"
real="$(cd ~ && pwd)"
case "$dir" in "$real/.mekk"*) echo "temp dir $dir is inside the live state folder" >&2; exit 1 ;; esac
port="$(free_port)"
aport="$(free_port)"
[ "$port" != 7777 ] && [ "$aport" != 7790 ] || { echo "got a live port" >&2; exit 1; }

mkdir -p "$dir/.mekk/assistant" "$dir/.mekk/logs" "$dir/workspace/demo"
echo '{"roots":["~/workspace"]}' >"$dir/.mekk/settings.json"
# A login without credentials: chats open, and a turn fails before it reaches an account. With its own CLAUDE_CONFIG_DIR
# the CLI also looks for a Keychain entry of its own, never the real one.
mkdir -p "$dir/.claude"
echo '{"oauthAccount":{},"hasCompletedOnboarding":true}' >"$dir/.claude/.claude.json"

cat >"$dir/sandbox.env" <<EOF
export HOME='$dir'
export PORT='$port'
export AGENTVIEW_PORT='$port'
export AGENTVIEW_URL='http://127.0.0.1:$port'
export AGENTVIEW_SETTINGS='$dir/.mekk/settings.json'
export AGENTVIEW_LIMITS_DIR='$dir/.mekk'
export AGENTVIEW_FEATURE_USE='$dir/.mekk/feature-use.json'
export AGENTVIEW_FINDINGS_DIR='$dir/.mekk'
export AGENTVIEW_NO_SELF_UPDATE=1
export ASSISTANT_DIR='$dir/.mekk/assistant'
export ASSISTANT_PORT='$aport'
export ASSISTANT_HUB='http://localhost:$aport'
export ASSISTANT_PUBLIC='http://localhost:$aport'
export PROJECT_DIR='$dir/workspace/demo'
export CLAUDE_CONFIG_DIR='$dir/.claude'
unset ANTHROPIC_API_KEY ANTHROPIC_AUTH_TOKEN CODEX_HOME AGENTVIEW_ALT_CLAUDE AGENTVIEW_ALT2_CLAUDE
EOF

# shellcheck disable=SC1091
. "$dir/sandbox.env"
seen="$(bun -e 'console.log(require("node:os").homedir())')"
[ "$seen" = "$dir" ] || { echo "os.homedir() is $seen, not $dir: refusing to start" >&2; exit 1; }

if [ "$seed" = 1 ]; then
  args=()
  [ "$hub" = 1 ] && args+=(--hub-rows 500)
  [ "$large" = 1 ] && args+=(--large)
  bun "$repo/scripts/audit/seed-chats.ts" "$dir" "${args[@]+"${args[@]}"}"
  [ "$large" = 0 ] || bun "$repo/scripts/audit/seed-repo.ts" "$PROJECT_DIR"
fi

: >"$dir/pids"
(cd "$repo/server" && exec bun src/index.ts "$PROJECT_DIR" >"$dir/.mekk/logs/server.log" 2>&1) &
echo $! >>"$dir/pids"
if [ "$hub" = 1 ]; then
  (cd "$repo/assistant" && exec bun src/server.ts >"$dir/.mekk/logs/hub.log" 2>&1) &
  echo $! >>"$dir/pids"
fi

# Waits up to 60 s for any HTTP answer from the server and the hub's health route.
wait_for() {
  for _ in $(seq 120); do
    code="$(curl -s -m 1 -o /dev/null -w '%{http_code}' "$1" || true)"
    [ "$code" != 000 ] && return 0
    sleep 0.5
  done
  echo "no answer from $1, see $dir/.mekk/logs" >&2
  "$0" stop "$dir" >/dev/null
  exit 1
}
wait_for "http://127.0.0.1:$port/api/sessions"
[ "$hub" = 1 ] && wait_for "http://127.0.0.1:$aport/health"

echo "dir=$dir"
echo "server=http://127.0.0.1:$port"
[ "$hub" = 1 ] && echo "hub=http://127.0.0.1:$aport"
echo "env: . $dir/sandbox.env   stop: scripts/audit/sandbox.sh stop $dir"
