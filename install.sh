#!/usr/bin/env bash
# Install or update the port-forward mod for the Herdr app.
#
#   ./install.sh                     install/update; strip goes in the "main-ports" layout
#   ./install.sh --layout NAME       put the strip in your own personal layout NAME instead
#   ./install.sh --force-config      also overwrite your config.js with the repo's defaults
#
# Safe to run again: it updates the mod's code and leaves your config and layout alone.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
home="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
mod="$home/mods/port-forward"
layout_name="main-ports"
force_config=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --layout) layout_name="$2"; shift 2 ;;
    --force-config) force_config=1; shift ;;
    -h|--help) sed -n '2,9p' "$0"; exit 0 ;;
    *) echo "unknown option: $1" >&2; exit 2 ;;
  esac
done

command -v herdr-app >/dev/null || { echo "herdr-app not found: install the Herdr app first" >&2; exit 1; }
command -v python3 >/dev/null || { echo "python3 not found" >&2; exit 1; }
[[ -d "$home" ]] || { echo "$home not found: open the Herdr app once first" >&2; exit 1; }

# 1. The mod. config.js is yours after the first install.
mkdir -p "$mod"
for f in "$here"/mod/port-forward/*; do
  name="$(basename "$f")"
  if [[ "$name" == config.js && -e "$mod/config.js" && $force_config == 0 ]]; then
    echo "kept   $mod/config.js (yours; --force-config to reset)"
    continue
  fi
  cp "$f" "$mod/$name"
done
echo "mod    $mod"

# 2. A personal layout to show the strip in. Herdr's own layouts are read-only.
layout="$home/layouts/$layout_name.json"
if [[ ! -e "$layout" ]]; then
  if [[ "$layout_name" != main-ports ]]; then
    echo "$layout not found" >&2; exit 1
  fi
  # Clone Herdr's main layout (keeps your sizes and look). Falls back to copying the file
  # when the app isn't running.
  if herdr-app do layout.clone '{"name":"main","as":"main-ports"}' >/dev/null 2>&1; then
    for _ in $(seq 50); do [[ -e "$layout" ]] && break; sleep 0.1; done
  fi
  [[ -e "$layout" ]] || cp "$home/layouts/main.json" "$layout"
  echo "layout $layout (new, cloned from main)"
fi
python3 "$here/scripts/add-strip.py" "$layout"

# 3. Check it and show it.
herdr-app check "$mod"
if herdr-app do layout.switch "{\"name\":\"$layout_name\"}" >/dev/null 2>&1; then
  echo "switched the window to the \"$layout_name\" layout (ctrl-shift-l cycles layouts)"
else
  echo "open the Herdr app and pick the \"$layout_name\" layout (ctrl-shift-l cycles layouts)"
fi
