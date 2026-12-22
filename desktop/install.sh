#!/bin/sh
# Builds the GPUI app as AgentView.app and installs it at $1 (default /Applications/AgentView.app). The new bundle is
# moved beside the installed one first, so a failed build or move leaves the old app in place.
set -e
cd "$(dirname "$0")"
DEST=${1:-/Applications/AgentView.app}
VERSION=$(../scripts/version.sh)
AGENTVIEW_VERSION=$VERSION AGENTVIEW_SHA=$(git rev-parse --short HEAD) ./env.sh cargo build --release
APP=target/release/bundle/AgentView.app
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp Info.plist "$APP/Contents/"
plutil -replace CFBundleShortVersionString -string "$VERSION" "$APP/Contents/Info.plist"
plutil -replace CFBundleVersion -string "$VERSION" "$APP/Contents/Info.plist"
cp icon.icns "$APP/Contents/Resources/"
cp target/release/agentview "$APP/Contents/MacOS/"
./env.sh sh -c 'codesign --force --sign "${APPLE_SIGNING_IDENTITY:--}" --identifier no.pradhan.agentview "$0"' "$APP"
rm -rf "$DEST.new"
cp -R "$APP" "$DEST.new"
rm -rf "$DEST"
mv "$DEST.new" "$DEST"
