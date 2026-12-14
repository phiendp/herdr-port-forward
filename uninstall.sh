#!/usr/bin/env bash
# Remove the port-forward mod and close every tunnel it opened.
#
#   ./uninstall.sh                  remove the mod, close tunnels, switch back to "main"
#   ./uninstall.sh --keep-tunnels   leave open tunnels running
#
# The main-ports layout is left in place (delete layouts/main-ports.json yourself if you like).
set -euo pipefail

home="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
keep_tunnels=0
[[ "${1:-}" == --keep-tunnels ]] && keep_tunnels=1

herdr-app do layout.switch '{"name":"main"}' >/dev/null 2>&1 && echo "switched the window to \"main\"" || true

if [[ -d "$home/mods/port-forward" ]]; then
  rm -rf "$home/mods/port-forward"
  echo "removed $home/mods/port-forward"
fi

if [[ $keep_tunnels == 0 ]]; then
  for sock in "$HOME"/.ssh/hfwd-*; do
    [[ -S "$sock" ]] || continue
    ssh -S "$sock" -O exit host >/dev/null 2>&1 && echo "closed tunnels: $(basename "$sock")" || true
  done
fi
