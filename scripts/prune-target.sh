#!/bin/sh
# Cargo never removes the output of older code. Above 15 GB (TARGET_MAX_MB) it all goes; sccache fills the next build.
cd "$(dirname "$0")/../desktop" || exit 1
[ -d target ] || exit 0
size=$(du -sm target | cut -f1)
[ "$size" -gt "${TARGET_MAX_MB:-15000}" ] || exit 0
echo "desktop/target is $size MB, cleaning it"
./env.sh cargo clean
