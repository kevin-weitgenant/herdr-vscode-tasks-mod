// status.js: which terminal last ran each task, and the color of its dot. Pure: no Herdr calls.

/** Where the last run of a task is remembered (single run or as part of a group). */
export const lastKey = (folder, label) => `last:${folder}\u0000${label}`;

/** One task's state from what is known about its last terminal:
 *  { terminal, open: its pane still exists, code: exit file's code or null }.
 *  - "idle":     never run here, or its pane was closed
 *  - "running":  pane open, no exit code yet
 *  - "done":     exited 0
 *  - "stopped":  exited 130 (■ / Ctrl+C)
 *  - "failed":   any other code */
export function taskState(run) {
  if (!run || !run.terminal || !run.open) return "idle";
  if (run.code == null) return "running";
  if (run.code === 0) return "done";
  if (run.code === 130) return "stopped";
  return "failed";
}

/** A group's state from its tasks': running beats failed beats done; all idle/stopped = idle. */
export function groupState(states) {
  if (states.includes("running")) return "running";
  if (states.includes("failed")) return "failed";
  if (states.length && states.every((s) => s === "done")) return "done";
  if (states.includes("stopped")) return "stopped";
  return "idle";
}

/** Theme color names for each state (theme() keys). */
export const STATE_COLOR = { idle: "dim", running: "ansi3", done: "ansi2", stopped: "dim", failed: "ansi1" };
export const STATE_TEXT = { idle: "Not running", running: "Running", done: "Finished", stopped: "Stopped", failed: "Failed" };
