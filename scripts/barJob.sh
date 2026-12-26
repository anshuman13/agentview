# Sourced by scripts/start.sh, and by scripts/barJob.test.ts with a fake launchctl on PATH.
# bar_job_state JOB PROGRAM PLIST prints missing (not loaded), loaded (runs PROGRAM) or stale (runs another binary, after
# the bundle was renamed, the repo moved or from another clone, or its PLIST starts Mekk again after Quit).
bar_job_state() {
  out=$(launchctl print "$1" 2>/dev/null) || { echo missing; return; }
  loaded=$(printf '%s\n' "$out" | sed -n 's/^[[:space:]]*program = //p' | head -n 1)
  if [ "$loaded" = "$2" ] && grep -q SuccessfulExit "$3" 2>/dev/null; then echo loaded; else echo stale; fi
}

# bar_job_load JOB PLIST OLD [PID...] stops the loaded job and the copies PID, loads PLIST and then deletes the bundle OLD.
# launchd refuses to load a job whose old copy is still stopping, which takes up to 10 seconds, so both steps wait.
bar_job_load() {
  job=$1 plist=$2 old=$3
  shift 3
  launchctl bootout "$job" 2>/dev/null || true
  [ $# = 0 ] || kill "$@" 2>/dev/null || true
  tries=0
  while launchctl print "$job" >/dev/null 2>&1 && [ $tries -lt 30 ]; do sleep 1; tries=$((tries + 1)); done
  tries=0
  until launchctl bootstrap "${job%/*}" "$plist"; do
    tries=$((tries + 1))
    [ $tries -lt 10 ] || return 1
    sleep 1
  done
  rm -rf "$old"
}
