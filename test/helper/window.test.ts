// The real helper against a real window (test/helper/TestWindow.cs). Run with: npm run test:helper
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { HelperClient } from "../../src/helper-client.ts";

const EXE = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "out", "test", "TestWindow.exe");
const TITLE = `claudedive test ${process.pid}`;
const helper = new HelperClient();
let app: ChildProcess;
let win = 0;

const read = async () =>
  (await helper.call("get_window_state", { window: win, mode: "full", include_screenshot: "false" })).accessibility.tree as string;
const index = async (what: RegExp) => {
  const tree = await read();
  const line = tree.split("\n").find((l) => what.test(l));
  assert.ok(line, `no element matches ${what}\n${tree}`);
  return Number(/\d+/.exec(line)![0]);
};
// The person at this PC may be using the mouse; input that gave way to them is simply tried again.
async function act(cmd: string, args: Record<string, unknown> = {}) {
  for (let i = 0; ; i++) {
    try { return await helper.call(cmd, { window: win, ...args }); }
    catch (e: any) { if (i >= 5 || !/user (took|is using)/.test(e.message)) throw e; }
  }
}

before(async () => {
  app = spawn(EXE, [TITLE]);
  for (let i = 0; i < 50 && !win; i++) {
    win = (await helper.call("list_windows", { filter: TITLE }))[0]?.id ?? 0;
    if (!win) await new Promise((r) => setTimeout(r, 200));
  }
  assert.ok(win, "the test window did not open");
});
after(() => { app?.kill(); helper.close(); });

test("the tree lists the controls, and a second read is a diff", async () => {
  const full = await read();
  for (const s of ["Name", "Secret", "Agree", "Add", "count 0"]) assert.ok(full.includes(s), `missing ${s}\n${full}`);
  await act("secondary_action", { element: await index(/Add/), action: "invoke" });
  const st = await helper.call("get_window_state", { window: win, include_screenshot: "false" });
  assert.equal(st.accessibility.mode, "diff", JSON.stringify(st.accessibility));
  assert.match(st.accessibility.tree, /count 1/);
  assert.doesNotMatch(st.accessibility.tree, /Agree/);
});

test("set_value and toggle", async () => {
  await act("set_value", { element: await index(/"Name"/), value: "Şule ğüİı" });
  await act("secondary_action", { element: await index(/Agree/), action: "toggle" });
  assert.match(await read(), /Şule ğüİı/);
});

test("click by index, and input_target names the window", async () => {
  const count = Number(/count (\d+)/.exec(await read())![1]);
  await act("click", { element: await index(/Add/) });
  assert.match(await read(), new RegExp(`count ${count + 1}`));
  const t = await helper.call("input_target", { window: win });
  assert.equal(t.window, win);
  assert.match(t.app, /TestWindow/);
  assert.equal(t.stopped, false);
});

test("our own mouse input doesn't count as the user's", async () => {
  const add = await index(/Add/);
  await act("click", { element: add });
  const t = Date.now();
  await helper.call("click", { window: win, element: add });
  assert.ok(Date.now() - t < 1400, `the second click waited ${Date.now() - t} ms`);
});

test("typing: paste and keys", async () => {
  const note = await index(/"Note"/);
  await act("type_text", { element: note, text: "yapıştır: ığüşöç", mode: "paste" });
  await act("type_text", { text: " tuş: ığ", mode: "keys" });
  assert.match(await read(), /yapıştır: ığüşöç tuş: ığ/);
});

test("a password field takes no text without approval, letter by letter included", async () => {
  const secret = await index(/"Secret"/);
  await assert.rejects(act("type_text", { element: secret, text: "hunter2" }), /password field/);
  await assert.rejects(act("set_value", { element: secret, value: "hunter2" }), /password field/);
  await act("secondary_action", { element: secret, action: "focus" });
  await assert.rejects(act("press_key", { key: "a" }), /password field/);
  await act("press_key", { key: "Home" });
  assert.match(await read(), /typed 0/);
  await act("type_text", { element: secret, text: "abc", allow_sensitive: true });
  assert.match(await read(), /typed 3/);
});

test("click holds modifiers only", async () => {
  await assert.rejects(act("click", { element: await index(/Add/), key: "win+r" }), /modifiers/);
});

test("stop ends typing midway and refuses input until resume; reading still works", async () => {
  const note = await index(/"Note"/);
  await act("set_value", { element: note, value: "" });
  const typing = act("type_text", { element: note, text: "x".repeat(400), mode: "keys", char_delay_ms: 20 });
  setTimeout(() => helper.stop(), 1500);
  await assert.rejects(typing, /stopped by the user/);
  await assert.rejects(act("press_key", { key: "Tab" }), /stopped by the user/);
  assert.equal((await helper.call("input_target", { window: win })).stopped, true);
  assert.doesNotMatch(await read(), /x{400}/);
  await helper.call("resume");
  await act("press_key", { key: "Tab" });
});

test("synthetic double Esc doesn't stop", async () => {
  await act("press_key", { key: "Escape" });
  await act("press_key", { key: "Escape" });
  assert.equal((await helper.call("input_target", { window: win })).stopped, false);
});

test("claudedive's own window is off limits", async () => {
  process.env.CLAUDEDIVE_APP_PID = String(app.pid);
  const guarded = new HelperClient();
  try {
    await guarded.call("get_window_state", { window: win, include_screenshot: "false" });
    await assert.rejects(guarded.call("press_key", { window: win, key: "Tab" }), /own window/);
    await assert.rejects(guarded.call("secondary_action", { window: win, element: 1, action: "invoke" }), /own window/);
  } finally { guarded.close(); delete process.env.CLAUDEDIVE_APP_PID; }
});
