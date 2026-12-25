#!/bin/sh
# Keeps desktop/target on a disk in memory, so that compiling does not wear the SSD. desktop/env.sh calls it before each
# cargo run; a restart empties the disk and the next call makes it again. Only for a Mac that has the file
# ~/.mekk/ram-target. When it cannot, it says why and cargo uses the SSD folder. A worktree gets a link to the folder of
# the main checkout, on any Mac, so the packages are compiled once for all of them.
marker="$HOME/.mekk/ram-target"; [ -e "$marker" ] || marker="$HOME/.agentview/ram-target"
repo="${RAM_TARGET_REPO:-$(cd "$(dirname "$0")/.." && pwd)}"
if [ -f "$repo/.git" ]; then
  common=$(git -C "$repo" rev-parse --path-format=absolute --git-common-dir 2>/dev/null) || exit 0
  main=$(dirname "$common")
  [ -d "$main/desktop" ] || exit 0
  RAM_TARGET_REPO="$main" "$0"
  [ -e "$main/desktop/target" ] || mkdir "$main/desktop/target"
  # A folder of its own from before stays.
  [ -d "$repo/desktop/target" ] && [ ! -L "$repo/desktop/target" ] || ln -sfn "$main/desktop/target" "$repo/desktop/target"
  exit 0
fi
[ -e "$marker" ] && [ -d "$repo/.git" ] || exit 0

name=AgentViewTarget
volume="${RAM_TARGET_VOLUME:-/Volumes/$name}"
folder="$volume/target"
target="$repo/desktop/target"
ssd="$repo/desktop/target.ssd"

mounted() { mount | grep -qF " on $volume ("; }
linked() { [ "$(readlink "$target")" = "$folder" ]; }

if linked && mounted && [ -d "$folder" ]; then
  # Room for the compile that follows: the disk is 10 GB.
  used=$(df -m "$volume" | awk 'NR == 2 { print $3 }')
  [ "${used:-0}" -le 8000 ] || "$(dirname "$0")/prune-target.sh" "$repo"
  exit 0
fi

# One call at a time makes the disk; the others wait for it.
if [ "$1" != locked ]; then
  lockf -k -t 60 "$marker.lock" env RAM_TARGET_REPO="$repo" "$0" locked
  exit 0
fi

use_ssd() {
  echo "desktop/target stays on the SSD: $1" >&2
  if [ -L "$target" ]; then
    rm "$target"
    if [ -d "$ssd" ]; then mv "$ssd" "$target"; else mkdir "$target"; fi
  fi
  exit 0
}

make_disk() {
  bytes=$(sysctl -n hw.memsize)
  [ "$bytes" -ge 34359738368 ] || use_ssd "this Mac has less than 32 GB of memory"
  free=$(memory_pressure -Q | sed -n 's/.*free percentage: \([0-9]*\)%.*/\1/p')
  [ $((bytes / 1073741824 * ${free:-0} / 100)) -ge 14 ] || use_ssd "less than 14 GB of memory is free"
  # 10 GB in sectors of 512 bytes.
  disk=$(hdiutil attach -nomount ram://20971520 2>/dev/null | awk '{ print $1; exit }')
  [ -n "$disk" ] || use_ssd "the memory disk could not be made"
  if ! diskutil eraseVolume APFS "$name" "$disk" >/dev/null || ! mounted; then
    hdiutil detach "$disk" -force >/dev/null 2>&1
    use_ssd "the memory disk could not be formatted"
  fi
  touch "$volume/.metadata_never_index"
}

# A compile that writes to the SSD folder keeps it until it is done.
if [ -d "$target" ] && [ ! -L "$target" ] && pgrep -x cargo >/dev/null; then
  echo "desktop/target stays on the SSD: a compile is running" >&2
  exit 0
fi
mounted || make_disk
mkdir -p "$folder" || use_ssd "the memory disk is not writable"
if [ -L "$target" ]; then
  rm "$target"
elif [ -d "$target" ]; then
  rm -rf "$ssd"
  mv "$target" "$ssd"
fi
ln -s "$folder" "$target"
