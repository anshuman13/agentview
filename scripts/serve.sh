#!/bin/sh
# Installs dependencies when the lockfile changes, then runs the server.
cd "$(dirname "$0")/.."
if [ bun.lock -nt node_modules/.installed ]; then
  bun install && touch node_modules/.installed
fi
cd server && exec bun src/index.ts
