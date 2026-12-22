// Integration tests for the control-first Claude Code guard hook (observe-only, secret hand-off).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const HOOK = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "hooks", "claudedive-guard.mjs");

function decide(toolName: string, toolInput: Record<string, unknown> = {}, env: Record<string, string> = {}): string | null {
  const out = execFileSync(process.execPath, [HOOK], {
    input: JSON.stringify({ tool_name: toolName, tool_input: toolInput }),
    env: { ...process.env, ...env },
    encoding: "utf8",
  }).trim();
  if (!out) return null; // hook stayed silent (not our tool / malformed) -> Claude Code defaults
  return JSON.parse(out).hookSpecificOutput.permissionDecision;
}

const mcp = (t: string) => `mcp__claudedive-ui__${t}`;

test("read-only and UI control are allowed by default", () => {
  assert.equal(decide(mcp("get_window_state")), "allow");
  assert.equal(decide(mcp("press_key")), "allow");
  assert.equal(decide(mcp("launch_app"), { app: "mspaint" }), "allow");
  assert.equal(decide(mcp("drag"), { window: 1, from_x: 0, from_y: 0, to_x: 9, to_y: 9 }), "allow");
});

test("observe-only mode withholds state-changing tools but keeps observation", () => {
  const env = { CLAUDEDIVE_OBSERVE_ONLY: "1" };
  assert.equal(decide(mcp("get_window_state"), {}, env), "allow");
  assert.equal(decide(mcp("wait_for_change"), { window: 1 }, env), "allow");
  assert.equal(decide(mcp("click"), { window: 1 }, env), "deny");
  assert.equal(decide(mcp("launch_app"), { app: "mspaint" }, env), "deny");
});

test("the hook leaves the approval question to the server, which asks for every ui.* call too", () => {
  assert.equal(decide(mcp("type_text"), { allow_sensitive: true, text: "x" }), "allow");
  assert.equal(decide(mcp("run_script"), { code: "await ui.click({})" }), "allow");
});

test("non-claudedive tools are left to Claude Code (hook stays silent)", () => {
  assert.equal(decide("Bash", { command: "ls" }), null);
});
