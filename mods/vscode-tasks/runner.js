// runner.js: turns a task into Herdr commands. The command-building part is pure
// (tested under Node); the part that talks to Herdr gets Herdr's functions passed in.
import { shQuote, plan } from "./tasks.js";
import { lastKey } from "./status.js";

// ---------- what one terminal runs (pure) ----------

/** The bash script one task runs. It prints the task's name, runs the command in its
 *  folder, and writes the exit code to ~/.cache/herdr-tasks/<terminal>.json so the panel
 *  can color its dot even though the shell stays open afterwards (no file yet = running).
 *  The command runs in a subshell, where Ctrl+C works as usual; the outer `trap : INT`
 *  only keeps this script alive long enough to record the code (130). */
export function taskScript(task) {
  const env = Object.entries(task.env || {}).map(([k, v]) => `export ${k}=${shQuote(v)}; `).join("");
  const label = shQuote(task.label);
  const file = `~/.cache/herdr-tasks/"$HC_TERMINAL_ID".json`;
  // ( cd && { …\n} ): `cd` guards all of it ("a; b"), a trailing # comment can't eat the rest,
  // and the subshell drops the trap.
  return [
    `rm -f ${file}`,
    `printf '\\033[2m▶ %s\\033[0m\\n' ${label}`,
    `trap : INT`,
    `( cd ${shQuote(task.cwd)} && { ${env}${task.line}\n} )`,
    `code=$?`,
    `mkdir -p ~/.cache/herdr-tasks && printf '{"code": %d}\\n' "$code" > ${file}`,
    `printf '\\033[2m■ %s exited with code %d\\033[0m\\n' ${label} "$code"`,
  ].join("; ");
}

/** argv for tab.new / pane.split: Herdr runs it inside an interactive shell that stays open. */
export const taskArgv = (task) => ["bash", "-c", taskScript(task)];

/** argv for pane.split, which (unlike tab.new) runs its argv bare, so the pane would close when
 *  the task ends: start it in an interactive bash that becomes the pane's shell afterwards,
 *  the way tab.new does it. */
export const splitArgv = (task) => ["bash", "-ic", '"$@"; exec bash -i', "bash", ...taskArgv(task)];

/** What to type into that shell to run the task again in the same pane. */
export const rerunLine = (task) => `bash -c ${shQuote(taskScript(task))}`;

/** Where a task's or group's terminals are remembered: per project folder and label. */
export const taskKey = (folder, label) => `run:${folder}\u0000${label}`;
export const groupKey = (folder, label) => `group:${folder}\u0000${label}`;

/** How n panes are arranged in one tab, as the splits that make them, in order.
 *  Pane i (from 1) splits an earlier pane `from` in `direction`. Up to 3 columns on top,
 *  the rest go under the rightmost columns:
 *  2 = side by side, 3 = left + two stacked right, 4 = 2×2, 5 = 3 on top + 2 under. */
export function arrangement(n) {
  const cols = n <= 2 ? n : Math.ceil(n / 2);
  const under = n - cols;
  const splits = [];
  for (let i = 1; i < cols; i++) splits.push({ from: i - 1, direction: "right" });
  for (let k = 0; k < under; k++) splits.push({ from: cols - under + k, direction: "down" });
  return splits;
}

// ---------- talking to Herdr ----------

/** `h`: { run, spaces, panes, hc, notify, storage, readExit, clearExit } from the mod.
 *  readExit(terminal) -> Promise<number|null>: the code in its exit file, null while running;
 *  clearExit(terminal): removes that file before a re-run. */
