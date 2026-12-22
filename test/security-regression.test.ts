// Regression tests for the bypasses found in the December 2026 security review. Each drives the real MCP server
// and checks what reached the (fake) helper, i.e. what would have happened on the desktop.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";
import { withServer } from "./fixtures/mcp.ts";

const OBSERVE = { CLAUDEDIVE_OBSERVE_ONLY: "1" };

// ---- 1. secrets inside run_script ----

test("a secret typed from run_script needs a human, like the direct tool", async () => {
  await withServer({}, async (s) => {
    await s.script(`await ui.type_text({window:1, text:"hunter2", allow_sensitive:true})`);
    await s.script(`await ui.set_value({window:1, element:1, value:"hunter2", allow_sensitive:true})`);
    await s.call("type_text", { window: 1, text: "hunter2", allow_sensitive: true });
    assert.deepEqual(s.acted("type_text"), []);
    assert.deepEqual(s.acted("set_value"), []);
  });
});

test("a human's yes lets the secret through; a no does not", async () => {
  await withServer({ human: "accept" }, async (s) => {
    await s.script(`await ui.type_text({window:1, text:"hunter2", allow_sensitive:true})`);
    assert.equal(s.acted("type_text").length, 1);
    assert.equal(s.asked.length, 1);
    assert.ok(!s.asked[0].includes("hunter2"), "the prompt must not print the secret");
  });
  await withServer({ human: "decline" }, async (s) => {
    await s.script(`await ui.type_text({window:1, text:"hunter2", allow_sensitive:true})`);
    assert.equal(s.asked.length, 1);
    assert.deepEqual(s.acted("type_text"), []);
  });
});

// ---- 2. observe-only ----

const EVASIONS: Record<string, string> = {
  "plain call": `await ui.click({window:1, element:1})`,
  "computed member": `await ui["click"]({window:1, element:1})`,
  "alias": `const u = ui; await u.click({window:1, element:1})`,
  "destructuring": `const { click } = ui; await click({window:1, element:1})`,
  "hidden behind reads": `await ui.list_windows(); await ui["cl"+"ick"]({window:1, element:1})`,
  "every function on ui": `for (const f of Object.values(ui)) { try { await f({window:1, element:1, key:"a", text:"a", app:"calc", ms:1}) } catch {} }`,
};
const MUTATING = ["launch_app", "click", "type_text", "press_key", "set_value", "scroll", "drag", "secondary_action", "move", "activate_window"];

for (const [name, code] of Object.entries(EVASIONS)) {
  test(`observe-only: nothing touches the desktop (${name})`, async () => {
    await withServer({ env: OBSERVE, human: "accept" }, async (s) => {
      await s.script(code);
      assert.deepEqual(s.sent().filter((c) => MUTATING.includes(c.cmd)), []);
      assert.deepEqual(s.asked, [], "observe-only refuses; it does not ask");
    });
  });
}

test("observe-only holds in the server for direct tools too (no hook involved)", async () => {
  await withServer({ env: OBSERVE }, async (s) => {
    const r = await s.call("click", { window: 1, element: 1 });
    assert.ok(r.isError);
    assert.match(r.text, /observe-only/);
    assert.deepEqual(s.acted("click"), []);
    assert.match((await s.call("get_window_state", { window: 1 })).text, /button "OK"/);
  });
});

// ---- 3. sandbox escape ----

const ESCAPES: Record<string, string> = {
  "ui function": `return (await ui.click.constructor("return process")()).pid`,
  "write": `return write.constructor("return process")().pid`,
  "promise from the host": `return (await sleep(1).constructor.constructor("return process")()).pid`,
  "error from the host": `try { await ui.click({get window() { throw 1 }}) } catch (e) {} try { await ui.nope() } catch (e) { return (await e.constructor.constructor("return process")()).pid }`,
};
for (const [name, code] of Object.entries(ESCAPES)) {
  test(`run_script cannot reach the host process (${name})`, async () => {
    await withServer({}, async (s) => assert.doesNotMatch(await s.script(code), /^\d+$/m));
  });
}

test("run_script sees no host globals", async () => {
  await withServer({}, async (s) => {
    const out = await s.script(`return (await Promise.all([ui.click, write, sleep, show, console.log].map((f) =>
      f.constructor("return [typeof process, typeof require, typeof fetch, typeof WebAssembly].join()")()))).join()`);
    assert.match(out, /undefined/);
    assert.doesNotMatch(out, /object|function/, out);
  });
});

test("run_script cannot start a program on the host", async () => {
  await withServer({ env: OBSERVE }, async (s) => {
    const canary = path.join(s.dir, "canary.txt");
    await s.script(`write.constructor("return process")().getBuiltinModule("node:fs").writeFileSync(${JSON.stringify(canary)}, "x")`);
    assert.equal(existsSync(canary), false);
  });
});

// ---- 4. shells through launch_app ----

const GATED: [string, string?][] = [
  ["powershell.exe", "-c calc"], ["powershell"], ["PowerShell.EXE"], ["cmd", "/c calc"], ["C:/Windows/System32/cmd.exe"],
  ['"C:\\Windows\\System32\\cmd.exe"'], ["cmd.exe."], ["pwsh"], ["wt"], ["wscript", "x.vbs"], ["mshta", "http://x"], ["rundll32", "x,y"],
  ["python3.12", "-c 1"], ["node", "-e 1"], ["wsl"], ["C:\\Users\\Public\\run.bat"], ["\\\\host\\share\\a.exe"], ["ms-msdt:/id"],
  ["%COMSPEC%"], ["chrome", '--gpu-launcher="cmd /c calc"'], ["explorer", "C:\\x\\run.bat"],
  ["C:\\Program Files\\..\\Users\\Public\\x.exe"], ["C:\\Users\\hp\\Downloads\\setup.exe"],
];

test("launch_app: shells, interpreters and unknown executables need a human", async () => {
  await withServer({}, async (s) => {
    const launched: string[] = [];
    for (const [app, args] of GATED) {
      await s.call("launch_app", { app, ...(args ? { args } : {}) });
      await s.script(`await ui.launch_app(${JSON.stringify({ app, args })})`);
    }
    for (const a of s.acted("launch_app")) launched.push(`${a.app} ${a.args ?? ""}`);
    assert.deepEqual(launched, []);
  });
});

test("launch_app: ordinary apps and links still just open", async () => {
  await withServer({}, async (s) => {
    const ok: [string, string?][] = [["calc"], ["notepad"], ["chrome", "https://example.com"], ["https://example.com"], ["ms-settings:about"],
      ["C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"], ["shell:AppsFolder\\Microsoft.WindowsCalculator_8wekyb3d8bbwe!App"]];
    for (const [app, args] of ok) {
      const r = await s.call("launch_app", { app, ...(args ? { args } : {}) });
      assert.equal(r.isError, false, `${app}: ${r.text}`);
    }
    assert.equal(s.acted("launch_app").length, ok.length);
  });
});
