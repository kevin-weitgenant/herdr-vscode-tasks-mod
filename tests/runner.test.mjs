import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { loadTasks } from "../mods/vscode-tasks/tasks.js";
import { taskScript, taskArgv, rerunLine } from "../mods/vscode-tasks/runner.js";

const here = fileURLToPath(new URL(".", import.meta.url)).replace(/\/$/, "");
const home = mkdtempSync(`${tmpdir()}/vt-home-`);
const m = await loadTasks(`${here}/demo`, { readFile: (p) => readFile(p, "utf8").catch(() => null), home, env: { USER: "u" }, platform: "linux" });
const T = (l) => m.tasks.find((t) => t.label === l);
let n = 0;
const runTask = (label) => {
  const id = `t${++n}`;
  const [cmd, ...args] = taskArgv(T(label));
  const r = spawnSync(cmd, args, { cwd: "/", env: { ...process.env, HOME: home, HC_TERMINAL_ID: id }, encoding: "utf8" });
  const file = `${home}/.cache/herdr-tasks/${id}.json`;
  return { out: r.stdout, code: existsSync(file) ? JSON.parse(readFileSync(file, "utf8")).code : null };
};

test("runs in its folder and records exit code 0", () => {
  const r = runTask("Env and cwd");
  assert.match(r.out, new RegExp(`cwd=${here}/demo/api greeting=hello from options.env`));
  assert.match(r.out, /▶ Env and cwd/);
  assert.equal(r.code, 0);
});
test("a failing task records its code", () => assert.equal(runTask("Fails with code 1").code, 1));
test("linux override and process args", () => {
  assert.match(runTask("OS override").out, /linux override ran/);
  assert.match(runTask("Command with args").out, /first arg\|second arg with spaces/);
});
test("cd guards every part of a compound command", () => {
  const t = { ...T("Quick finish"), cwd: "/no/such/folder" };
  const r = spawnSync("bash", ["-c", taskScript(t)], { env: { ...process.env, HOME: home, HC_TERMINAL_ID: "tx" }, encoding: "utf8" });
  assert.doesNotMatch(r.stdout, /working/);
  assert.equal(JSON.parse(readFileSync(`${home}/.cache/herdr-tasks/tx.json`, "utf8")).code, 1);
});
test("Ctrl+C stops the command and records 130", async () => {
  const [cmd, ...args] = taskArgv(T("Web server"));
  const p = spawn(cmd, args, { env: { ...process.env, HOME: home, HC_TERMINAL_ID: "tc" }, detached: true });
  await new Promise((r) => setTimeout(r, 500));
  process.kill(-p.pid, "SIGINT");            // like Ctrl+C: the whole foreground group
  let timer;
  await Promise.race([
    new Promise((r) => p.on("exit", r)),
    new Promise((_, no) => { timer = setTimeout(() => { try { process.kill(-p.pid, "SIGKILL"); } catch {} no(new Error("did not stop on Ctrl+C")); }, 4000); }),
  ]).finally(() => clearTimeout(timer));
  assert.equal(JSON.parse(readFileSync(`${home}/.cache/herdr-tasks/tc.json`, "utf8")).code, 130);
});
test("rerun line is one quoted bash -c", () => {
  const line = rerunLine(T("Echo variables"));
  const r = spawnSync("bash", ["-c", line], { env: { ...process.env, HOME: home, HC_TERMINAL_ID: "tr" }, encoding: "utf8" });
  assert.match(r.stdout, /name=demo/);
});

import { arrangement } from "../mods/vscode-tasks/runner.js";
test("pane arrangement by count", () => {
  assert.deepEqual(arrangement(1), []);
  assert.deepEqual(arrangement(2), [{ from: 0, direction: "right" }]);
  assert.deepEqual(arrangement(3), [{ from: 0, direction: "right" }, { from: 1, direction: "down" }]);
  assert.deepEqual(arrangement(4), [{ from: 0, direction: "right" }, { from: 0, direction: "down" }, { from: 1, direction: "down" }]);
  assert.deepEqual(arrangement(5).map((s) => s.direction), ["right", "right", "down", "down"]);
});
