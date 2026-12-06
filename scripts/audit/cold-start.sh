#!/bin/bash
# Cold start of a sandbox server made by sandbox.sh: restarts it <runs> times and prints the seconds to its first HTTP
# answer and to /api/state answering 200 (the agent host is ready).
#   scripts/audit/cold-start.sh <sandbox dir> [runs]
set -u
D="$1"; repo="$(cd "$(dirname "$0")/../.." && pwd)"
. "$D/sandbox.env"
for i in $(seq "${2:-5}"); do
  "$repo/scripts/audit/sandbox.sh" stop "$D" >/dev/null 2>&1; sleep 1
  : > "$D/pids"
  t0=$(perl -MTime::HiRes=time -e 'printf "%.3f", time')
  (cd "$repo/server" && exec bun src/index.ts "$PROJECT_DIR" >>"$D/.agentview/logs/server.log" 2>&1) & echo $! >> "$D/pids"
  first=""; ok=""
  for _ in $(seq 400); do
    c=$(curl -s -m 1 -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT/api/state" || true)
    now=$(perl -MTime::HiRes=time -e 'printf "%.3f", time')
    [ "$c" != 000 ] && [ -z "$first" ] && first=$(echo "$now - $t0" | bc)
    if [ "$c" = 200 ]; then ok=$(echo "$now - $t0" | bc); break; fi
    sleep 0.02
  done
  echo "run $i first_answer=${first}s state_200=${ok}s"
done
