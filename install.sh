#!/bin/bash
# Mandarinmaxxing: installs everything the app needs, without an administrator password and
# without touching the rest of the computer.
#
#   From nothing, in a terminal (downloads the app to ~/Mandarinmaxxing and prepares it):
#       curl -fsSL https://raw.githubusercontent.com/alv31415/Mandarinmaxxing/main/install.sh | bash
#   Into another folder:   curl -fsSL …/install.sh | MANDARIN_DIR="$HOME/Documents/Mandarinmaxxing" bash
#   Or, with the folder already downloaded (git clone or ZIP), from inside it:   bash install.sh
#
# What it does (each step is skipped if it is already done):
#   1. Downloads the app, if this file is run on its own. Run again later, it updates the app: with
#      `git pull` if the folder came from git, otherwise by downloading the files again.
#   2. Node.js 24: if you do not have it, downloads the official one from nodejs.org into the
#      app's .node/ folder.
#   3. The app's libraries (npm install), again whenever an update needs other versions.
#   4. The dictionary: downloads three open datasets (about 16 MB) and builds data/reference.db.
# Everything stays inside the app's folder: to uninstall, delete the folder.
set -euo pipefail

REPO="${MANDARIN_REPO:-https://github.com/alv31415/Mandarinmaxxing}"
say() { printf '\n▸ %s\n' "$*"; }
EXPLAINED="" # set once a failure has been explained in words
die() { EXPLAINED=1; printf '\n✖ %s\n' "$*" >&2; exit 1; }
# "set -e" above makes the script stop at the first command that fails, rather than carry on with
# half the work done. Most failures have their own message (die). This is the net under the rest:
# whenever the script ends in failure without one, it says so in words, so that the last thing on
# screen is never a bare error from some program.
trap 'status=$?; [ "$status" -eq 0 ] || [ -n "$EXPLAINED" ] || printf "\n✖ The installation stopped before it was finished (the lines above say at which step). Your cards and settings were not touched. Run it again; if it stops at the same place, please report what is printed above.\n" >&2' EXIT
trap 'EXPLAINED=1; printf "\nStopped. Nothing of yours was touched; run it again whenever you like.\n" >&2; exit 130' INT
need() { command -v "$1" >/dev/null 2>&1 || die "The program \"$1\" is missing. It comes with macOS and Linux."; }

case "$(uname -s)" in
  Darwin) OS=darwin ;;
  Linux) OS=linux ;;
  *) die "This installer is for macOS and Linux. On Windows: install Node.js from https://nodejs.org, then run \"npm install\", \"npm run setup\" and \"npm start\" in the app's folder." ;;
esac
case "$(uname -m)" in
  arm64|aarch64) ARCH=arm64 ;;
  x86_64|amd64) ARCH=x64 ;;
  *) die "Unrecognised processor: $(uname -m)" ;;
esac
need curl; need tar

# ---------- 1. the app itself ----------
# Run as a file inside the app's folder, that folder is the app. Piped from curl there is no file:
# the app is the folder named in MANDARIN_DIR, or the current folder if that is the app, or
# ~/Mandarinmaxxing. If the app is there already it is updated (with `git pull` if the folder came
# from git, otherwise by downloading the files again); if not, a plain copy of the files is downloaded.
TARBALL="${MANDARIN_TARBALL:-$REPO/archive/refs/heads/main.tar.gz}"
# How long curl waits: it gives up when no connection is made in 20 seconds, or when nothing
# arrives for a minute. A slow download is fine as long as something keeps arriving.
PATIENCE="--connect-timeout 20 --speed-limit 1 --speed-time 60"

# The download is unpacked into a folder of its own (.update.part), and only a complete, readable
# copy is moved into place. A connection that drops half-way therefore changes nothing. That folder
# is inside the app's folder, so on the same disk: moving a file is then only renaming it, which
# cannot run out of space half-way (moving between two disks is really copying).
# Each top-level item of the download (lib/, public/, server.js, …) replaces the one of the same
# name, whole: a file that a newer version no longer has does not linger inside those folders.
# Items the download does not contain are left alone: your cards (data/), your API keys (.env),
# Node.js (.node/), the libraries (node_modules/), and anything you put there yourself.
fetch_files() {
  local part="$APP/.update.part" item name
  rm -rf "$part" 2>/dev/null || true # what is left of a run that was cut off
  mkdir "$part" 2>/dev/null || die "Nothing can be written in the folder $APP. Choose another with MANDARIN_DIR=/some/other/folder"
  curl -fsSL $PATIENCE "$TARBALL" -o "$part/app.tar.gz" || { rm -rf "$part"; die "Could not download the app. Is there an internet connection? Nothing was changed."; }
  mkdir "$part/app"
  tar -xzf "$part/app.tar.gz" -C "$part/app" --strip-components=1 && is_app "$part/app" \
    || { rm -rf "$part"; die "The download is incomplete. Nothing was changed; run this again."; }
  for item in "$part/app"/* "$part/app"/.[!.]*; do
    name="${item##*/}"
    [ -e "$item" ] || continue                                      # a pattern above that matched nothing
    case "$name" in data|.env|.node|node_modules) continue ;; esac  # yours, whatever a download may contain
    [ "$name" != package.json ] || continue
    rm -rf "${APP:?}/$name"
    mv "$item" "$APP/$name"
  done
  # package.json goes last: it is what marks the folder as the app, and with it the update as done
  mv -f "$part/app/package.json" "$APP/package.json"
  rm -rf "$part"
}
is_app() { [ -f "$1/package.json" ] && grep -q '"name": "mandarinmaxxing"' "$1/package.json"; }
HERE=""; UPDATED=""
if [ -n "${BASH_SOURCE[0]:-}" ] && [ -f "${BASH_SOURCE[0]}" ]; then HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; fi
if [ -n "$HERE" ] && is_app "$HERE"; then
  APP="$HERE"
