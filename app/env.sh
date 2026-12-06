#!/bin/sh
export PATH="/opt/homebrew/opt/rustup/bin:$HOME/.cargo/bin:$PATH"
export JAVA_HOME="${JAVA_HOME:-/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home}"
# An ad-hoc signature changes with every build, so macOS treats each rebuild as a new app and asks again for the hub
# key in the Keychain. With the "AgentView Local" certificate (docs/macs.md) every build has the same signature.
if [ -z "$APPLE_SIGNING_IDENTITY" ] && command -v security >/dev/null 2>&1 &&
  security find-identity -p codesigning 2>/dev/null | grep -q '"AgentView Local"'; then
  export APPLE_SIGNING_IDENTITY="AgentView Local"
fi
exec "$@"
