# VS Code Tasks

A panel on the right of the Herdr window lists the tasks in the focused project's
`.vscode/tasks.json`, the same tasks VS Code's "Run Task" offers. ▶ runs a task in a new
background tab named after it, so you stay where you are. ▶ on a group (a task with
`dependsOn`) opens one tab with a pane per task. A dot on each row shows whether it is
running, finished or failed, and running rows get ■ (stop) and ↻ (restart). The panel opens
and closes from the command palette: Ctrl+Shift+P → "Tasks panel".

![VS Code Tasks](preview.png)

## What you see

The panel is one block docked on the right, 300px wide, in the theme's `background` with a
1px `border` and 10px corners. Text is 13px in `foreground`. From top to bottom:

- **Header**, 42px, 14px side padding, a 1px `border` under it. It shows "Tasks"
  (semibold), then the project's folder name + `/.vscode` (12px, `dim`, right-aligned and
  truncated), then a 20px × button (`muted`, `hover` background).
- **Filter**, a 30px input with a 1px `border` and 7px corners, 8px from the edges, with the
  placeholder "Filter tasks…". It shows only once a tasks.json has loaded.
- **List**, scrolling, 6px padding:
  - **"Groups"** heading (11.5px, semibold, `muted`), then one row per group (28px):
    - a 7px dot, the label (medium weight, truncated) and a count badge (11px, `raised`
      background, 5px corners);
    - then ▶, or ■ and ↻ while it runs.
    - Under it, one 24px row per task it runs, indented 26px: a 6px dot and the name
      (12.5px, `muted`), plus its own ■ while that pane runs.
  - **"Tasks"** heading, then one 28px row per task that isn't a group and isn't hidden:
    - a 7px dot, the label and ▶ (or ■ ↻ while running);
    - the task's `detail` under it, if it has one (11.5px, `dim`, 23px indent).
  - Problems show under their row in `ansi1`, 11.5px, for example:
    - "depends on "X", which isn't in tasks.json";
    - "depends on itself: A → B → A";
    - "${file} needs VS Code's editor";
    - "unknown variable ${foo}".
  - **Messages** (12px, `dim`) take the list's place when there is nothing to list:
    - "No folder: focus a terminal in a project."
    - "Looking for tasks.json…"
    - "No .vscode/tasks.json in ~/… or any folder above it."
    - the parse error, e.g. "tasks.json is not valid JSON at line 12, column 5", with the
      file's path under it;
    - "No task matches "x"."

Icons are 12px SVGs in `currentColor`: `play.svg`, `stop.svg` (a 9px rounded square) and
`restart.svg` (an open circle with an arrow). Buttons are 22px, `muted`, turning
`foreground` on a `raised` background when hovered.

## How it behaves

- **Which project.** The panel follows the focused pane's folder, on its machine. It looks
  for `.vscode/tasks.json` there and in every folder above it. Saving the file reloads the
  list, through a folder watch plus a 4 s check.
- **Reading tasks.json** the way VS Code does:
  - comments and trailing commas are allowed;
  - `linux`/`osx`/`windows` sections override the task;
  - `options.cwd` and `options.env`, at the top level and per task;
  - `type` `shell`, `process` and `npm`;
  - the variables `${workspaceFolder}`, `${workspaceFolderBasename}`, `${userHome}`,
    `${pathSeparator}` and `${env:X}`;
  - `dependsOn` and `dependsOrder` (`parallel` by default, or `sequence`);
  - `isBackground`;
  - `presentation.panel` (`shared` by default, `dedicated` or `new`);
  - `hide`.
- **▶ on a task.** It opens a tab named after the task, in the current space, without taking
  focus (`focus: false`). The task runs in an interactive shell that stays open afterwards.
  The pane prints "▶ label" first and "■ label exited with code N" at the end. Running it
  again reuses that pane if it is back at its prompt, unless the task is `panel: "new"`. If
  it is still running, a toast says "Already running in its tab."
- **▶ on a group.** It opens one tab named after the group, with a pane per task, each pane
  renamed after its task:
  - **Pane arrangement:** 2 panes side by side; 3 = one left and two stacked on the right;
    4 = a 2×2 grid; 5 or more = 3 columns, with the rest under the rightmost columns.
  - **Nesting:** a group inside a group is flattened into the same tab.
  - **Parallel** tasks start together. With **sequence**, each stage starts once the
    previous one has exited, and a background task counts as done once started. A failure
    stops the chain with a toast: "Step 2 failed (exit code 1): the rest didn't run."
  - **Running it again** reuses the panes when all of them are at their prompts; otherwise
    the toast says "Already running in its tab."
- **Dots**, read every 1.5 s:
  - `dim`: not run here yet, or its pane was closed;
  - `ansi3`, pulsing (opacity 0.35↔1, 1.4 s): running;
  - `ansi2`: exited 0;
  - `ansi1`: failed;
  - `dim`: stopped (exit 130).

  A group's dot sums up its own panes: running beats failed, which beats done.
- **■** sends Ctrl+C to the task's pane; on a group, to every pane still running.
  **↻** stops it, waits up to 5 s for the prompt, and runs it again in the same pane or panes.
- **Clicking a name** (task, group or group child) focuses its pane. It is the only time the
  panel moves focus.
- **When a run fails while you watch**, a toast appears: "<label> failed · exit code N ·
  click to see its pane". Clicking it focuses that pane.
- **Tasks that can't run** have a disabled ▶ whose tooltip says why: a problem, or "Asks for
  input (${input:x}): not supported yet".
- **× and the palette.** × hides the panel; Ctrl+Shift+P → "Tasks panel" toggles it.

