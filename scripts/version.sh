#!/bin/sh
# The version both apps show: major.minor from package.json, then the number of commits since that line last changed, so
# every commit raises it. `scripts/version.sh minor` or `major` raises package.json; commit it on its own.
set -e
cd "$(dirname "$0")/.."
now=$(sed -n 's/^  "version": "\([0-9]*\.[0-9]*\)\.0",$/\1/p' package.json)
[ -n "$now" ] || { echo 'package.json needs a "version" that ends in .0' >&2; exit 1; }
case "${1:-}" in
  '') since=$(git log -1 --format=%H -G'^  "version":' -- package.json 2>/dev/null || true)
    echo "$now.$(git rev-list --count "${since:+$since..}HEAD" 2>/dev/null || echo 0)"
    exit ;;
  minor) next=${now%.*}.$((${now#*.} + 1)).0 ;;
  major) next=$((${now%.*} + 1)).0.0 ;;
  *) echo 'usage: version.sh [minor|major]' >&2; exit 2 ;;
esac
sed -i '' "s/^  \"version\": .*/  \"version\": \"$next\",/" package.json
echo "$next"
