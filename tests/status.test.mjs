import { test } from "node:test";
import assert from "node:assert/strict";
import { taskState, groupState } from "../mods/vscode-tasks/status.js";

test("task states", () => {
  assert.equal(taskState(null), "idle");
  assert.equal(taskState({ terminal: "t1", open: false, code: null }), "idle");  // pane closed
  assert.equal(taskState({ terminal: "t1", open: true, code: null }), "running");
  assert.equal(taskState({ terminal: "t1", open: true, code: 0 }), "done");
  assert.equal(taskState({ terminal: "t1", open: true, code: 130 }), "stopped");
  assert.equal(taskState({ terminal: "t1", open: true, code: 1 }), "failed");
});
test("group states", () => {
  assert.equal(groupState(["running", "failed", "done"]), "running");
  assert.equal(groupState(["done", "failed"]), "failed");
  assert.equal(groupState(["done", "done"]), "done");
  assert.equal(groupState(["stopped", "done"]), "stopped");
  assert.equal(groupState(["idle", "idle"]), "idle");
});
