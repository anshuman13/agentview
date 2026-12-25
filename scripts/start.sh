#!/bin/sh
set -e
cd "$(dirname "$0")/.."
# Moves the state folder first, since this script writes to it.
bun shared/node/mekkHome.ts

# The .noindex folder keeps the launcher out of Spotlight, so only the desktop app in /Applications shows there.
APP=dist/bar.noindex/Mekk.app
BIN=$APP/Contents/MacOS/AgentView
LABEL=no.pradhan.agentview.bar
AGENT="$HOME/Library/LaunchAgents/$LABEL.plist"
JOB="gui/$(id -u)/$LABEL"
INFO='<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleIdentifier</key><string>no.pradhan.agentview.bar</string>
  <key>CFBundleName</key><string>Mekk</string>
  <key>CFBundleExecutable</key><string>AgentView</string>
  <key>CFBundleIconFile</key><string>icon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>1.0</string>
  <key>LSMinimumSystemVersion</key><string>13.0</string>
  <key>LSUIElement</key><true/>
</dict>
</plist>'
STAMP=$({ cat app/menubar/AgentViewBar.swift app/menubar/Health.swift app/menubar/Open.swift app/menubar/Quit.swift; echo "$INFO"; } | shasum | cut -d' ' -f1)
BUILT=
if [ ! -x "$BIN" ] || [ "$(cat dist/.bar-stamp 2>/dev/null)" != "$STAMP" ]; then
  mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
  echo "$INFO" > "$APP/Contents/Info.plist"
  cp desktop/icon.icns "$APP/Contents/Resources/"
  swiftc -O app/menubar/AgentViewBar.swift app/menubar/Health.swift app/menubar/Open.swift app/menubar/Quit.swift -o "$BIN"
  codesign --force --sign - --identifier $LABEL "$APP"
  echo "$STAMP" > dist/.bar-stamp
  BUILT=1
  rm -rf dist/AgentView.app
fi

# The desktop app: an older (Tauri) build in /Applications is replaced by the GPUI app once, under the same bundle id.
DESKTOP=/Applications/Mekk.app
[ -d "$DESKTOP" ] || DESKTOP=/Applications/AgentView.app
if [ -d "$DESKTOP" ] && [ "$(/usr/libexec/PlistBuddy -c 'Print :AgentViewUI' "$DESKTOP/Contents/Info.plist" 2>/dev/null)" != gpui ]; then
  echo "Building the GPUI desktop app into /Applications/Mekk.app (a few minutes)."
  sh desktop/install.sh
  mkdir -p "$HOME/.mekk" && git rev-parse HEAD > "$HOME/.mekk/app-built.sha"
  pkill -f "$DESKTOP/Contents/MacOS/" 2>/dev/null && sleep 2
  open /Applications/Mekk.app
fi

pkill -x agentview-bar 2>/dev/null || true
OLD=dist/bar.noindex/AgentView.app
RUNNING=$(pgrep -f "$PWD/($APP|$OLD)/Contents/MacOS/" || true)
. scripts/barJob.sh
STATE=$(bar_job_state "$JOB" "$PWD/$BIN" "$AGENT")
if [ "$STATE" = stale ]; then
  # The job runs the bundle's old name, a moved repo or another clone, so kickstart would never start this build.
  # Or it is from before Quit kept Mekk closed.
  echo "The launchd job is out of date: reloading it from $PWD."
fi
# launchd starts Mekk at login and again after a crash or a kill. Quit in the menu exits with 0, so Mekk stays closed
# until the desktop app is opened or the next login.
if [ "$STATE" != loaded ]; then
  mkdir -p "$(dirname "$AGENT")" "$HOME/.mekk/logs"
  cat > "$AGENT" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>Program</key><string>$PWD/$BIN</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>ThrottleInterval</key><integer>30</integer>
  <key>ProcessType</key><string>Interactive</string>
</dict>
</plist>
PLIST
  # In a session of its own: this terminal can be one the old copy serves, which closes when that copy stops.
  perl -MPOSIX -e 'setsid(); exec @ARGV' sh -c '. scripts/barJob.sh; bar_job_load "$@"' sh "$JOB" "$AGENT" "$OLD" $RUNNING \
    >"$HOME/.mekk/logs/start.log" 2>&1 &
  wait $! || { cat "$HOME/.mekk/logs/start.log"; exit 1; }
elif [ -z "$BUILT" ] && [ -n "$RUNNING" ] && launchctl print "$JOB" | grep -q "pid = $RUNNING$"; then
  echo "Mekk is running. Use the menu bar icon to restart the server."
  exit 0
else
  # After a rebuild, or when the running copy was opened outside launchd (Quit & Reopen in System Settings does that).
  [ -n "$RUNNING" ] && kill $RUNNING && sleep 2
  launchctl kickstart "$JOB"
fi
echo "Mekk is starting on http://localhost:7777 (logs in ~/.mekk/logs)"
