#!/bin/sh
# Fails when a changed file is under a path in frozen.txt. Checks the staged diff plus origin/main..HEAD, or the range
# given as the first argument (for the whole run: scripts/audit/frozen.sh <first-sha>^..HEAD).
set -eu
cd "$(git rev-parse --show-toplevel)"
range="${1:-origin/main..HEAD}"
list="scripts/audit/frozen.txt"
changed=$( (git diff --name-only "$range"; git diff --cached --name-only) | sort -u)
bad=""
for f in $changed; do
  while IFS= read -r p; do
    case "$p" in '' | '#'*) continue ;; esac
    case "$f" in "$p"*) bad="$bad$f ($p)
" ;; esac
  done <"$list"
done
if [ -n "$bad" ]; then
  printf 'Frozen paths changed in %s or the staged diff:\n%s' "$range" "$bad" >&2
  exit 1
fi
echo "frozen paths untouched in $range and the staged diff"
