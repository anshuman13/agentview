#!/bin/bash
# Starts a server (and with --hub a hub) whose state all lives in a fresh temp dir, for audit measurements that must not
# touch ~/.agentview, the live server on :7777 or the live hub on :7790.
#   scripts/audit/sandbox.sh [--hub] [--seed]   start; prints the dir and ports, writes <dir>/sandbox.env
#   scripts/audit/sandbox.sh stop <dir>         stop the processes started for <dir>
#
# Every state path the server and hub use comes from os.homedir() (which follows HOME) or from the variables set
# below. The hub database follows HOME, not ASSISTANT_DIR (only its backups read ASSISTANT_DIR). Variables that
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

hub=0 seed=0
for a in "$@"; do
  case "$a" in
    --hub) hub=1 ;;
    --seed) seed=1 ;;
    *) echo "unknown option $a" >&2; exit 2 ;;
  esac
done

free_port() { bun -e 'const s = Bun.serve({ port: 0, fetch: () => new Response() }); console.log(s.port); s.stop(true)'; }

dir="$(mktemp -d -t agentview-audit)"
real="$(cd ~ && pwd)"
case "$dir" in "$real/.agentview"*) echo "temp dir $dir is inside the live state folder" >&2; exit 1 ;; esac
port="$(free_port)"
aport="$(free_port)"
[ "$port" != 7777 ] && [ "$aport" != 7790 ] || { echo "got a live port" >&2; exit 1; }

mkdir -p "$dir/.agentview/assistant" "$dir/.agentview/logs" "$dir/workspace/demo"
echo '{"roots":["~/workspace"]}' >"$dir/.agentview/settings.json"

cat >"$dir/sandbox.env" <<EOF
export HOME='$dir'
export PORT='$port'
export AGENTVIEW_PORT='$port'
export AGENTVIEW_URL='http://127.0.0.1:$port'
export AGENTVIEW_SETTINGS='$dir/.agentview/settings.json'
export AGENTVIEW_LIMITS_DIR='$dir/.agentview'
export AGENTVIEW_FEATURE_USE='$dir/.agentview/feature-use.json'
export AGENTVIEW_FINDINGS_DIR='$dir/.agentview'
export AGENTVIEW_NO_SELF_UPDATE=1
export ASSISTANT_DIR='$dir/.agentview/assistant'
export ASSISTANT_PORT='$aport'
export ASSISTANT_HUB='http://localhost:$aport'
export ASSISTANT_PUBLIC='http://localhost:$aport'
export PROJECT_DIR='$dir/workspace/demo'
unset CLAUDE_CONFIG_DIR CODEX_HOME AGENTVIEW_ALT_CLAUDE AGENTVIEW_ALT2_CLAUDE AGENTVIEW_DEV_WEB
EOF

# shellcheck disable=SC1091
. "$dir/sandbox.env"
seen="$(bun -e 'console.log(require("node:os").homedir())')"
[ "$seen" = "$dir" ] || { echo "os.homedir() is $seen, not $dir: refusing to start" >&2; exit 1; }

if [ "$seed" = 1 ]; then
  args=()
  [ "$hub" = 1 ] && args+=(--hub-rows 500)
  bun "$repo/scripts/audit/seed-chats.ts" "$dir" "${args[@]+"${args[@]}"}"
fi

: >"$dir/pids"
(cd "$repo/server" && exec bun src/index.ts "$PROJECT_DIR" >"$dir/.agentview/logs/server.log" 2>&1) &
echo $! >>"$dir/pids"
if [ "$hub" = 1 ]; then
  (cd "$repo/assistant" && exec bun src/server.ts >"$dir/.agentview/logs/hub.log" 2>&1) &
  echo $! >>"$dir/pids"
fi

# Waits up to 60 s for any HTTP answer from the server and the hub's health route.
wait_for() {
  for _ in $(seq 120); do
    code="$(curl -s -m 1 -o /dev/null -w '%{http_code}' "$1" || true)"
    [ "$code" != 000 ] && return 0
    sleep 0.5
  done
  echo "no answer from $1, see $dir/.agentview/logs" >&2
  "$0" stop "$dir" >/dev/null
  exit 1
}
wait_for "http://127.0.0.1:$port/api/sessions"
[ "$hub" = 1 ] && wait_for "http://127.0.0.1:$aport/health"

echo "dir=$dir"
echo "server=http://127.0.0.1:$port"
[ "$hub" = 1 ] && echo "hub=http://127.0.0.1:$aport"
echo "env: . $dir/sandbox.env   stop: scripts/audit/sandbox.sh stop $dir"
