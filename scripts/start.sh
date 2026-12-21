#!/bin/sh
set -e
cd "$(dirname "$0")/.."

# The .noindex folder keeps the launcher out of Spotlight, so only the desktop app in /Applications shows there.
APP=dist/bar.noindex/AgentView.app
BIN=$APP/Contents/MacOS/AgentView
LABEL=no.pradhan.agentview.bar
AGENT="$HOME/Library/LaunchAgents/$LABEL.plist"
JOB="gui/$(id -u)/$LABEL"
INFO='<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleIdentifier</key><string>no.pradhan.agentview.bar</string>
  <key>CFBundleName</key><string>AgentView</string>
  <key>CFBundleExecutable</key><string>AgentView</string>
  <key>CFBundleIconFile</key><string>icon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>1.0</string>
  <key>LSMinimumSystemVersion</key><string>13.0</string>
  <key>LSUIElement</key><true/>
</dict>
</plist>'
STAMP=$({ cat app/menubar/AgentViewBar.swift app/menubar/Health.swift app/menubar/Open.swift; echo "$INFO"; } | shasum | cut -d' ' -f1)
BUILT=
if [ ! -x "$BIN" ] || [ "$(cat dist/.bar-stamp 2>/dev/null)" != "$STAMP" ]; then
  mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
  echo "$INFO" > "$APP/Contents/Info.plist"
  cp desktop/icon.icns "$APP/Contents/Resources/"
  swiftc -O app/menubar/AgentViewBar.swift app/menubar/Health.swift app/menubar/Open.swift -o "$BIN"
  codesign --force --sign - --identifier $LABEL "$APP"
  echo "$STAMP" > dist/.bar-stamp
  BUILT=1
  rm -rf dist/AgentView.app
fi

# The desktop app: an older (Tauri) build in /Applications is replaced by the GPUI app once, under the same bundle id.
DESKTOP=/Applications/AgentView.app
if [ -d "$DESKTOP" ] && [ "$(/usr/libexec/PlistBuddy -c 'Print :AgentViewUI' "$DESKTOP/Contents/Info.plist" 2>/dev/null)" != gpui ]; then
  echo "Building the GPUI desktop app into $DESKTOP (a few minutes)."
  sh desktop/install.sh "$DESKTOP"
  mkdir -p "$HOME/.agentview" && git rev-parse HEAD > "$HOME/.agentview/app-built.sha"
  pkill -f "$DESKTOP/Contents/MacOS/" 2>/dev/null && sleep 2
  open "$DESKTOP"
fi

# A Mac without the hub backs up its own state and transcripts every hour into ~/.agentview/backups.
BACKUP_LABEL=no.pradhan.agentview.backup
BACKUP_AGENT="$HOME/Library/LaunchAgents/$BACKUP_LABEL.plist"
if [ ! -f "$HOME/Library/LaunchAgents/no.pradhan.assistant.plist" ] && BUN=$(command -v bun); then
  mkdir -p "$HOME/.agentview/logs" "$(dirname "$BACKUP_AGENT")"
  BACKUP_PLIST="<?xml version=\"1.0\" encoding=\"UTF-8\"?>
<!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">
<plist version=\"1.0\">
<dict>
  <key>Label</key><string>$BACKUP_LABEL</string>
  <key>ProgramArguments</key><array><string>/bin/zsh</string><string>$PWD/assistant/deploy/backup.sh</string><string>--local</string></array>
  <key>EnvironmentVariables</key><dict><key>PATH</key><string>$(dirname "$BUN"):/usr/bin:/bin:/usr/sbin:/sbin</string></dict>
  <key>StartInterval</key><integer>3600</integer>
  <key>RunAtLoad</key><true/>
  <key>StandardOutPath</key><string>$HOME/.agentview/logs/backup.log</string>
  <key>StandardErrorPath</key><string>$HOME/.agentview/logs/backup.log</string>
</dict>
</plist>"
  if [ "$(cat "$BACKUP_AGENT" 2>/dev/null)" != "$BACKUP_PLIST" ]; then
    launchctl bootout "gui/$(id -u)/$BACKUP_LABEL" 2>/dev/null || true
    echo "$BACKUP_PLIST" > "$BACKUP_AGENT"
  fi
  launchctl print "gui/$(id -u)/$BACKUP_LABEL" >/dev/null 2>&1 || launchctl bootstrap "gui/$(id -u)" "$BACKUP_AGENT"
fi

pkill -x agentview-bar 2>/dev/null || true
RUNNING=$(pgrep -f "$PWD/$BIN" || true)
. scripts/barJob.sh
STATE=$(bar_job_state "$JOB" "$PWD/$BIN")
if [ "$STATE" = stale ]; then
  # The job runs the binary of a moved repo or another clone, so kickstart would never start this build.
  echo "The launchd job runs AgentView from another folder: reloading it from $PWD."
  launchctl bootout "$JOB" 2>/dev/null || true
  STATE=missing
fi
# launchd starts AgentView at login and again whenever it exits, also after Quit in the menu or when a copy opened
# outside launchd goes away: a Mac reached only over NetBird has nobody at it to start the server again.
if [ "$STATE" = missing ]; then
  [ -n "$RUNNING" ] && kill $RUNNING && sleep 2
  mkdir -p "$(dirname "$AGENT")"
  cat > "$AGENT" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>Program</key><string>$PWD/$BIN</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>30</integer>
  <key>ProcessType</key><string>Interactive</string>
</dict>
</plist>
PLIST
  launchctl bootstrap "gui/$(id -u)" "$AGENT"
elif [ -z "$BUILT" ] && [ -n "$RUNNING" ] && launchctl print "$JOB" | grep -q "pid = $RUNNING$"; then
  echo "AgentView is running. Use the menu bar icon to restart the server."
  exit 0
else
  # After a rebuild, or when the running copy was opened outside launchd (Quit & Reopen in System Settings does that).
  [ -n "$RUNNING" ] && kill $RUNNING && sleep 2
  launchctl kickstart "$JOB"
fi
echo "AgentView is starting on http://localhost:7777 (logs in ~/.agentview/logs)"
