#!/bin/sh
# Checks the Android code: format and lint (detekt against detekt-baseline.xml), then the unit tests.
set -e
cd "$(dirname "$0")"
[ -n "$JAVA_HOME" ] || export JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home
./gradlew -q :app:detekt testDebugUnitTest
