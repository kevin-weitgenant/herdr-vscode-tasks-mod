// The Tasks panel: the focused terminal's .vscode/tasks.json, groups first, then tasks.
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { spaces, panes, focused, exec, hc, notify, readTextFile, watchFolder, theme, home, window, checking, layout, run, nextCommand } from "herdr";
import { loadTasks } from "./tasks.js";
import { createRunner } from "./runner.js";
import { taskState, groupState, STATE_COLOR, STATE_TEXT } from "./status.js";

// Exit files: ~/.cache/herdr-tasks/<terminal>.json on the terminal's machine ("vps/t7" -> vps, t7).
const exitPath = (terminal) => `.cache/herdr-tasks/${terminal.split("/").pop()}.json`;
const machineOf = (terminal) => (terminal.includes("/") ? terminal.split("/")[0] : null);
async function readExit(terminal) {
  try {
    const on = machineOf(terminal);
    const text = on
      ? (await exec("sh", ["-c", `cat ~/${exitPath(terminal)} 2>/dev/null`], { on })).stdout
      : await readTextFile(`${home()}/${exitPath(terminal)}`);
    return text ? JSON.parse(text).code : null;
  } catch { return null; }
}
async function clearExit(terminal) {
  try { await exec("sh", ["-c", `rm -f ~/${exitPath(terminal)}`], { on: machineOf(terminal) ?? undefined }); } catch {}
}

const paneOf = (terminal) => panes().find((p) => p.terminal === terminal);

const runner = createRunner({ run, spaces, panes, hc, notify, storage: localStorage, readExit, clearExit });

// Where the focused terminal is: its live folder and machine (null = this computer).
function location() {
  const space = spaces().find((s) => s.active), f = focused();
  const pane = f?.pane ? panes().find((p) => p.pane === f.pane) : null;
  const on = f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : space?.machine ?? null;
  return { cwd: pane?.cwd || f?.cwd || space?.folder || null, on };
}

// The environment ${env:X} reads, once per machine.
const envs = new Map();
async function envOf(on) {
  if (!envs.has(on ?? "")) {
    let env = {};
    try {
      const r = await exec("sh", ["-c", "env -0"], { on: on ?? undefined, timeout: 5000 });
      for (const kv of r.stdout.split("\0")) { const i = kv.indexOf("="); if (i > 0) env[kv.slice(0, i)] = kv.slice(i + 1); }
    } catch { /* no env: ${env:X} becomes empty */ }
    envs.set(on ?? "", env);
  }
  return envs.get(on ?? "");
}

// This mod's blocks in the shown layout. The palette's "Tasks panel" runs
// layout.toggle {id: "vscode-tasks"}, so the docked block should have that id.
function ownBlocks(node = layout(), out = []) {
  if (!node || typeof node !== "object") return out;
  if (node.content?.mod === "vscode-tasks" && node.id) out.push(node);
  for (const c of node.children || []) ownBlocks(c, out);
  return out;
}

/** Opens or closes the docked panel (the palette's "Tasks panel"). */
export function togglePanel(show) {
  for (const b of ownBlocks()) run(show ?? b.hidden ? "layout.show" : "layout.hide", { id: b.id });
}

const matches = (task, q) => !q || task.label.toLowerCase().includes(q) || (task.children || []).some((c) => c.toLowerCase().includes(q));

