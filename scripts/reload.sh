#!/usr/bin/env bash
# Herdr loads mods/vscode-tasks through a symlink but doesn't see saves inside it.
# Touching the link makes Herdr reload the mod; then check it and show any errors.
set -euo pipefail
home=${HERDR_APP_HOME:-$HOME/.config/herdr-app}
link=$home/mods/vscode-tasks
repo=$(cd "$(dirname "$0")/.." && pwd)/mods/vscode-tasks
if [[ ! -L $link ]]; then
  echo "linking $link -> $repo"
  ln -s "$repo" "$link"
fi
touch -h "$link"
herdr-app check "$link"
herdr-app status | python3 -c 'import json,sys; e=json.load(sys.stdin)["errors"]; print("errors:", e or "none")'