export function createRunner(h) {
  const load = (key) => { try { return JSON.parse(h.storage.getItem(key) || "null"); } catch { return null; } };
  const save = (key, value) => h.storage.setItem(key, JSON.stringify(value));
  const paneOf = (terminal) => h.panes().find((p) => p.terminal === terminal);
  /** The dot follows the task's most recent terminal, single run or group pane. */
  const remember = (folder, label, terminal) => save(lastKey(folder, label), { terminal });
  const lastOf = (folder, label) => load(lastKey(folder, label))?.terminal ?? null;
  const blocked = (task) => task.problems[0] || (task.inputs.length ? `asks for input (\${input:${task.inputs[0]}}), not supported yet` : null);

  /** Is that terminal back at its shell prompt (nothing running in it)? */
  async function idle(terminal) {
    try {
      const r = await h.hc(["get", terminal, "--json"]);
      const t = JSON.parse(r.stdout);
      return t.state === "live" && t.foreground && t.foreground.pid === t.pid;
    } catch { return false; }
  }

  /** Waits for something new to appear; null after 10 s. */
  async function appear(find, cx) {
    for (let waited = 0; waited < 10000; waited += 150) {
      const found = find();
      if (found) return found;
      await cx.sleep(150);
    }
    return null;
  }

  /** Opens a background tab running the task; returns { tab, pane, terminal } or null.
   *  A mod's run() doesn't return the new ids: the tab is found by its name. */
  async function openTab(name, task, cx) {
    const space = h.spaces().find((s) => s.active);
    const before = new Set((space?.tabs || []).map((t) => t.id));
    h.run("tab.new", { name, folder: task.cwd, argv: taskArgv(task), focus: false });
    return appear(() => {
      const s = h.spaces().find((x) => x.id === space?.id);
      const tab = s?.tabs.find((t) => !before.has(t.id) && t.name === name);
      const pane = tab && h.panes().find((p) => p.tab === tab.id && p.terminal);
      return pane ? { tab: tab.id, pane: pane.pane, terminal: pane.terminal } : null;
    }, cx);
  }

  /** Splits `pane` and runs the task in the new pane; returns { pane, terminal } or null. */
  async function split(tab, pane, direction, task, cx) {
    const before = new Set(h.panes().filter((p) => p.tab === tab).map((p) => p.pane));
    h.run("pane.split", { pane, direction, argv: splitArgv(task) });
    return appear(() => {
      const p = h.panes().find((x) => x.tab === tab && !before.has(x.pane) && x.terminal);
      return p ? { pane: p.pane, terminal: p.terminal } : null;
    }, cx);
  }

  /** Waits for a task's exit file; returns its code, or null if its pane closed. */
  async function finished(terminal, cx) {
    for (;;) {
      const code = await h.readExit(terminal);
      if (code != null) return code;
      if (!paneOf(terminal)) return null;
      await cx.sleep(500);
    }
  }

  /** Runs one task. Shared/dedicated tasks reuse their pane when it's idle;
   *  "new" tasks (and first runs) get a new tab named after the task, without taking focus. */
  async function runTask(folder, task, cx) {
    const why = blocked(task);
    if (why) { h.notify({ title: task.label, body: why, level: "error" }); return null; }
    const key = taskKey(folder, task.label);
    const last = task.panel !== "new" ? load(key) : null;
    if (last && paneOf(last.terminal)) {
      if (await idle(last.terminal)) { await h.clearExit(last.terminal); await h.hc(["send", last.terminal, rerunLine(task)]); remember(folder, task.label, last.terminal); return last; }
      h.notify({ title: task.label, body: "Already running in its tab.", level: "info" });
      return last;
    }
    const opened = await openTab(task.label, task, cx);
    if (!opened) { h.notify({ title: task.label, body: `Couldn't open a tab in ${task.cwd}.`, level: "error" }); return null; }
    save(key, { terminal: opened.terminal });
    remember(folder, task.label, opened.terminal);
    return opened;
  }

  /** Runs a group in one tab named after it, a pane per task, each pane named after its task.
   *  Parallel tasks start together; with "sequence" each stage starts once the previous one
   *  has finished (a background task counts as finished once started), and a failure stops
   *  the chain, as in VS Code. Running again reuses the panes when all of them are idle. */
  async function runGroup(folder, group, model, cx) {
    const { stages, problems } = plan(group.label, model);
    const tasks = stages.flat();
    const bad = tasks.find(blocked);
    if (problems.length || !tasks.length || bad) {
      h.notify({ title: group.label, body: problems[0] || (bad ? `${bad.label}: ${blocked(bad)}` : "Nothing to run."), level: "error" });
      return null;
    }
    const key = groupKey(folder, group.label);
    const last = load(key);
    const alive = last && last.labels.join("\n") === tasks.map((t) => t.label).join("\n") && last.terminals.every(paneOf);
    if (alive) {
      const states = await Promise.all(last.terminals.map(idle));
      if (!states.every(Boolean)) { h.notify({ title: group.label, body: "Already running in its tab.", level: "info" }); return last; }
    }
    const splits = arrangement(tasks.length);
    const made = alive ? last.terminals.map((terminal) => ({ terminal, pane: paneOf(terminal).pane })) : [];
    let tab = alive ? paneOf(last.terminals[0]).tab : null;

    const start = async (i) => {
      const task = tasks[i];
      if (alive) { await h.clearExit(made[i].terminal); await h.hc(["send", made[i].terminal, rerunLine(task)]); remember(folder, task.label, made[i].terminal); return true; }
      const got = i === 0 ? await openTab(group.label, task, cx) : await split(tab, made[splits[i - 1].from].pane, splits[i - 1].direction, task, cx);
      if (!got) return false;
      if (i === 0) tab = got.tab;
      made[i] = { pane: got.pane, terminal: got.terminal };
      remember(folder, task.label, got.terminal);
      h.run("pane.rename", { pane: got.pane, name: task.label });
      return true;
    };

    let i = 0;
    for (const stage of stages) {
      const first = i;
      for (const _ of stage) {
        if (!(await start(i))) {
          h.notify({ title: group.label, body: `Couldn't open a pane for ${tasks[i].label}.`, level: "error" });
          return null;
        }
        i++;
      }
      save(key, { labels: tasks.map((t) => t.label), terminals: made.map((m) => m.terminal) });
      if (stages.length === 1) break;
      // sequence: wait for this stage's tasks that end on their own
      for (let j = first; j < i; j++) {
        if (tasks[j].isBackground) continue;
        const code = await finished(made[j].terminal, cx);
        if (code !== 0) {
          h.notify({ title: group.label, body: `${tasks[j].label} ${code == null ? "was closed" : `failed (exit code ${code})`}: the rest didn't run.`, level: "error" });
          return { tab, terminals: made.map((m) => m.terminal) };
        }
      }
    }
    return { tab, terminals: made.map((m) => m.terminal) };
  }

  // ---------- stop, restart ----------

  /** Ctrl+C in each terminal that still runs something. */
  async function stop(terminalsToStop) {
    for (const t of terminalsToStop) if (t && paneOf(t) && !(await idle(t))) await h.hc(["keys", t, "ctrl+c"]);
  }

  /** Stops them and waits (up to 5 s) until each is back at its prompt. */
  async function stopAndWait(terminalsToStop, cx) {
    await stop(terminalsToStop);
    for (let waited = 0; waited < 5000; waited += 200) {
      const states = await Promise.all(terminalsToStop.filter((t) => paneOf(t)).map(idle));
      if (states.every(Boolean)) return true;
      await cx.sleep(200);
    }
    return false;
  }

  /** The terminals a group's last run used. */
  const groupTerminals = (folder, label) => load(groupKey(folder, label))?.terminals ?? [];
  /** A group's last run as { label: terminal } for each of its tasks. */
  const groupRun = (folder, label) => {
    const r = load(groupKey(folder, label));
    return r ? Object.fromEntries(r.labels.map((l, i) => [l, r.terminals[i]])) : {};
  };

  /** Stops the task and runs it again in the same pane (a new tab if its pane is gone). */
  async function restartTask(folder, task, cx) {
    const t = lastOf(folder, task.label);
    if (!t || !paneOf(t)) return runTask(folder, task, cx);
    if (!(await stopAndWait([t], cx))) { h.notify({ title: task.label, body: "Didn't stop after Ctrl+C.", level: "error" }); return null; }
    await h.clearExit(t);
    await h.hc(["send", t, rerunLine(task)]);
    return { terminal: t };
  }

  /** Stops every pane of the group, then runs it again in the same panes. */
  async function restartGroup(folder, group, model, cx) {
    const ts = groupTerminals(folder, group.label);
    if (!(await stopAndWait(ts, cx))) { h.notify({ title: group.label, body: "Some panes didn't stop after Ctrl+C.", level: "error" }); return null; }
    return runGroup(folder, group, model, cx);
  }

  return { runTask, runGroup, stop, restartTask, restartGroup, lastOf, groupTerminals, groupRun };
}