## Built from

- **Mod `mods/vscode-tasks/`** (no layout of its own). `mod.json` has:
  - `"place": "right"` and `"size": 300`, so Herdr docks it the first time it sees the folder;
  - one palette entry: `{ "title": "Tasks panel", "command": "layout.toggle", "args": { "id": "vscode-tasks" } }`.
- **`tasks.js`**, pure (no Herdr imports, tested under Node):
  - `parseJsonc` and `findTasksFile` (walks up the folders);
  - `substitute` (variables), `applyOs` and `normalize`, which turns a raw task into
    `{label, type, command line, cwd, env, isBackground, panel, dependsOn, dependsOrder,
    problems, inputs}`;
  - `readTasks` (finds missing dependencies and loops);
  - `plan(label)`, which flattens a group into stages;
  - `loadTasks(dir, {readFile, home, env, platform})`.
- **`runner.js`**:
  - `taskScript(task)` is the bash a pane runs:
    1. remove the old exit file;
    2. print ▶;
    3. `trap : INT`;
    4. `( cd <cwd> && { <env exports><command line>\n} )`;
    5. write `{"code": N}` to `~/.cache/herdr-tasks/$HC_TERMINAL_ID.json`;
    6. print ■.
  - `arrangement(n)` lists the splits.
  - `createRunner` runs, stops and restarts:
    - **New panes:** `tab.new {name, folder, argv, focus:false}` and
      `pane.split {pane, direction, argv}`, then `pane.rename {pane, name}`.
    - **Running state:** `hc get <t> --json` (idle when `foreground.pid === pid`).
    - **Re-run:** `hc send <t> "bash -c '<script>'"`.
    - **Stop:** `hc keys <t> ctrl+c`.
    - **Memory:** the last terminal per task and per group, kept in `localStorage`.
- **`status.js`**, pure: `taskState` and `groupState`, mapping exit codes to dot states.
- **`main.js`**, the view. It uses:
  - `spaces`, `panes`, `focused`, `exec` (`env -0` for `${env:}`; `cat` for exit files on
    another machine), `hc`, `notify` (with an `action`), `readTextFile`, `watchFolder`,
    `theme`, `home`, `window`, `checking`, `layout`, `run` and `nextCommand`;
  - `run("pane.focus", {terminal})` for jumping to a pane;
  - gpui-base `InputState`/`Input` for the filter.
- **Programs it runs:** `bash`, `sh`, and the commands in the user's own tasks.json. It
  reads files outside its folder: the project's `.vscode/tasks.json` and
  `~/.cache/herdr-tasks/`. No network.

## Watch out

- **The block needs the id `vscode-tasks`.** The palette entry runs
  `layout.toggle {id: "vscode-tasks"}`, but Herdr docks the mod under a generated node id.
  After the first dock, rename that node's `"id"` to `"vscode-tasks"` in the active
  layout's JSON. A mod command (`vscode-tasks.toggle`) can't do this job: it only reaches a
  panel that is shown, so it could close the panel but never open it.
- **A mod's `run()` returns null.** New tabs and panes are found by diffing `spaces()` /
  `panes()`, looking for the new tab by name and the new pane in that tab. Wait up to 10 s.
- **`pane.split` runs argv bare,** unlike `tab.new`, which wraps it in an interactive shell.
  Without a wrapper, a split pane closes when its task ends. Start splits as
  `bash -ic '"$@"; exec bash -i' bash bash -c <script>`.
- **Ctrl+C.** Run the command in a subshell. With `trap : INT` in the same shell, a builtin
  loop (`while true; do …; done`) ignores Ctrl+C.
- **Exit files carry the dots,** because the shell stays open after the task. Clear the
  file before a re-run, and don't toast a failure seen on the first look: it may be old.
- **`dependsOn` labels** must match exactly. `presentation.group` (VS Code's split
  terminals) is ignored, since groups already get split panes.
- **Not supported:**
  - `${input:…}` (the ▶ is disabled);
  - `${file}` and other editor variables;
  - problem matchers;
  - Ctrl+Shift+B.
- **Machines.** Built and tested on Linux, on this computer. For spaces on another machine,
  files are read and commands run there, but that hasn't been tested.
- **Test hooks**, used only while the panel is shown, so a build can be checked without
  clicking:
  - `herdr-app do vscode-tasks.run-request` runs what `~/.cache/herdr-tasks/run-request.json`
    names (`{folder, label, action?: "stop"|"restart"}`);
  - `vscode-tasks.show-request` pins the panel to that folder (`{"folder": null}`
    unpins it).

## Done when

- `herdr-app check ~/.config/herdr-app/mods/vscode-tasks` passes, and `herdr-app status`
  shows no errors.
- Ctrl+Shift+P → "Tasks panel" opens the panel, and × or the palette closes it.
- Focused in a folder with no tasks.json, the panel shows "No .vscode/tasks.json in … or any
  folder above it". A broken file shows the line and column.
- ▶ on a task opens a background tab named after it, and focus stays put. The pane ends with
  "■ <label> exited with code 0", and the dot turns green; a failing task's dot turns red.
- ▶ on a three-task group opens one tab: one pane on the left, two stacked on the right,
  each named after its task.
- A `sequence` group whose second task exits 1 never starts the third, and a toast says why.
- ■ on a running server makes its exit file `{"code": 130}` and turns the dot gray. ↻
  restarts it in the same terminal (same id).
- Clicking a task name focuses its pane.
- `npm test` passes, covering parsing, variables, plans, the real bash scripts, pane
  arrangement and dot states.
