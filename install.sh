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
#   1. Downloads the app, if this file is run on its own (run again later, it updates the app's files).
#   2. Node.js 24: if you do not have it, downloads the official one from nodejs.org into the
#      app's .node/ folder.
#   3. The app's libraries (npm install), again whenever an update needs other versions.
#   4. The dictionary: downloads three open datasets (about 16 MB) and builds data/reference.db.
# Everything stays inside the app's folder: to uninstall, delete the folder.
set -euo pipefail

REPO="${MANDARIN_REPO:-https://github.com/alv31415/Mandarinmaxxing}"
say() { printf '\n▸ %s\n' "$*"; }
die() { printf '\n✖ %s\n' "$*" >&2; exit 1; }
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
# download a plain copy of the files. (A plain copy cannot "git pull"; to get later versions, run
# the same curl command again. For a copy that updates with git, clone it instead: see the README.)
TARBALL="${MANDARIN_TARBALL:-$REPO/archive/refs/heads/main.tar.gz}"
# The download is unpacked into a temporary folder first, and only a complete, readable copy is
# moved into the app's folder. A connection that drops half-way therefore changes nothing.
# Each top-level item of the download (lib/, public/, server.js, …) then replaces the one of the
# same name, whole: a file that a newer version no longer has does not linger inside those folders.
# Items the download does not contain are left alone: your cards (data/), your API keys (.env),
# Node.js (.node/), the libraries (node_modules/), and anything you put there yourself.
fetch_files() {
  local tmp item
  tmp="$(mktemp -d)"
  curl -fsSL "$TARBALL" -o "$tmp/app.tar.gz" || { rm -rf "$tmp"; die "Could not download the app. Is there an internet connection?"; }
  mkdir "$tmp/app"
  tar -xzf "$tmp/app.tar.gz" -C "$tmp/app" --strip-components=1 && is_app "$tmp/app" \
    || { rm -rf "$tmp"; die "The download is incomplete. Nothing was changed; run this again."; }
  # package.json goes last: it is what marks the folder as the app, and with it the update as done
  for item in $(ls -A "$tmp/app" | grep -vx 'package.json') package.json; do
    case "$item" in data|.env|.node|node_modules) continue ;; esac # yours, whatever a download may contain
    rm -rf "${APP:?}/$item"
    mv "$tmp/app/$item" "$APP/$item"
  done
  rm -rf "$tmp"
}
is_app() { [ -f "$1/package.json" ] && grep -q '"name": "mandarinmaxxing"' "$1/package.json"; }
HERE=""
if [ -n "${BASH_SOURCE[0]:-}" ] && [ -f "${BASH_SOURCE[0]}" ]; then HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; fi
if [ -n "$HERE" ] && is_app "$HERE"; then
  APP="$HERE"
else
  APP="${MANDARIN_DIR:-$HOME/Mandarinmaxxing}"
  if is_app "$APP" && [ -d "$APP/.git" ]; then
    say "The app in $APP was downloaded with git. To update it:  cd \"$APP\" && git pull"
  elif is_app "$APP"; then
    # Unpacking over the old files replaces the app's code. Your cards (data/) and your API key
    # (.env) are not part of the download, so they are left exactly as they are.
    say "Updating the app in $APP (your cards and settings are kept)"
    fetch_files
  else
    [ -z "$(ls -A "$APP" 2>/dev/null)" ] || die "The folder $APP already exists and holds something else. Choose another with MANDARIN_DIR=/some/other/folder"
    say "Downloading the app to $APP"
    mkdir -p "$APP"
    fetch_files
  fi
fi
cd "$APP"

# ---------- 2. Node.js ----------
node_ok() { "$1" -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 24 ? 0 : 1)' >/dev/null 2>&1; }

install_node() {
  if [ -x "$APP/.node/bin/node" ] && node_ok "$APP/.node/bin/node"; then return; fi
  if command -v node >/dev/null 2>&1 && node_ok "$(command -v node)"; then return; fi
  say "Downloading Node.js 24 (about 50 MB) into the app's folder"
  local base="https://nodejs.org/dist/latest-v24.x" sums file want got tmp
  sums="$(curl -fsSL "$base/SHASUMS256.txt")" || die "Could not reach nodejs.org. Is there an internet connection?"
  file="$(printf '%s\n' "$sums" | awk '{print $2}' | grep -E "^node-v24\.[0-9]+\.[0-9]+-$OS-$ARCH\.tar\.gz$" | head -1)"
  [ -n "$file" ] || die "There is no Node.js 24 for this computer ($OS-$ARCH). Install it from https://nodejs.org"
  want="$(printf '%s\n' "$sums" | awk -v f="$file" '$2 == f {print $1}')"
  tmp="$(mktemp -d)"
  curl -fL --progress-bar "$base/$file" -o "$tmp/node.tar.gz" || die "Could not download Node.js."
  # the download must match the checksum nodejs.org publishes for it
  if command -v shasum >/dev/null 2>&1; then got="$(shasum -a 256 "$tmp/node.tar.gz" | awk '{print $1}')"; else got="$(sha256sum "$tmp/node.tar.gz" | awk '{print $1}')"; fi
  [ "$got" = "$want" ] || die "The Node.js download does not match the original. Try again."
  rm -rf "$APP/.node" && mkdir -p "$APP/.node"
  tar -xzf "$tmp/node.tar.gz" -C "$APP/.node" --strip-components=1
  rm -rf "$tmp"
}

install_node
if [ -x "$APP/.node/bin/node" ]; then PATH="$APP/.node/bin:$PATH"; fi

# ---------- 3. the app's libraries ----------
# Installed when missing, and again when an update asks for other versions: the list of libraries
# (package.json and package-lock.json) is fingerprinted with cksum, and the fingerprint of the last
# successful install is kept in node_modules/.installed-for.
WANTED="$(cat "$APP/package.json" "$APP/package-lock.json" 2>/dev/null | cksum)"
if [ ! -d "$APP/node_modules/ai" ] || [ "$(cat "$APP/node_modules/.installed-for" 2>/dev/null)" != "$WANTED" ]; then
  say "Installing the app's libraries"
  if npm install --no-audit --no-fund; then printf '%s\n' "$WANTED" > "$APP/node_modules/.installed-for"
  else echo "  (could not finish; the app still opens, only the AI features will be missing)"; fi
fi

# ---------- 4. the dictionary ----------
# setup.js --if-missing does nothing when the dictionary is already built.
node scripts/setup.js --if-missing || die "Could not build the dictionary. Is there an internet connection? Run this again to retry."

say "Done. The app is in: $APP"
if [ "$OS" = darwin ]; then echo "  To open it: double-click start.command inside that folder."; fi
echo "  From a terminal:  cd \"$APP\" && ./start.command"
