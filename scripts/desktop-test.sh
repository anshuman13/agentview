#!/bin/bash
# Starts a release build of the desktop app as a test copy beside the installed one, with its own data folder and bridge
# port, on a sandbox server and hub (scripts/audit/sandbox.sh) or on the stub (scripts/stub/stub.ts).
#   scripts/desktop-test.sh [--large] [--stub [--idle]] [--at URL] [--size WxH] [--theme light|dark] [--hidden] [--no-build | --binary PATH]
#   scripts/desktop-test.sh stop <dir>     stop everything the start began and delete its folder
# --large fills the sandbox hub, or the stub's hub and tool pages, with a year of use, and makes the sandbox's demo folder a
# repository with thousands of changed files (scripts/audit/seed-repo.ts). --idle leaves no chat running on the stub, for
# measuring: without it the copy counts as shown and active behind the lock screen too, so its timers run. --at uses a
# sandbox or stub that is already up and leaves it running.
# --hidden never shows the window, takes the focus or adds a Dock icon; the bridge's state, keys, click and shot still work.
# --binary runs an older build, to compare the two. Prints the folder and ports. Then: AGENTVIEW_BRIDGE_PORT=<bridge> bun scripts/desktop.ts state
set -euo pipefail
repo="$(cd "$(dirname "$0")/.." && pwd)"
sandbox="$repo/scripts/audit/sandbox.sh"

if [ "${1:-}" = stop ]; then
  dir="${2:?usage: desktop-test.sh stop <dir>}"
  [ -f "$dir/pids" ] || { echo "no pids in $dir" >&2; exit 1; }
  while read -r pid; do kill "$pid" 2>/dev/null || true; done <"$dir/pids"
  rm -f "$dir/pids"
  if [ -f "$dir/sandbox" ]; then "$sandbox" stop "$(cat "$dir/sandbox")"; fi
  # A start that failed keeps its folder for the logs.
  case "${3:-}:$(basename "$dir")" in :agentview-desktop.*) rm -rf "$dir" ;; esac
  echo "stopped test copy $dir"
  exit 0
fi

stub=0 idle=0 large=0 hidden=0 build=1 binary="$repo/desktop/target/release/agentview" at='' size=1440x900 theme=system
while [ $# -gt 0 ]; do
  case "$1" in
    --stub) stub=1 ;;
    --idle) idle=1 ;;
    --large) large=1 ;;
    --hidden) hidden=1 ;;
    --no-build) build=0 ;;
    --binary) build=0; binary="${2:?--binary needs a path}"; shift ;;
    --at) at="${2:?--at needs a URL}"; shift ;;
    --size) size="${2:?--size needs WxH}"; shift ;;
    --theme) theme="${2:?--theme needs light or dark}"; shift ;;
    *) echo "unknown option $1" >&2; exit 2 ;;
  esac
  shift
done
[[ "$size" =~ ^[0-9]+x[0-9]+$ ]] || { echo "--size must look like 1440x900" >&2; exit 2; }

# The live server is on 7777 and the live hub on 7790, here and on the other Macs.
refuse_live() {
  if ! [[ "$1" =~ ^http://(127\.0\.0\.1|localhost):([0-9]+)/?$ ]]; then
    echo "refusing $1: a test copy talks to http://127.0.0.1:<port> only" >&2
    exit 1
  fi
  case "$((10#${BASH_REMATCH[2]}))" in
    7777 | 7790) echo "refusing $1: that is a live port" >&2; exit 1 ;;
  esac
}
[ -z "$at" ] || refuse_live "$at"

free_port() { bun -e 'const s = Bun.serve({ port: 0, fetch: () => new Response() }); console.log(s.port); s.stop(true)'; }

[ "$build" = 0 ] || (cd "$repo/desktop" && ./env.sh cargo build --release)

dir="$(mktemp -d -t agentview-desktop)"
: >"$dir/pids"
trap '[ $? = 0 ] || "$0" stop "$dir" keep >&2' EXIT
if [ -n "$at" ]; then
  server="${at%/}"
elif [ "$stub" = 1 ]; then
  port="$(free_port)"
  server="http://127.0.0.1:$port"
  STUB_PORT="$port" STUB_IDLE="$idle" STUB_LARGE="$large" STUB_LOG=1 nohup bun "$repo/scripts/stub/stub.ts" >"$dir/stub.log" 2>&1 &
  echo $! >>"$dir/pids"
else
  args=(--hub --seed)
  [ "$large" = 0 ] || args+=(--large)
  "$sandbox" "${args[@]}" >"$dir/sandbox.log"
  sed -n 's/^dir=//p' "$dir/sandbox.log" >"$dir/sandbox"
  server="$(sed -n 's/^server=//p' "$dir/sandbox.log")"
fi
refuse_live "$server"

# Waits up to 30 s for any HTTP answer.
wait_for() {
  for _ in $(seq 600); do
    curl -s -m 2 -o /dev/null "$1" && return 0
    sleep 0.05
  done
  echo "no answer from $1, see $dir" >&2
  exit 1
}
wait_for "$server/api/sessions"

mkdir "$dir/data"
echo "{\"theme\":\"$theme\",\"mac\":\"$server\"}" >"$dir/data/gpui-settings.json"
echo "{\"x\":40,\"y\":60,\"width\":${size%x*},\"height\":${size#*x}}" >"$dir/data/gpui-window.json"
bridge="$(free_port)"
# Its own copy of the binary, so a rebuild does not replace the one that runs. -c shares the data on disk: 0 MB written.
cp -c "$binary" "$dir/agentview"
[ "$idle" = 1 ] || export AGENTVIEW_AWAKE=1
[ "$hidden" = 0 ] || export AGENTVIEW_HIDDEN=1
AGENTVIEW_SERVER="$server" AGENTVIEW_DATA_DIR="$dir/data" AGENTVIEW_BRIDGE_PORT="$bridge" \
  nohup "$dir/agentview" >"$dir/app.log" 2>&1 &
app=$!
echo "$app" >>"$dir/pids"
wait_for "http://127.0.0.1:$bridge/state"

echo "dir=$dir"
echo "server=$server"
echo "pid=$app"
echo "bridge=$bridge"
echo "use: AGENTVIEW_BRIDGE_PORT=$bridge bun scripts/desktop.ts state   stop: scripts/desktop-test.sh stop $dir"
