import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { parseJsonc, loadTasks, readTasks, plan, shQuote, commandLine, parentDir } from "../mods/vscode-tasks/tasks.js";

const here = fileURLToPath(new URL(".", import.meta.url)).replace(/\/$/, "");
const read = (p) => readFile(p, "utf8").catch(() => null);
const ctx = { readFile: read, home: "/home/u", env: { USER: "u" }, platform: "linux" };
const demo = await loadTasks(`${here}/demo/web`, ctx); // starts in a subfolder: must walk up
const T = (l) => demo.tasks.find((t) => t.label === l);
const stages = (l) => plan(l, demo).stages.map((s) => s.map((t) => t.label));

test("finds tasks.json from a subfolder, and nothing where there is none", async () => {
  assert.equal(demo.folder, `${here}/demo`);
  assert.equal(await loadTasks("/", ctx), null);
  assert.equal(parentDir("/a/b"), "/a");
  assert.equal(parentDir("/a"), "/");
  assert.equal(parentDir("/"), null);
});

test("comments and trailing commas", () => {
  assert.deepEqual(parseJsonc('// c\n{ "a": [1, 2,], /* x */ "b": "// not a comment", }'), { a: [1, 2], b: "// not a comment" });
  assert.equal(demo.error, null);
  assert.equal(demo.tasks.length, 22);
});

test("broken JSON gives a readable message", async () => {
  const m = await loadTasks(`${here}/broken-json`, ctx);
  assert.match(m.error, /not valid JSON/);
  assert.deepEqual(m.tasks, []);
});

test("variables", () => {
  assert.equal(T("Echo variables").line, `echo folder=${here}/demo name=demo home=/home/u user=u sep=/`);
  assert.equal(T("Env and cwd").cwd, `${here}/demo/api`);
  assert.deepEqual(T("Env and cwd").env, { GREETING: "hello from options.env" });
  assert.equal(T("Quick finish").cwd, `${here}/demo`);
});

test("linux override wins", () => assert.equal(T("OS override").line, "echo linux override ran"));

test("process args are quoted for sh", () => {
  assert.equal(T("Command with args").line, `printf '%s|%s\\n' 'first arg' 'second arg with spaces'`);
  assert.equal(shQuote("it's"), `'it'\\''s'`);
  assert.equal(commandLine({ type: "shell", command: "docker", args: ["run", "-p", "7882:7882/udp"] }), "docker run -p 7882:7882/udp");
});

test("panel, server, default build, inputs", () => {
  assert.equal(T("Fails with code 1").panel, "dedicated");
  assert.equal(T("Web server").panel, "new");
  assert.equal(T("Echo variables").panel, "shared");
  assert.equal(T("Web server").isBackground, true);
  assert.equal(demo.defaultBuild, "Build (default)");
  assert.deepEqual(T("Ask for a name").inputs, ["who", "mode"]);
  assert.equal(demo.inputs.length, 2);
});

test("groups: parallel, sequence, nested", () => {
  assert.deepEqual(stages("Group of 2"), [["Web server", "API server"]]);
  assert.deepEqual(stages("Run All Services"), [["Web server", "API server", "Docs server (crashes)"]]);
  assert.deepEqual(stages("Group of 4"), [["Web server", "API server", "Docs server", "Worker"]]); // no dependsOrder = parallel
  assert.deepEqual(stages("Sequence: build, test, package"), [["Step 1 compile"], ["Step 2 test"], ["Step 3 package"]]);
  assert.deepEqual(stages("Group inside a group"), [["Web server", "API server", "Worker"]]);
  assert.deepEqual(demo.groups.map((g) => g.label).length, 6);
  assert.deepEqual(T("Group inside a group").children, ["Web server", "API server", "Worker"]);
});

test("broken cases are reported, not thrown", async () => {
  const m = await loadTasks(`${here}/broken`, ctx);
  const B = (l) => m.tasks.find((t) => t.label === l);
  assert.deepEqual(B("Fine task").problems, []);
  assert.match(B("Missing dependency").problems[0], /missing task: No such task/);
  assert.match(B("Loop A").problems.join(), /Loop A → Loop B → Loop A/);
  assert.match(B("Needs VS Code").problems.join(), /\$\{file\} needs VS Code's editor/);
  assert.deepEqual(plan("Loop A", m).stages, []);          // a loop runs nothing
  assert.deepEqual(plan("Missing dependency", m).stages, [[B("Fine task")]]);
});

test("not an object / no tasks list", () => {
  assert.match(readTasks("[]", { folder: "/x", platform: "linux" }).error, /no "tasks" list/);
});
