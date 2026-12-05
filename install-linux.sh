#!/bin/sh
# Dental Hub on Linux: one command install with a systemd service that starts at boot, restarts on failure and stops cleanly.
#   sudo ./install-linux.sh                      install (asks: language, empty or sample data, this computer only or the clinic network)
#   sudo ./install-linux.sh --unattended --sample --local
#   sudo ./install-linux.sh update               update to the version in this folder (backs up first, goes back if it does not start)
#   sudo ./install-linux.sh uninstall            remove the program, keep the data folder
# The logic is in scripts/install.mjs (the same code the Windows installer uses). Options: see the top of that file.
set -e
DIR=$(cd "$(dirname "$0")" && pwd)
ACTION=install
case "${1:-}" in install|update|uninstall) ACTION=$1; shift ;; esac
if [ "$(id -u)" != 0 ]; then echo "Root is needed. Run: sudo ./install-linux.sh"; exit 5; fi
if ! command -v node >/dev/null 2>&1; then echo "Node.js 22 or newer is needed and was not found. Install it from your distribution or from https://nodejs.org, then run this again."; exit 3; fi
if [ "$(node -p 'Number(process.versions.node.split(".")[0]) >= 22')" != true ]; then echo "Node.js $(node -v) is too old: version 22 or newer is needed."; exit 3; fi
if [ "$ACTION" = install ] && ! command -v systemctl >/dev/null 2>&1; then echo "This system has no systemd. Dental Hub can still run: add --service none and start it yourself with: node scripts/install.mjs start"; fi
case "$ACTION" in
  install) node "$DIR/scripts/install.mjs" install --source "$DIR" "$@" && node "$DIR/scripts/install.mjs" finish "$@" ;;
  update) node "$DIR/scripts/install.mjs" update --source "$DIR" "$@" ;;
  uninstall) cp "$DIR/scripts/install.mjs" /tmp/dental-hub-uninstall.mjs && cd /tmp && node /tmp/dental-hub-uninstall.mjs uninstall "$@" ;;
esac
