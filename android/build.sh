#!/bin/sh
# Runs the unit tests and builds the release APK; with an adb device serial, also installs it there and compiles it with speed-profile.
# --fast builds the debug APK instead (no R8, a few seconds); test the release build before shipping.
set -e
cd "$(dirname "$0")"
[ -n "$JAVA_HOME" ] || export JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home
export PATH="$PATH:/opt/homebrew/share/android-commandlinetools/platform-tools"
# One phone build at a time on this Mac: Novel Reader's build takes the same lock, so the two queue. A lock whose
# owner is gone (killed with -9) is taken over.
lock="$HOME/.android-keys/build.lock"
mkdir -p -m 700 "$HOME/.android-keys"
until mkdir "$lock" 2>/dev/null; do
  owner=$(cat "$lock/pid" 2>/dev/null || true)
  if [ -n "$owner" ] && ! kill -0 "$owner" 2>/dev/null; then rm -rf "$lock"; continue; fi
  sleep 5
done
echo $$ > "$lock/pid"
trap 'rm -rf "$lock"' EXIT
trap 'exit 1' INT TERM HUP
variant=release
[ "$1" = "--fast" ] && { variant=debug; shift; }
# The server's background rebuild sets GRADLE_IDLE_MS, so its Gradle daemon does not stay in memory for hours.
idle=${GRADLE_IDLE_MS:+-Dorg.gradle.daemon.idletimeout=$GRADLE_IDLE_MS}
if [ $variant = debug ]; then ./gradlew -q $idle testDebugUnitTest assembleDebug; else ./gradlew -q $idle testDebugUnitTest assembleRelease; fi
apk="$PWD/app/build/outputs/apk/$variant/app-$variant.apk"
if [ $variant = release ]; then
  # Copy then mv, so the server never serves a half-written APK; AgentView.json is what /api/apk/version answers.
  mkdir -p ../dist
  cp "$apk" ../dist/.AgentView.apk.tmp && mv ../dist/.AgentView.apk.tmp ../dist/AgentView.apk
  meta=app/build/outputs/apk/release/output-metadata.json
  code=$(plutil -extract elements.0.versionCode raw -o - "$meta")
  name=$(plutil -extract elements.0.versionName raw -o - "$meta")
  printf '{ "versionCode": %s, "versionName": "%s", "commit": "%s" }\n' "$code" "$name" "$(git rev-parse HEAD)" > ../dist/.AgentView.json.tmp
  mv ../dist/.AgentView.json.tmp ../dist/AgentView.json
fi
echo "$apk"
pkg=no.pradhan.agentview.native
if [ -n "$1" ]; then
  adb -s "$1" install -r "$apk"
  adb -s "$1" shell am broadcast -a androidx.profileinstaller.action.INSTALL_PROFILE "$pkg/androidx.profileinstaller.ProfileInstallReceiver" > /dev/null
  sleep 2
  adb -s "$1" shell cmd package compile -m speed-profile -f "$pkg"
fi
