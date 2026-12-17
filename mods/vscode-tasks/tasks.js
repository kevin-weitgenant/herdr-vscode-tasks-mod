// tasks.js: find and read .vscode/tasks.json the way VS Code does.
// Plain functions only: no Herdr calls, so it runs inside the mod and under Node tests.
// The caller passes a `readFile(path) -> Promise<string|null>` (Herdr's readTextFile).

// ---------- JSON with comments ----------

/** Blanks out // and /* *\/ comments and trailing commas, keeping every character's
 *  position (newlines stay), then parses. Throws an Error with line:column on bad JSON. */
export function parseJsonc(text) {
  const out = text.split("");
  const n = text.length;
  let i = 0;
  let lastSignificant = -1; // index of the last non-space, non-comment character
  while (i < n) {
    const c = text[i];
    if (c === '"') {
      i++;
      while (i < n && text[i] !== '"') { if (text[i] === "\\") i++; i++; }
      lastSignificant = i; i++;
    } else if (c === "/" && text[i + 1] === "/") {
      while (i < n && text[i] !== "\n") out[i++] = " ";
    } else if (c === "/" && text[i + 1] === "*") {
      out[i++] = " "; out[i++] = " ";
      while (i < n && !(text[i] === "*" && text[i + 1] === "/")) { if (text[i] !== "\n") out[i] = " "; i++; }
      if (i < n) { out[i++] = " "; out[i++] = " "; }
    } else if (c === "}" || c === "]") {
      if (lastSignificant >= 0 && out[lastSignificant] === ",") out[lastSignificant] = " ";
      lastSignificant = i; i++;
    } else {
      if (!/\s/.test(c)) lastSignificant = i;
      i++;
    }
  }
  const clean = out.join("");
  try {
    return JSON.parse(clean);
  } catch (e) {
    const m = /position (\d+)/.exec(String(e.message));
    let where = "";
    if (m) {
      const pos = Number(m[1]);
      const before = clean.slice(0, pos).split("\n");
      where = ` at line ${before.length}, column ${before[before.length - 1].length + 1}`;
    } else if (/end of (JSON )?input|Unexpected end/i.test(String(e.message))) {
      where = " (the file ends too early)";
    }
    throw new Error(`tasks.json is not valid JSON${where}`);
  }
}

// ---------- finding the file ----------

export function parentDir(dir) {
  if (!dir || dir === "/") return null;
  const trimmed = dir.replace(/\/+$/, "");
  const i = trimmed.lastIndexOf("/");
  if (i < 0) return null;
  return i === 0 ? "/" : trimmed.slice(0, i);
}

const join = (a, b) => (a.endsWith("/") ? a + b : `${a}/${b}`);
const basename = (p) => p.replace(/\/+$/, "").split("/").pop() || p;

/** Walks up from `startDir` to the nearest folder holding .vscode/tasks.json.
 *  Returns { folder, path, text } or null. */
export async function findTasksFile(startDir, readFile) {
  for (let dir = startDir; dir; dir = parentDir(dir)) {
    const path = join(dir, ".vscode/tasks.json");
    const text = await readFile(path);
    if (text != null) return { folder: dir.replace(/(.)\/+$/, "$1"), path, text };
  }
  return null;
}

// ---------- variables ----------

// Variables VS Code fills from its editor or extensions: a task using one can't run here.
const EDITOR_ONLY = /^(file|fileBasename|fileBasenameNoExtension|fileDirname|fileDirnameBasename|fileExtname|fileWorkspaceFolder|relativeFile|relativeFileDirname|lineNumber|columnNumber|selectedText|execPath|defaultBuildTask|cwd|extensionInstallFolder|command:.*|config:.*)$/;

/** Fills ${...} in one string. `ctx`: { folder, home, env, platform, inputs? }.
 *  Unknown or editor-only variables are left in place and reported in `problems`. */
export function substitute(str, ctx, problems = new Set()) {
  if (typeof str !== "string") return str;
  return str.replace(/\$\{([^}]+)\}/g, (whole, name) => {
    switch (name) {
      case "workspaceFolder": case "workspaceRoot": return ctx.folder;
      case "workspaceFolderBasename": return basename(ctx.folder);
      case "userHome": return ctx.home;
      case "pathSeparator": case "/": return ctx.platform === "windows" ? "\\" : "/";
    }
    if (name.startsWith("env:")) return (ctx.env || {})[name.slice(4)] ?? "";
    if (name.startsWith("input:")) {
      const id = name.slice(6);
      if (ctx.inputs && id in ctx.inputs) return ctx.inputs[id];
      problems.add(whole);           // asked for when run (step 7)
      return whole;
    }
    problems.add(whole);
    return whole;
  });
}

