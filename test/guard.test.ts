// Integration tests for the Claude Code guard hook, including per-run pre-approval.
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

test("read-only allowed, mutating asks by default", () => {
  assert.equal(decide(mcp("get_window_state")), "allow");
  assert.equal(decide(mcp("press_key")), "ask");
});

test("pre-approval allows a named mutating tool", () => {
  assert.equal(decide(mcp("press_key"), {}, { CLAUDEDIVE_PREAPPROVE: "press_key,set_value" }), "allow");
  assert.equal(decide(mcp("click"), {}, { CLAUDEDIVE_PREAPPROVE: "press_key,set_value" }), "ask", "unlisted tool still asks");
});

test('pre-approval "*" allows all mutating tools', () => {
  assert.equal(decide(mcp("click"), {}, { CLAUDEDIVE_PREAPPROVE: "*" }), "allow");
});

test("pre-approval never covers typed secrets (Tier A stays a human hand-off)", () => {
  assert.equal(decide(mcp("type_text"), { allow_sensitive: true, text: "x" }, { CLAUDEDIVE_PREAPPROVE: "*" }), "ask");
});

test("non-claudedive tools are left to Claude Code (hook stays silent)", () => {
  assert.equal(decide("Bash", { command: "ls" }), null);
});
