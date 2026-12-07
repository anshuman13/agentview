# Sourced by scripts/start.sh, and by scripts/barJob.test.ts with a fake launchctl on PATH.
# bar_job_state JOB PROGRAM prints missing (not loaded), loaded (runs PROGRAM) or stale (runs another binary, after the
# repo moved or from another clone).
bar_job_state() {
  out=$(launchctl print "$1" 2>/dev/null) || { echo missing; return; }
  loaded=$(printf '%s\n' "$out" | sed -n 's/^[[:space:]]*program = //p' | head -n 1)
  if [ "$loaded" = "$2" ]; then echo loaded; else echo stale; fi
}