else
  # No folder named, and started from inside the app: that copy is the one meant.
  if [ -z "${MANDARIN_DIR:-}" ] && is_app "$PWD"; then APP="$PWD"; else APP="${MANDARIN_DIR:-$HOME/Mandarinmaxxing}"; fi
  # In quotes, the shell does not turn ~ into your home folder: MANDARIN_DIR="~/apps" would make a folder called "~".
  case "$APP" in "~") APP="$HOME" ;; "~/"*) APP="$HOME/${APP#"~/"}" ;; esac
  [ ! -e "$APP" ] || [ -d "$APP" ] || die "$APP is a file, not a folder. Choose another with MANDARIN_DIR=/some/other/folder"
  if is_app "$APP" && [ -d "$APP/.git" ]; then
    say "Updating the app in $APP with git (your cards and settings are kept)"
    # --ff-only: only ever moves forward to the newer version; if you changed the app's files yourself, git stops and says so.
    # </dev/null: this script itself arrives through standard input, which git must not read.
    git -C "$APP" pull --ff-only </dev/null || die "The app was NOT updated: git could not do it (its message is above). If you changed the app's files yourself, that is usually why."
    UPDATED=1
  elif is_app "$APP"; then
    # Unpacking over the old files replaces the app's code. Your cards (data/) and your API key
    # (.env) are not part of the download, so they are left exactly as they are.
    say "Updating the app in $APP (your cards and settings are kept)"
    fetch_files
    UPDATED=1
  else
    # not empty is fine in one case: .update.part says it is a first download of ours that was cut off.
    # It may have been cut off while the files were being moved into place, so some of them can be there already.
    [ -d "$APP/.update.part" ] || [ -z "$(ls -A "$APP" 2>/dev/null)" ] || die "The folder $APP already exists and holds something else. Choose another with MANDARIN_DIR=/some/other/folder"
    say "Downloading the app to $APP"
    mkdir -p "$APP" || die "The folder $APP could not be made. Choose another with MANDARIN_DIR=/some/other/folder"
    fetch_files
  fi
fi
cd "$APP"
# From here on the folder is named in full (/Users/you/apps/mm, not apps/mm). A name relative to
# where the script was started stops being right the moment the line above moves into the folder.
APP="$(pwd)"

# ---------- 2. Node.js ----------
node_ok() { "$1" -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 24 ? 0 : 1)' >/dev/null 2>&1; }

install_node() {
  if [ -x "$APP/.node/bin/node" ] && node_ok "$APP/.node/bin/node"; then return; fi
  if command -v node >/dev/null 2>&1 && node_ok "$(command -v node)"; then return; fi
  say "Downloading Node.js 24 (about 50 MB) into the app's folder"
  local base="https://nodejs.org/dist/latest-v24.x" sums file want got tmp
  sums="$(curl -fsSL $PATIENCE "$base/SHASUMS256.txt")" || die "Could not reach nodejs.org. Is there an internet connection?"
  # "|| true": grep finding nothing counts as a failure, which would stop the script before the message on the next line
  file="$(printf '%s\n' "$sums" | awk '{print $2}' | grep -E "^node-v24\.[0-9]+\.[0-9]+-$OS-$ARCH\.tar\.gz$" | head -1 || true)"
  [ -n "$file" ] || die "There is no Node.js 24 for this computer ($OS-$ARCH). Install it from https://nodejs.org"
  want="$(printf '%s\n' "$sums" | awk -v f="$file" '$2 == f {print $1}')"
  tmp="$(mktemp -d)"
  curl -fL $PATIENCE --progress-bar "$base/$file" -o "$tmp/node.tar.gz" || die "Could not download Node.js."
  # the download must match the checksum nodejs.org publishes for it
  if command -v shasum >/dev/null 2>&1; then got="$(shasum -a 256 "$tmp/node.tar.gz" | awk '{print $1}')"; else got="$(sha256sum "$tmp/node.tar.gz" | awk '{print $1}')"; fi
  [ "$got" = "$want" ] || die "The Node.js download does not match the original. Try again."
  # Unpacked beside its final place and moved there in one step: an unpacking that fails half-way
  # must not leave a broken Node.js that the next run would take for a working one.
  rm -rf "$APP/.node.part" && mkdir -p "$APP/.node.part"
  tar -xzf "$tmp/node.tar.gz" -C "$APP/.node.part" --strip-components=1 || { rm -rf "$APP/.node.part" "$tmp"; die "Node.js could not be unpacked. Is the disk full? Run this again."; }
  rm -rf "$APP/.node" && mv "$APP/.node.part" "$APP/.node"
  rm -rf "$tmp"
}

install_node
if [ -x "$APP/.node/bin/node" ]; then PATH="$APP/.node/bin:$PATH"; fi

# ---------- 3. the app's libraries ----------
# Installed when missing, and again when an update asks for other versions. The rule lives in
# scripts/libraries.js, which the app's launcher uses too, so the two can never disagree.
say "Checking the app's libraries"
node scripts/libraries.js || echo "  (could not finish; the app still opens, only the AI features may be missing)"

# ---------- 4. the dictionary ----------
# setup.js --if-missing does nothing when the dictionary is already built.
node scripts/setup.js --if-missing || die "Could not build the dictionary. Is there an internet connection? Run this again to retry."

say "Done. The app is in: $APP"
[ -z "$UPDATED" ] || echo "  It is now the newest version. If the app is open, close it and open it again."
if [ "$OS" = darwin ]; then echo "  To open it: double-click start.command inside that folder."; fi
echo "  From a terminal:  cd \"$APP\" && ./start.command"