function substituteDeep(value, ctx, problems) {
  if (typeof value === "string") return substitute(value, ctx, problems);
  if (Array.isArray(value)) return value.map((v) => substituteDeep(v, ctx, problems));
  if (value && typeof value === "object") {
    const o = {};
    for (const [k, v] of Object.entries(value)) o[k] = substituteDeep(v, ctx, problems);
    return o;
  }
  return value;
}

// ---------- OS overrides ----------

const OS_KEY = { linux: "linux", macos: "osx", windows: "windows" };

/** VS Code merges the OS block over the task; `options` (and its env) merge one level deeper. */
export function applyOs(obj, platform) {
  const over = obj && obj[OS_KEY[platform] || "linux"];
  const base = { ...obj };
  delete base.linux; delete base.osx; delete base.windows;
  if (!over || typeof over !== "object") return base;
  const merged = { ...base, ...over };
  if (base.options || over.options) {
    merged.options = { ...(base.options || {}), ...(over.options || {}) };
    if ((base.options && base.options.env) || (over.options && over.options.env))
      merged.options.env = { ...((base.options || {}).env || {}), ...((over.options || {}).env || {}) };
  }
  if (base.presentation || over.presentation) merged.presentation = { ...(base.presentation || {}), ...(over.presentation || {}) };
  return merged;
}

// ---------- command lines ----------