export default class Tasks extends View {
  init(_props, cx) {
    this.model = null;      // what loadTasks returned (null: no tasks.json found)
    this.where = null;      // { key, cwd, on }
    this.loading = false;
    this.filter = "";
    this.input = InputState.new({ placeholder: "Filter tasks…" });
    this.input.on("change", (_e, cx) => { this.filter = this.input.value(); cx.notify(); });
    this.codes = new Map();   // terminal -> exit code (null while running), read from exit files
    if (checking()) return;
    cx.timer.every(1500, (cx) => this.poll(cx));
    // Test hooks, so the mod can be checked without clicking on the person's screen:
    // `herdr-app do vscode-tasks.run-request` runs the task named in
    // ~/.cache/herdr-tasks/run-request.json ({folder, label, action?: "stop" | "restart"})
    // exactly as its ▶ (■, ↻) would;
    // `vscode-tasks.show-request` shows that file's folder instead of the focused one
    // ({"folder": null} goes back to following focus).
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        if (c === "show-request") {
          try { this.pinned = JSON.parse(await readTextFile(`${home()}/.cache/herdr-tasks/run-request.json`)).folder || null; }
          catch { this.pinned = null; }
          cx.notify();
          continue;
        }
        if (c !== "run-request") continue;
        try {
          const req = JSON.parse(await readTextFile(`${home()}/.cache/herdr-tasks/run-request.json`));
          const model = await loadTasks(req.folder, { readFile: (p) => readTextFile(p).catch(() => null), home: home(), env: await envOf(null), platform: "linux" });
          const task = model?.tasks.find((t) => t.label === req.label);
          if (!task) { notify({ title: "run-request", body: `No task "${req.label}"`, level: "error" }); continue; }
          const group = task.dependsOn.length > 0, f = model.folder;
          const ts = group ? runner.groupTerminals(f, task.label) : [runner.lastOf(f, task.label)];
          const fn = req.action === "stop" ? () => runner.stop(ts)
            : req.action === "restart" ? (cx) => (group ? runner.restartGroup(f, task, model, cx) : runner.restartTask(f, task, cx))
            : (cx) => (group ? runner.runGroup(f, task, model, cx) : runner.runTask(f, task, cx));
          this.act(cx, fn, req.action === "stop" ? [] : ts.filter(Boolean));
        } catch (e) { notify({ title: "run-request", body: String(e), level: "error" }); }
      }
    });
  }

  // Exit files of this project's last runs: colors the dots, and says when one fails.
  poll(cx) {
    const m = this.model;
    if (!m || m.error || this.polling) return;
    const ts = [...new Set([
      ...m.tasks.map((t) => runner.lastOf(m.folder, t.label)),
      ...m.groups.flatMap((g) => runner.groupTerminals(m.folder, g.label)),
    ].filter((t) => t && paneOf(t)))];
    if (!ts.length) return;
    this.polling = true;
    cx.spawn(async (cx) => {
      try {
        const codes = await Promise.all(ts.map(readExit));
        let changed = false;
        ts.forEach((t, i) => {
          const before = this.codes.has(t) ? this.codes.get(t) : undefined;
          if (before === codes[i]) return;
          changed = true;
          this.codes.set(t, codes[i]);
          // a run we watched end with a failure (not one that had already ended before we looked)
          if (before === null && codes[i] != null && codes[i] !== 0 && codes[i] !== 130) {
            const labels = m.tasks.filter((x) => runner.lastOf(m.folder, x.label) === t).map((x) => x.label);
            notify({ title: `${labels[0] ?? "Task"} failed`, body: `exit code ${codes[i]} · click to see its pane`, level: "error",
              action: { name: "pane.focus", args: { terminal: t } } });
          }
        });
        if (changed) cx.notify();
      } finally { this.polling = false; }
    });
  }

  /** State of one task in the shown project: its last run anywhere, or, given `terminal`,
   *  the run in that terminal (a group's own pane). */
  stateOf(label, terminal) {
    const t = terminal === undefined ? runner.lastOf(this.model.folder, label) : terminal;
    if (!t || !paneOf(t)) return { state: "idle", terminal: null };
    const code = this.codes.has(t) ? this.codes.get(t) : null;
    return { state: taskState({ terminal: t, open: true, code }), terminal: t };
  }

  /** Runs an action, then forgets the old exit codes of the terminals it touches. */
  act(cx, fn, terminalsTouched = []) {
    // forget, rather than mark running: a poll that still finds the old file must not read it as a new failure
    for (const t of terminalsTouched) this.codes.delete(t);
    cx.spawn(async (cx) => { await fn(cx); this.poll(cx); cx.notify(); });
    cx.notify();
  }

  // Reload when the focused folder changes; then keep watching the file.
  follow(cx) {
    const loc = this.pinned ? { cwd: this.pinned, on: null } : location();
    const key = JSON.stringify(loc);
    if (this.where?.key === key) return;
    const where = (this.where = { key, ...loc });
    this.watch?.cancel(); this.watch = null;
    if (!loc.cwd) { this.model = null; return; }
    this.loading = true;
    cx.spawn(async (cx) => {
      await this.load(where);
      if (this.where !== where) return;
      this.loading = false;
      cx.notify();
      if (checking() || !this.model) return;
      // Saving tasks.json reloads the list: a watch here, a gentle poll for other machines
      // (and as a fallback, since Git-ignored folders like .vscode may not be watched).
      const dir = `${this.model.folder}/.vscode`;
      for (let i = 0; this.where === where; i++) {
        if (!where.on && i % 2 === 0) {
          try { this.watch = watchFolder(dir); await Promise.race([this.watch, cx.sleep(4000)]); this.watch.cancel(); }
          catch { await cx.sleep(4000); }
        } else await cx.sleep(4000);
        if (this.where !== where || window()?.visible === false) continue;
        const before = this.model?.text;
        await this.load(where);
        if (this.where === where && this.model?.text !== before) cx.notify();
      }
    });
  }

  async load(where) {
    const read = async (p) => { try { return await readTextFile(p, { on: where.on ?? undefined }); } catch { return null; } };
    // Remember the text so a poll can tell whether anything changed.
    const readKeep = async (p) => { const t = await read(p); if (t != null) this.lastText = t; return t; };
    const env = await envOf(where.on);
    const model = await loadTasks(where.cwd, {
      readFile: readKeep,
      home: home(),
      env,
      platform: where.on ? "linux" : window()?.platform ?? "linux",
    });
    if (this.where !== where) return;
    this.model = model ? { ...model, text: this.lastText } : null;
  }

  render(cx) {
    this.follow(cx);
    const t = theme();
    const m = this.model;
    const q = this.filter.trim().toLowerCase();
    const project = m?.folder?.split("/").pop();

    const header = h_flex().h(42).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
      .child(div().font_semibold().child("Tasks"))
      .child(div().flex_1().min_w(0).truncate().text_right().text_size(12).text_color(t.dim).child(project ? `${project}/.vscode` : ""))
      .child(div().id("vscode-tasks-close").w(20).h(20).flex().items_center().justify_center().rounded(5).flex_none()
        .text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)).cursor_pointer()
        .tooltip("Close (Ctrl+Shift+P → Tasks panel opens it again)")
        .on_click(() => togglePanel(false)).child("×"));

    const message = (text) => div().p(10).text_size(12).text_color(t.dim).child(text);
    const section = (title) => div().px(8).pt(10).pb(4).text_size(11.5).font_semibold().text_color(t.muted).child(title);
    const problems = (task) => task.problems.map((p, i) =>
      div().id(`pr-${task.label}-${i}`).pl(8).text_size(11.5).text_color(t.ansi1).child(p));

    const blocked = (task) => task.problems[0] || (task.inputs.length ? `Asks for input (\${input:${task.inputs[0]}}): not supported yet` : null);
    const groupBlocked = (g) => {
      if (g.problems[0]) return g.problems[0];
      const bad = g.children.map((c) => m.tasks.find((x) => x.label === c)).find((x) => x && blocked(x));
      return bad ? `${bad.label}: ${blocked(bad)}` : (g.children.length ? null : "Nothing to run");
    };
    const dot = (state, size = 7) => div().size(size).rounded(size).flex_none().bg(t[STATE_COLOR[state]] ?? t.dim)
      .when(state === "running", (el) => el.loop("opacity", { from: 0.35, to: 1, period: 1400 }));
    const iconButton = (id, icon, tip, onClick, disabled = false) =>
      div().id(id).size(22).flex_none().flex().items_center().justify_center().rounded(5)
        .text_color(disabled ? t.dim : t.muted).tooltip(tip)
        .when(!disabled, (el) => el.cursor_pointer().hover((s) => s.bg(t.raised).text_color(t.foreground))
          .on_click((_e, cx) => { cx.stop_propagation(); onClick(cx); }))
        .child(svg(`mods/vscode-tasks/${icon}.svg`).size(12));
    // Clicking a name shows its pane (that's the one time focus moves).
    const jump = (terminal) => (_e, _cx) => { if (terminal) run("pane.focus", { terminal }); };
    const tip = (label, st) => (st.terminal ? `${STATE_TEXT[st.state]} · click to show its pane` : STATE_TEXT[st.state]);

    const groupRow = (g) => {
      const own = runner.groupRun(m.folder, g.label);
      const kids = g.children.map((c) => ({ label: c, ...this.stateOf(c, own[c] ?? null) }));
      const state = groupState(kids.map((k) => k.state));
      const ts = runner.groupTerminals(m.folder, g.label).filter((x) => paneOf(x));
      const first = kids.find((k) => k.terminal)?.terminal;
      const why = groupBlocked(g);
      const folder = m.folder, model = m;
      return v_flex().id(`g-${g.label}`).flex_none()
        .child(h_flex().h(28).pl(8).pr(4).gap(8).items_center().rounded(7).hover((s) => s.bg(t.hover))
          .child(dot(state))
          .child(div().id(`gl-${g.label}`).flex_1().min_w(0).truncate().font_medium().tooltip(tip(g.label, { state, terminal: first }))
            .when(Boolean(first), (el) => el.cursor_pointer().on_click(jump(first))).child(g.label))
          .child(div().px(6).rounded(5).bg(t.raised).text_size(11).text_color(t.muted).child(String(g.children.length)))
          .when(state === "running", (el) => el
            .child(iconButton(`gs-${g.label}`, "stop", "Stop all (Ctrl+C in each pane)", (cx) => this.act(cx, () => runner.stop(ts))))
            .child(iconButton(`gr-${g.label}`, "restart", "Restart all in the same panes", (cx) => this.act(cx, (cx) => runner.restartGroup(folder, g, model, cx), ts))))
          .when(state !== "running", (el) => el
            .child(iconButton(`gp-${g.label}`, "play", why || `Run "${g.label}"`, (cx) => this.act(cx, (cx) => runner.runGroup(folder, g, model, cx), ts), Boolean(why)))))
        .children(kids.map((k) => h_flex().id(`gc-${g.label}-${k.label}`).h(24).pl(26).pr(4).gap(8).items_center().rounded(7)
          .hover((s) => s.bg(t.hover)).tooltip(tip(k.label, k))
          .when(Boolean(k.terminal), (el) => el.cursor_pointer().on_click(jump(k.terminal)))
          .child(dot(k.state, 6))
          .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(t.muted).child(k.label))
          .when(k.state === "running", (el) => el.child(iconButton(`gcs-${g.label}-${k.label}`, "stop", "Stop (Ctrl+C)", (cx) => this.act(cx, () => runner.stop([k.terminal])))))))
        .children(problems(g));
    };

    const taskRow = (task) => {
      const st = this.stateOf(task.label);
      const why = blocked(task);
      const folder = m.folder;
      return v_flex().id(`t-${task.label}`).flex_none()
        .child(h_flex().h(28).pl(8).pr(4).gap(8).items_center().rounded(7).hover((s) => s.bg(t.hover))
          .child(dot(st.state))
          .child(div().id(`tl-${task.label}`).flex_1().min_w(0).truncate().tooltip(tip(task.label, st))
            .when(Boolean(st.terminal), (el) => el.cursor_pointer().on_click(jump(st.terminal))).child(task.label))
          .when(st.state === "running", (el) => el
            .child(iconButton(`ts-${task.label}`, "stop", "Stop (Ctrl+C)", (cx) => this.act(cx, () => runner.stop([st.terminal]))))
            .child(iconButton(`tr-${task.label}`, "restart", "Restart in the same pane", (cx) => this.act(cx, (cx) => runner.restartTask(folder, task, cx), [st.terminal]))))
          .when(st.state !== "running", (el) => el
            .child(iconButton(`tp-${task.label}`, "play", why || `Run "${task.label}"`, (cx) => this.act(cx, (cx) => runner.runTask(folder, task, cx), st.terminal ? [st.terminal] : []), Boolean(why)))))
        .when(Boolean(task.detail), (el) => el.child(div().pl(23).pr(8).pb(2).truncate().text_size(11.5).text_color(t.dim).child(task.detail)))
        .children(problems(task));
    };

    let body;
    if (!this.where?.cwd) body = [message("No folder: focus a terminal in a project.")];
    else if (!m) body = [message(this.loading ? "Looking for tasks.json…" : `No .vscode/tasks.json in ${this.where.cwd.replace(home(), "~")} or any folder above it.`)];
    else if (m.error) body = [message(m.error), message(m.path.replace(home(), "~"))];
    else {
      const groups = m.groups.filter((g) => matches(g, q));
      const singles = m.singles.filter((s) => matches(s, q));
      body = [
        ...(groups.length ? [section("Groups"), ...groups.map(groupRow)] : []),
        ...(singles.length ? [section("Tasks"), ...singles.map(taskRow)] : []),
      ];
      if (!body.length) body = [message(q ? `No task matches "${this.filter.trim()}".` : "tasks.json has no tasks.")];
    }

    return v_flex().id("vscode-tasks").size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(13)
      .rounded(10).bg(t.background).border_1().border_color(t.border)
      .child(header)
      .when(Boolean(m && !m.error), (el) => el.child(
        h_flex().h(30).flex_none().mx(8).mt(8).px(10).items_center().rounded(7).border_1().border_color(t.border)
          .child(Input.new(this.input).flex_1().h_full().text_size(12.5).text_color(t.foreground))))
      .child(v_flex().id("vscode-tasks-list").flex_1().min_h(0).overflow_y_scrollbar().p(6).children(body));
  }
}
