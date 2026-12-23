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
#   1. Downloads the app, if this file is run on its own.
#   2. Node.js 24: if you do not have it, downloads the official one from nodejs.org into the
#      app's .node/ folder.
#   3. The app's one library (npm install).
#   4. The dictionary: downloads three open datasets (about 25 MB) and builds data/reference.db.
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
# Run as a file inside the app's folder, that folder is the app. Piped from curl there is no file: download.
HERE=""
if [ -n "${BASH_SOURCE[0]:-}" ] && [ -f "${BASH_SOURCE[0]}" ]; then HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; fi
if [ -n "$HERE" ] && [ -f "$HERE/package.json" ] && grep -q '"name": "mandarinmaxxing"' "$HERE/package.json"; then
  APP="$HERE"
else
  APP="${MANDARIN_DIR:-$HOME/Mandarinmaxxing}"
  if [ -f "$APP/package.json" ]; then
    say "The app is already in $APP"
  else
    say "Downloading the app to $APP"
    [ -z "$(ls -A "$APP" 2>/dev/null)" ] || die "The folder $APP already exists and is not empty. Choose another with MANDARIN_DIR=/some/other/folder"
    # With git, a clone (so that "git pull" brings later versions); without it, a plain copy of the files.
    # On a Mac without the developer tools, /usr/bin/git is only a stub that pops up an installer window.
    if [ -z "${MANDARIN_TARBALL:-}" ] && command -v git >/dev/null 2>&1 && { [ "$OS" != darwin ] || [ "$(command -v git)" != /usr/bin/git ] || xcode-select -p >/dev/null 2>&1; }; then
      git clone --quiet --depth 1 "$REPO" "$APP" || die "Could not download the app. Is there an internet connection?"
    else
      mkdir -p "$APP"
      curl -fsSL "${MANDARIN_TARBALL:-$REPO/archive/refs/heads/main.tar.gz}" | tar -xz -C "$APP" --strip-components=1 \
        || die "Could not download the app. Is there an internet connection?"
    fi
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

# ---------- 3. the app's library ----------
if [ ! -d "$APP/node_modules/@anthropic-ai/sdk" ]; then
  say "Installing the app's library"
  npm install --no-audit --no-fund || echo "  (could not finish; the app still opens, only the Claude features will be missing)"
fi

# ---------- 4. the dictionary ----------
# setup.js --if-missing does nothing when the dictionary is already built.
node scripts/setup.js --if-missing || die "Could not build the dictionary. Is there an internet connection? Run this again to retry."

say "Done. The app is in: $APP"
if [ "$OS" = darwin ]; then echo "  To open it: double-click start.command inside that folder."; fi
echo "  From a terminal:  cd \"$APP\" && ./start.command"
