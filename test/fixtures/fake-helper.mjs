// Stands in for claudedive-helper.exe: speaks the same JSON-lines protocol and records every command it receives,
// so a test can assert what did (and did not) reach the desktop.
import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";

const LOG = process.env.FAKE_HELPER_LOG;
const APP = process.env.FAKE_HELPER_APP || "notepad.exe"; // app that owns every window
let stopped = process.env.FAKE_HELPER_STOPPED === "1";     // the user pressed Esc twice
const win = (id) => ({ id, title: "Fake", app: APP, class: "Fake", x: 0, y: 0, width: 100, height: 100 });

const answers = {
  events: () => ({ events: [], latest: 0 }),
  list_windows: () => [win(1)],
  get_window_state: (a) => ({ window: win(a.window), accessibility: { elements: 1, mode: "full", tree: '[1] button "OK"' } }),
  screenshot: () => ({ id: "s1", width: 10, height: 10, scale: 1, data: "QUJD", mime: "image/jpeg" }),
  launch_app: () => ({ started: true, pid: 1, new_windows: [win(7)] }),
  input_target: (a) => ({ window: a.window ?? 1, title: "Fake", app: APP, class: "Fake", stopped }),
  resolve_link: () => ({ target: process.env.FAKE_LINK_TARGET ?? "", args: process.env.FAKE_LINK_ARGS ?? "" }),
  resume: () => { stopped = false; return "ok"; },
};

createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, cmd, args } = JSON.parse(line);
  if (LOG) appendFileSync(LOG, JSON.stringify({ cmd, args }) + "\n");
  const result = answers[cmd] ? answers[cmd](args ?? {}) : "ok";
  process.stdout.write(JSON.stringify({ id, ok: true, result }) + "\n");
});
