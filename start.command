#!/bin/bash
# macOS (and Linux): double-click to open Mandarinmaxxing. Close this window to switch it off.
# The first time, it prepares whatever is missing (Node.js, the app's library, the dictionary),
# all inside this folder.
cd "$(dirname "$0")" || exit 1
[ -x .node/bin/node ] && PATH="$PWD/.node/bin:$PATH"
if ! node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 24 ? 0 : 1)' >/dev/null 2>&1; then
  echo "Preparing Mandarinmaxxing for the first time (this needs an internet connection)…"
  if ! bash install.sh; then
    echo; echo "The app could not be prepared. You can also install Node.js by hand from https://nodejs.org (version 24 or newer) and open this file again."
    read -r -p "Press Enter to close."; exit 1
  fi
  [ -x .node/bin/node ] && PATH="$PWD/.node/bin:$PATH"
fi
node scripts/launch.js
read -r -p "The app has closed. Press Enter."
