// Headless unit tests for the control-first risk classifier. Run: node --test
import { test } from "node:test";
import assert from "node:assert/strict";
import { classify } from "../src/risk.ts";

const mcp = (t: string) => `mcp__claudedive-ui__${t}`;
const CONTROL = ["launch_app", "click", "type_text", "press_key", "set_value", "scroll", "drag", "secondary_action"];

test("observation is auto-approved", () => {
  for (const t of ["list_windows", "list_apps", "get_window_state", "wait_for_change", "events", "screenshot", "focused", "activate_window"]) {
    assert.equal(classify(mcp(t)).decision, "allow", t);
  }
});

test("UI control runs without asking (the tool's purpose)", () => {
  for (const t of CONTROL) assert.equal(classify(mcp(t)).decision, "allow", t);
});

test("launching an app is allowed", () => {
  assert.equal(classify(mcp("launch_app"), { app: "mspaint" }).decision, "allow");
});

test("observe-only withholds every state-changing tool", () => {
  for (const t of CONTROL) assert.equal(classify(mcp(t), {}, { observeOnly: true }).decision, "ask", t);
});

test("typing a secret always hands off to a human (Tier A), even in control mode", () => {
  const r = classify(mcp("type_text"), { text: "x", allow_sensitive: true });
  assert.equal(r.tier, "A");
  assert.equal(r.decision, "ask");
  assert.equal(classify(mcp("set_value"), { value: "x", allow_sensitive: true }).decision, "ask");
});

test("run_script runs as UI control; observe-only withholds a mutating script", () => {
  const ro = "const w = await ui.list_windows(); await ui.get_window_state({window:w[0].id}); return w";
  const mut = "await ui.click({window:1,element:2}); await ui.get_window_state({window:1})";
  assert.equal(classify(mcp("run_script"), { code: ro }).decision, "allow");
  assert.equal(classify(mcp("run_script"), { code: mut }).decision, "allow");
  assert.equal(classify(mcp("run_script"), { code: ro }, { observeOnly: true }).decision, "allow", "read-only script still allowed");
  assert.equal(classify(mcp("run_script"), { code: mut }, { observeOnly: true }).decision, "ask");
  const waits = "await ui.wait_for_change({window:1, until_text:\"Kaydet\"}); return await ui.events({since:0})";
  assert.equal(classify(mcp("run_script"), { code: waits }, { observeOnly: true }).decision, "allow", "waiting/events are observation");
});

test("unknown tool asks", () => {
  assert.equal(classify(mcp("teleport")).decision, "ask");
});

test("bare tool names (no mcp prefix) classify too", () => {
  assert.equal(classify("get_window_state").decision, "allow");
  assert.equal(classify("click").decision, "allow");
});