/** Quotes one word for sh: plain words stay as they are, anything else goes in '…'. */
export function shQuote(word) {
  const s = String(word);
  if (s !== "" && /^[A-Za-z0-9_@%+=:,./-]+$/.test(s)) return s;
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

const argValue = (a) => (a && typeof a === "object" ? a.value : a);

/** The one line a shell runs for this task, as VS Code builds it on Linux and macOS:
 *  shell tasks keep the command as written and quote args that need it;
 *  process tasks quote the program and every argument. */
export function commandLine(task) {
  const args = (task.args || []).map(argValue).map((a) => (Array.isArray(a) ? a.join(" ") : a));
  if (task.type === "process") return [task.command, ...args].map(shQuote).join(" ");
  const cmd = Array.isArray(task.command) ? task.command.join(" ") : task.command;
  return [cmd, ...args.map((a) => (/[\s'"]/.test(a) ? shQuote(a) : a))].join(" ");
}

// ---------- reading tasks ----------

const asArray = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);
const depLabel = (d) => (typeof d === "string" ? d : d && (d.task || d.label)) || String(d);

/** Turns one raw task into what the panel and runner need. */
function normalize(raw, root, ctx) {
  const t = applyOs(raw, ctx.platform);
  const problems = new Set();
  const type = t.type || (t.command != null ? "shell" : t.dependsOn ? "group" : "shell");
  let label = t.label || t.taskName;
  let command = t.command;
  let args = t.args;
  let cwd = (t.options && t.options.cwd) ?? (root.options && root.options.cwd);
  if (type === "npm") {
    label = label || `npm: ${t.script}`;
    command = "npm";
    args = ["run", t.script, ...asArray(t.args)];
    if (t.path) cwd = cwd ?? join("${workspaceFolder}", t.path);
  }
  const env = { ...((root.options && root.options.env) || {}), ...((t.options && t.options.env) || {}) };
  const group = typeof t.group === "string" ? { kind: t.group, isDefault: false }
    : t.group && typeof t.group === "object" ? { kind: t.group.kind, isDefault: t.group.isDefault === true } : null;
  const dependsOn = asArray(t.dependsOn).map(depLabel);
  const hasCommand = command != null && command !== "";
  const out = {
    label: label || "(no label)",
    detail: t.detail || null,
    type: hasCommand ? (type === "npm" ? "shell" : type) : "group",
    command: hasCommand ? substituteDeep(command, ctx, problems) : null,
    args: substituteDeep(asArray(args), ctx, problems),
    cwd: cwd != null ? substitute(cwd, ctx, problems) : ctx.folder,
    env: substituteDeep(env, ctx, problems),
    isBackground: t.isBackground === true,
    panel: ((t.presentation || {}).panel) || ((root.presentation || {}).panel) || "shared",
    group,
    hidden: t.hide === true,
    dependsOn,
    dependsOrder: t.dependsOrder === "sequence" ? "sequence" : "parallel",
    problems: [],
  };
  // a relative cwd is relative to the workspace folder
  if (out.cwd && !out.cwd.startsWith("/") && !out.cwd.startsWith("~")) out.cwd = join(ctx.folder, out.cwd);
  if (!["shell", "process", "group"].includes(out.type)) out.problems.push(`task type "${type}" isn't supported`);
  const inputs = [...problems].filter((p) => p.startsWith("${input:"));
  const unknown = [...problems].filter((p) => !p.startsWith("${input:"));
  out.inputs = [...new Set(inputs.map((p) => p.slice(8, -1)))];
  for (const p of unknown) out.problems.push(EDITOR_ONLY.test(p.slice(2, -1)) ? `${p} needs VS Code's editor` : `unknown variable ${p}`);
  if (out.command != null) out.line = commandLine(out);
  return out;
}

/** Reads a tasks.json text. `ctx`: { folder, home, env, platform }.
 *  Returns { tasks, groups, singles, inputs, defaultBuild, error }. Never throws. */
export function readTasks(text, ctx) {
  let root;
  try { root = parseJsonc(text); } catch (e) {
    return { tasks: [], groups: [], singles: [], inputs: [], defaultBuild: null, error: e.message };
  }
  if (!root || typeof root !== "object" || !Array.isArray(root.tasks))
    return { tasks: [], groups: [], singles: [], inputs: [], defaultBuild: null, error: 'tasks.json has no "tasks" list' };
  root = applyOs(root, ctx.platform);
  const tasks = root.tasks.filter((t) => t && typeof t === "object").map((t) => normalize(t, root, ctx));
  const byLabel = new Map(tasks.map((t) => [t.label, t]));
  for (const t of tasks) {
    const missing = t.dependsOn.filter((d) => !byLabel.has(d));
    if (missing.length) t.problems.push(`depends on missing task${missing.length > 1 ? "s" : ""}: ${missing.join(", ")}`);
    const loop = findLoop(t.label, byLabel);
    if (loop) t.problems.push(`depends on itself: ${loop.join(" → ")}`);
  }
  for (const t of tasks) t.children = t.dependsOn.length ? leaves(t.label, byLabel).map((x) => x.label) : [];
  const visible = tasks.filter((t) => !t.hidden);
  const builds = tasks.filter((t) => t.group && t.group.kind === "build");
  return {
    tasks,
    groups: visible.filter((t) => t.dependsOn.length > 0),
    singles: visible.filter((t) => t.dependsOn.length === 0),
    inputs: asArray(root.inputs).filter((i) => i && i.id),
    defaultBuild: (builds.find((t) => t.group.isDefault) || null)?.label ?? null,
    error: null,
  };
}

function findLoop(start, byLabel) {
  const path = [];
  const walk = (label) => {
    if (path.includes(label)) return [...path.slice(path.indexOf(label)), label];
    const t = byLabel.get(label);
    if (!t) return null;
    path.push(label);
    for (const d of t.dependsOn) { const l = walk(d); if (l) return l; }
    path.pop();
    return null;
  };
  const loop = walk(start);
  return loop && loop[0] === start ? loop : null;
}

/** Every task with a command that running `label` starts, nested groups flattened, in order. */
export function leaves(label, byLabel, seen = new Set()) {
  if (seen.has(label)) return [];
  seen.add(label);
  const t = byLabel.get(label);
  if (!t) return [];
  const out = [];
  for (const d of t.dependsOn) out.push(...leaves(d, byLabel, seen));
  if (t.command != null) out.push(t);
  return out.filter((x, i) => out.indexOf(x) === i);
}

/** How running `label` unfolds, as stages: tasks in one stage start together; a stage starts
 *  once the previous one is done (a background task counts as done once started).
 *  Parallel dependencies merge stage by stage; sequence ones follow each other;
 *  a group task's own command runs last, after its dependencies, as in VS Code.
 *  Returns { stages: [[task...]...], problems: [...] }. */
export function plan(label, model) {
  const byLabel = new Map(model.tasks.map((t) => [t.label, t]));
  const root = byLabel.get(label);
  if (!root) return { stages: [], problems: [`no task named "${label}"`] };
  const problems = [];
  const visit = (t, stack) => {
    if (stack.includes(t.label)) return [];
    for (const p of t.problems) if (!problems.includes(`${t.label}: ${p}`)) problems.push(`${t.label}: ${p}`);
    const deps = t.dependsOn.map((d) => byLabel.get(d)).filter(Boolean).map((d) => visit(d, [...stack, t.label]));
    let stages = [];
    if (t.dependsOrder === "sequence") for (const s of deps) stages.push(...s);
    else for (const s of deps) s.forEach((stage, i) => { stages[i] = [...(stages[i] || []), ...stage]; });
    if (t.command != null) stages.push([t]);
    return stages;
  };
  const stages = visit(root, []).map((s) => s.filter((x, i) => s.indexOf(x) === i)).filter((s) => s.length);
  return { stages, problems };
}

/** Finds the nearest tasks.json above `startDir` and reads it. */
export async function loadTasks(startDir, { readFile, home, env, platform }) {
  const found = await findTasksFile(startDir, readFile);
  if (!found) return null;
  const model = readTasks(found.text, { folder: found.folder, home, env, platform });
  return { folder: found.folder, path: found.path, ...model };
}
