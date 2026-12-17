// Prints what the mod would run for a project: node tests/show-tasks.mjs <folder> [task label]
import { readFile } from "node:fs/promises";
import os from "node:os";
import { loadTasks, plan } from "../mods/vscode-tasks/tasks.js";

const dir = process.argv[2] || process.cwd();
const only = process.argv[3];
const read = (p) => readFile(p, "utf8").catch(() => null);
const m = await loadTasks(dir, { readFile: read, home: os.homedir(), env: process.env, platform: "linux" });
if (!m) { console.log(`no .vscode/tasks.json in ${dir} or above`); process.exit(0); }
console.log(`file:    ${m.path}\nfolder:  ${m.folder}`);
if (m.error) { console.log(`ERROR:   ${m.error}`); process.exit(0); }
console.log(`build:   ${m.defaultBuild ?? "(no default build task)"}`);
for (const t of m.tasks) {
  if (only && t.label !== only) continue;
  console.log(`\n${t.dependsOn.length ? "GROUP" : "TASK "} ${t.label}${t.hidden ? " (hidden)" : ""}`);
  if (t.line) console.log(`  runs:  ${t.line}\n  in:    ${t.cwd}${Object.keys(t.env).length ? `\n  env:   ${JSON.stringify(t.env)}` : ""}`);
  if (t.dependsOn.length) {
    const p = plan(t.label, m);
    p.stages.forEach((s, i) => console.log(`  ${p.stages.length > 1 ? `step ${i + 1}` : "starts"}: ${s.map((x) => x.label).join(" + ")}`));
  }
  const extra = [t.isBackground && "server", t.panel !== "shared" && `panel ${t.panel}`, t.inputs.length && `asks: ${t.inputs.join(", ")}`].filter(Boolean);
  if (extra.length) console.log(`  notes: ${extra.join(", ")}`);
  for (const p of t.problems) console.log(`  PROBLEM: ${p}`);
}
