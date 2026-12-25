#!/bin/sh
# Runs one cargo command from desktop/ at a time, since the main checkout and its worktrees share desktop/target. Cargo
# takes the app's own crates from another checkout for its own, so they are compiled again when the checkout changed.
# The packages stay.
here=$(pwd -P)
if [ "$1" != locked ]; then
  common=$(git rev-parse --path-format=absolute --git-common-dir 2>/dev/null)
  command -v lockf >/dev/null && [ -d "$common" ] || exec "$@"
  exec lockf -k "$common/desktop-target.lock" "$0" locked "$@"
fi
shift
target="${CARGO_TARGET_DIR:-target}"
if [ -d "$target" ] && [ "$(cat "$target/.built-from" 2>/dev/null)" != "$here" ]; then
  for name in agentview hubstore; do
    find "$target/" -maxdepth 3 -path "*/.fingerprint/$name-*" -prune -exec rm -rf {} +
  done
  echo "$here" >"$target/.built-from"
fi
exec "$@"
