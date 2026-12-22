// Headless unit tests for the control-first risk classifier. Run: node --test
import { test } from "node:test";
import assert from "node:assert/strict";
import { classify } from "../src/risk.ts";
import { launchProblem } from "../src/launch-policy.ts";

const mcp = (t: string) => `mcp__claudedive-ui__${t}`;
const CONTROL = ["launch_app", "click", "type_text", "press_key", "set_value", "scroll", "drag", "secondary_action"];

test("observation is auto-approved", () => {
  for (const t of ["list_windows", "list_apps", "get_window_state", "wait_for_change", "events", "screenshot", "focused", "activate_window"]) {
    assert.equal(classify(mcp(t)).decision, "allow", t);
  }
});

test("UI control runs without asking (the tool's purpose)", () => {
  for (const t of CONTROL) assert.equal(classify(mcp(t), { app: "notepad" }).decision, "allow", t);
});

test("launching an app is allowed", () => {
  assert.equal(classify(mcp("launch_app"), { app: "mspaint" }).decision, "allow");
});

test("observe-only refuses every state-changing tool, whatever a human would say", () => {
  for (const t of [...CONTROL, "activate_window", "move"]) assert.equal(classify(mcp(t), {}, { observeOnly: true }).decision, "deny", t);
});

test("typing a secret always hands off to a human (Tier A), even in control mode", () => {
  const r = classify(mcp("type_text"), { text: "x", allow_sensitive: true });
  assert.equal(r.tier, "A");
  assert.equal(r.decision, "ask");
  assert.equal(classify(mcp("set_value"), { value: "x", allow_sensitive: true }).decision, "ask");
});

test("run_script itself is allowed: its ui.* calls are what gets checked", () => {
  for (const observeOnly of [false, true])
    assert.equal(classify(mcp("run_script"), { code: "await ui.click({window:1,element:2})" }, { observeOnly }).decision, "allow");
});

test("keyboard routes to a command line ask", () => {
  for (const key of ["win+r", "super+R", "Meta+x", "win + r"]) assert.equal(classify("press_key", { key }).decision, "ask", key);
  for (const key of ["ctrl+r", "win+d", "r", "ctrl+x"]) assert.equal(classify("press_key", { key }).decision, "allow", key);
});

test("input into a terminal or the Run dialog asks; the same input elsewhere does not", () => {
  const type = (target: any, text = "hello") => classify("type_text", { text }, { target }).decision;
  assert.equal(type({ window: 1, app: "WindowsTerminal.exe", class: "CASCADIA_HOSTING_WINDOW_CLASS" }), "ask");
  assert.equal(type({ window: 1, app: "cmd.exe", class: "ConsoleWindowClass" }), "ask");
  assert.equal(type({ window: 1, app: "explorer.exe", class: "#32770" }), "ask");
  assert.equal(type({ window: 1, app: "SearchHost.exe", class: "Windows.UI.Core.CoreWindow" }, "powershell\n"), "ask");
  assert.equal(type({ window: 1, app: "SearchHost.exe", class: "Windows.UI.Core.CoreWindow" }, "hesap makinesi"), "allow");
  assert.equal(type({ window: 1, app: "notepad.exe", class: "Notepad" }, "powershell"), "allow");
});

test("launchProblem: apps, pages and documents open; anything that can run commands asks", () => {
  const open: [string, string?][] = [["chrome"], ["notepad.exe"], ["mspaint"], ["calc"], ["https://example.com"], ["ms-settings:display"],
    ["chrome", "--new-window https://example.com"], ["C:\\Users\\me\\Documents\\a.docx"], ["C:\\Program Files\\App\\app.exe"],
    ["shell:AppsFolder\\Microsoft.WindowsCalculator_8wekyb3d8bbwe!App"]];
  const ask: [string, string?][] = [["powershell.exe", "-c calc"], ["pwsh"], ["PowerShell"], ["cmd /c calc"], ["wt"], ["C:\\Windows\\System32\\cmd.exe"],
    ["c:/windows/system32/CMD.EXE"], ["mshta", "https://example.com"], ["rundll32", "x,y"], ["python3.12", "a.py"], ["wscript"], ["\\\\server\\share\\a.exe"],
    ["C:\\Users\\me\\Downloads\\setup.exe"], ["C:\\Users\\me\\a.bat"], ["%COMSPEC%"], ["search-ms:query=x"], ["file:///C:/a.exe"],
    ["chrome", "--gpu-launcher=calc"], ["C:\\Windows\\..\\Users\\me\\x.exe"], ["a.txt:evil.exe"], ["claude", "-p hi"]];
  for (const [a, b] of open) assert.equal(launchProblem(a, b), null, `${a} ${b ?? ""}`);
  for (const [a, b] of ask) assert.ok(launchProblem(a, b), `${a} ${b ?? ""}`);
});

test("unknown commands are refused", () => {
  assert.equal(classify(mcp("teleport")).decision, "deny");
});

test("bare tool names (no mcp prefix) classify too", () => {
  assert.equal(classify("get_window_state").decision, "allow");
  assert.equal(classify("click").decision, "allow");
});
