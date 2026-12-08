#!/bin/bash
# Regression test for the overlay stretch bug: runs a headless GNOME Shell with
# this extension plus a probe extension that measures the screenshot overlay
# across disable/enable (what a screen lock does). Uses throwaway XDG dirs and
# its own D-Bus session, so the real session and settings are untouched.
# Usage: tests/overlay/run.sh   (exit 0 = pass, 1 = panel stretched)
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
mkdir -p "$T/data/gnome-shell/extensions" "$T/config" "$T/cache" "$T/runtime"
chmod 700 "$T/runtime"
ln -s "$REPO" "$T/data/gnome-shell/extensions/ocr-to-clipboard@oreocapybara"
cp -r "$HERE/probe" "$T/data/gnome-shell/extensions/probe@ocr-to-clipboard-tests"
export XDG_DATA_HOME="$T/data" XDG_CONFIG_HOME="$T/config" XDG_CACHE_HOME="$T/cache" XDG_RUNTIME_DIR="$T/runtime"

glib-compile-schemas "$REPO/schemas"
OUT=$(dbus-run-session -- bash -c '
gsettings set org.gnome.shell enabled-extensions "[\"ocr-to-clipboard@oreocapybara\", \"probe@ocr-to-clipboard-tests\"]"
gsettings set org.gnome.shell disable-extension-version-validation true
timeout 90 gnome-shell --headless --wayland --no-x11 --virtual-monitor 1920x1080 --wayland-display=ocr-tests-0 2>&1
' 2>&1 | grep -E '\[PROBE\]|JS ERROR')
echo "$OUT"
grep -q '\[PROBE\] PASS' <<<"$OUT"
