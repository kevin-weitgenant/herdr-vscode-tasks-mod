# herdr-vscode-tasks-mod

A [Herdr](https://herdr.dev) mod that runs the tasks in a project's `.vscode/tasks.json`
from a side panel: single tasks in background tabs, groups (`dependsOn`) as split panes in one
tab, with a running / finished / failed dot, stop and restart on each.

![Tasks panel](preview.png)

## Install

Tell an agent in Herdr: *Read ~/.config/herdr-app/AGENTS.md, then add this mod:
herdr.dev/mods/kevin-weitgenant/herdr-vscode-tasks-mod*.

Or copy `mods/vscode-tasks/` into `~/.config/herdr-app/mods/` and run
`herdr-app check ~/.config/herdr-app/mods/vscode-tasks`. Herdr docks the panel on the right.
To make Ctrl+Shift+P → "Tasks panel" open and close it, rename the new block's `"id"` to
`"vscode-tasks"` in your layout's JSON (see [RECIPE.md](RECIPE.md), Watch out).

## Develop

- `scripts/reload.sh` links `mods/vscode-tasks` into Herdr's mods folder, reloads it and
  runs `herdr-app check`.
- `npm test` runs the tests (Node 20+, no dependencies).
- `npm run show -- <folder>` prints what each task in that folder's tasks.json would run.
- `tests/demo` is a project with every kind of task to try in the panel.

How it's built and what to watch out for: [RECIPE.md](RECIPE.md).
