// The desktop app's conversation (app/session.cjs) with the real MCP server, a fake CLI and a fake helper.
import { test } from "node:test";
import assert from "node:assert/strict";
import { connect } from "node:net";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const { Session } = createRequire(import.meta.url)("../app/session.cjs");

const SECRET = ["type_text", { window: 1, text: "hunter2", allow_sensitive: true }];

async function withSession(opts: Record<string, unknown>, env: Record<string, string>, body: (s: any) => Promise<void>) {
  const dir = mkdtempSync(path.join(tmpdir(), "claudedive-"));
  const log = path.join(dir, "helper.log");
  const all = { CLAUDEDIVE_CLAUDE_BIN: path.join(here, "fixtures", "fake-claude.mjs"), CLAUDEDIVE_HELPER: path.join(here, "fixtures", "fake-helper.mjs"), FAKE_HELPER_LOG: log, ...env };
  Object.assign(process.env, all);
  const events: any[] = [];
  let wake = () => {};
  const session = new Session({ onEvent: (e: any) => { events.push(e); wake(); }, ...opts });
  try {
    await body({
      session, events,
      say: (...calls: unknown[]) => session.send(JSON.stringify(calls)),
      sent: (cmd: string) => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []).filter((c) => c.cmd === cmd),
      // The next event of this kind that hasn't been waited for yet.
      next: async (kind: string) => {
        const until = Date.now() + 15000;
        while (true) {
          const i = events.findIndex((e) => e.kind === kind && !e.seen);
          if (i >= 0) { events[i].seen = true; return events[i]; }
          assert.ok(Date.now() < until, `no "${kind}" event; got ${JSON.stringify(events)}`);
          await new Promise<void>((r) => { wake = r; setTimeout(r, 200); });
        }
      },
    });
  } finally {
    session.close();
    for (const k of Object.keys(all)) delete process.env[k];
    await new Promise((r) => setTimeout(r, 300)); // let the processes release the log
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

test("several messages in one conversation, on the same process", async () => {
  await withSession({}, {}, async (s) => {
    await s.say(["press_key", { window: 1, key: "Return" }]);
    assert.match((await s.next("done")).text, /ok/);
    const pid = s.session.proc.pid;
    await s.say(["press_key", { window: 1, key: "Tab" }]);
    await s.next("done");
    assert.equal(s.session.proc.pid, pid);
    assert.equal(s.sent("press_key").length, 2);
  });
});

test("approval: allow lets it through; the card and the tool row don't show the secret", async () => {
  await withSession({}, {}, async (s) => {
    await s.say(SECRET);
    const q = await s.next("approve");
    assert.equal(s.sent("type_text").length, 0, "nothing is typed before the answer");
    s.session.answer(q.id, true);
    await s.next("done");
    assert.equal(s.sent("type_text").length, 1);
    assert.ok(!JSON.stringify(s.events.filter((e: any) => e.kind !== "done")).includes("hunter2"));
  });
});

test("approval: deny, and no answer in time, both mean no", async () => {
  await withSession({ approvalMs: 700 }, {}, async (s) => {
    await s.say(SECRET);
    s.session.answer((await s.next("approve")).id, false);
    assert.match((await s.next("done")).text, /declined/);
    await s.say(SECRET);
    await s.next("approve");
    assert.match((await s.next("done")).text, /declined/);
    assert.equal(s.sent("type_text").length, 0);
  });
});

test("Observe refuses without asking", async () => {
  await withSession({ observe: true }, {}, async (s) => {
    await s.say(["click", { window: 1, element: 1 }], SECRET);
    assert.match((await s.next("done")).text, /observe-only/);
    assert.deepEqual([...s.sent("click"), ...s.sent("type_text")], []);
    assert.ok(!s.events.some((e: any) => e.kind === "approve"));
  });
});

test("Stop ends a running script, and the conversation goes on afterwards", async () => {
  await withSession({}, {}, async (s) => {
    await s.say(["run_script", { code: `while (true) { await ui.press_key({window:1, key:"a"}); await sleep(50); }` }]);
    await s.next("tool");
    while (s.sent("press_key").length < 3) await new Promise((r) => setTimeout(r, 50));
    s.session.stop();
    await s.next("stopped");
    await new Promise((r) => setTimeout(r, 200));
    const n = s.sent("press_key").length;
    await new Promise((r) => setTimeout(r, 400));
    assert.equal(s.sent("press_key").length, n, "still pressing keys after Stop");
    await s.say(["press_key", { window: 1, key: "Tab" }]);
    await s.next("done");
    assert.equal(s.sent("press_key").length, n + 1);
    assert.ok(!s.events.some((e: any) => e.kind === "approve"), "a new message is consent enough");
  });
});

test("Stop answers an open question with no", async () => {
  await withSession({}, {}, async (s) => {
    await s.say(SECRET);
    await s.next("approve");
    s.session.stop();
    assert.equal((await s.next("approval-closed")).ok, false);
    await s.next("stopped");
    assert.equal(s.sent("type_text").length, 0);
  });
});

test("Stop ends the process when the CLI doesn't react", async () => {
  await withSession({}, { FAKE_CLAUDE_DEAF: "1" }, async (s) => {
    await s.say(["run_script", { code: `await sleep(60000)` }], ["run_script", { code: `while (true) await sleep(100)` }]);
    await s.next("tool");
    s.session.stop();
    assert.equal((await s.next("end")).stopped, true);
    assert.equal(s.session.alive, false);
  });
});

test("the control pipe takes nobody without the token", async () => {
  await withSession({}, {}, async (s) => {
    await s.session.ready;
    const socket = connect(s.session.server.address());
    socket.on("error", () => {});
    const closed = new Promise((r) => socket.on("close", r));
    socket.write('{"type":"hello","token":"wrong"}\n{"type":"approve","id":1,"tool":"x","reason":"x","detail":"x"}\n');
    await closed;
    assert.ok(!s.events.some((e: any) => e.kind === "approve"));
    await s.say(["press_key", { window: 1, key: "Tab" }]); // and the real one still gets in
    await s.next("done");
  });
});
