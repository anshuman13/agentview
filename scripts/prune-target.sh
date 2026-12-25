#!/bin/sh
# Cargo never removes the output of older code. Above 15 GB (TARGET_MAX_MB) it all goes; sccache fills the next build.
# On a memory disk of 10 GB (scripts/ram-target.sh) the limit is 8 GB. A running compile keeps its files.
cd "${1:-$(dirname "$0")/..}/desktop" || exit 1
[ -d target ] || exit 0
limit=15000
# A worktree links to the folder of the main checkout, which may be on the SSD.
[ ! -L target ] || case "$(cd target && pwd -P)" in */desktop/target) ;; *) limit=8000 ;; esac
size=$(du -sm target/ | cut -f1)
[ "$size" -gt "${TARGET_MAX_MB:-$limit}" ] || exit 0
if pgrep -x cargo >/dev/null; then
  echo "desktop/target is $size MB, a compile is running so it stays" >&2
  exit 0
fi
echo "desktop/target is $size MB, cleaning it" >&2
if [ -L target ]; then
  find target/ -mindepth 1 -delete
else
  ./env.sh cargo clean
fi
