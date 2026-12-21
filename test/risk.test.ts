// Headless unit tests for the risk classifier. Run: node --test
import { test } from "node:test";
import assert from "node:assert/strict";
import { classify } from "../src/risk.ts";

const mcp = (t: string) => `mcp__claudedive-ui__${t}`;

test("observation is auto-approved", () => {
  for (const t of ["list_windows", "list_apps", "get_window_state", "screenshot", "focused"]) {
    assert.equal(classify(mcp(t)).decision, "allow", t);
  }
});

test("focus-only actions are allowed", () => {
  assert.equal(classify(mcp("activate_window")).decision, "allow");
});

test("mutating UI actions ask", () => {
  for (const t of ["click", "type_text", "press_key", "set_value", "scroll", "drag", "secondary_action"]) {
    assert.equal(classify(mcp(t)).decision, "ask", t);
  }
});

test("launch_app asks (Tier C)", () => {
  const r = classify(mcp("launch_app"), { app: "notepad" });
  assert.equal(r.decision, "ask");
  assert.equal(r.tier, "C");
});

test("typing a secret is Tier A and asks", () => {
  const r = classify(mcp("type_text"), { text: "x", allow_sensitive: true });
  assert.equal(r.tier, "A");
  assert.equal(r.decision, "ask");
});

test("run_script with only read-only ui.* calls is allowed", () => {
  const code = "const w = await ui.list_windows(); await ui.get_window_state({window:w[0].id}); return w";
  assert.equal(classify(mcp("run_script"), { code }).decision, "allow");
});

test("run_script with any mutating ui.* call asks", () => {
  const code = "await ui.click({window:1,element:2}); await ui.get_window_state({window:1})";
  assert.equal(classify(mcp("run_script"), { code }).decision, "ask");
});

test("empty run_script asks (no read-only calls detected)", () => {
  assert.equal(classify(mcp("run_script"), { code: "return 1" }).decision, "ask");
});

test("unknown tool asks", () => {
  assert.equal(classify(mcp("teleport")).decision, "ask");
});

test("bare tool names (no mcp prefix) classify too", () => {
  assert.equal(classify("get_window_state").decision, "allow");
  assert.equal(classify("click").decision, "ask");
});
