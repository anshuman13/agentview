#!/bin/sh
# Tests the menu bar app's pure Swift parts and checks that the app still builds. Writes only to a temp folder.
set -e
cd "$(dirname "$0")"
OUT=$(mktemp -d)
trap 'rm -rf "$OUT"' EXIT
swiftc Health.swift Open.swift Quit.swift test/main.swift -o "$OUT/health-test"
"$OUT/health-test"
swiftc -O AgentViewBar.swift Health.swift Open.swift Quit.swift -o "$OUT/agentview-bar"
echo "menu bar app builds"
