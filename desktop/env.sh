#!/bin/sh
export PATH="/opt/homebrew/opt/rustup/bin:$HOME/.cargo/bin:$PATH"
export JAVA_HOME="${JAVA_HOME:-/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home}"
# Signs with the "AgentView Local" certificate when the Mac has one, else ad hoc.
if [ -z "$APPLE_SIGNING_IDENTITY" ] && command -v security >/dev/null 2>&1 &&
  security find-identity -p codesigning 2>/dev/null | grep -q '"AgentView Local"'; then
  export APPLE_SIGNING_IDENTITY="AgentView Local"
fi
# Caches compiled crates across clean builds when sccache is installed (brew install sccache).
if [ -z "$RUSTC_WRAPPER" ] && command -v sccache >/dev/null 2>&1; then
  export RUSTC_WRAPPER=sccache
fi
# Compiles in memory on a Mac that asks for it.
[ "$1" != cargo ] || "$(dirname "$0")/../scripts/ram-target.sh"
case "$1 $2" in
  "cargo build" | "cargo check" | "cargo clippy" | "cargo test") exec "$(dirname "$0")/../scripts/one-compile.sh" "$@" ;;
esac
exec "$@"
