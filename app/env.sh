#!/bin/sh
export PATH="/opt/homebrew/opt/rustup/bin:$HOME/.cargo/bin:$PATH"
export JAVA_HOME="${JAVA_HOME:-/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home}"
# An ad-hoc signature changes with every build, so macOS treats each rebuild as a new app and asks again for the hub
# key in the Keychain. With the "AgentView Local" certificate (docs/macs.md) every build has the same signature.
if [ -z "$APPLE_SIGNING_IDENTITY" ] && command -v security >/dev/null 2>&1 &&
  security find-identity -p codesigning 2>/dev/null | grep -q '"AgentView Local"'; then
  export APPLE_SIGNING_IDENTITY="AgentView Local"
fi
# Without an identity a build would be signed ad hoc without a word, and the prompts come back at the next launch.
# Only `tauri dev` and other tauri commands that sign nothing go on; AGENTVIEW_ADHOC=1 builds ad hoc on purpose.
if [ -z "$APPLE_SIGNING_IDENTITY" ] && [ "$AGENTVIEW_ADHOC" != 1 ] && ! { [ "$1" = tauri ] && [ "$2" != build ]; }; then
  cat >&2 <<'MSG'
AgentView signing: no "AgentView Local" code signing certificate, so this build would be signed ad hoc.
Make it once (docs/macs.md, "Signing the desktop app once"):
  1. Keychain Access > Certificate Assistant > Create a Certificate.
  2. Name AgentView Local, Identity Type Self Signed Root, Certificate Type Code Signing.
  3. Check: security find-identity -p codesigning lists "AgentView Local".
  4. Build once in Terminal: bun run --cwd app build, and choose Always Allow.
Or build ad hoc anyway with AGENTVIEW_ADHOC=1.
MSG
  exit 1
fi
exec "$@"
