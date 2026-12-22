#!/usr/bin/env node
// Claude Code PreToolUse hook for claudedive-ui tools — control-first.
// claudedive operates the PC, so normal UI control runs without prompting; only typing a secret hands off to a
// human. Set CLAUDEDIVE_OBSERVE_ONLY=1 for a look-but-don't-touch run. Mirrors src/risk.ts; inlined and no
// imports so the hook fails open on error (deferring to Claude Code's own permission defaults).
import { readFileSync } from "node:fs";

const READ_ONLY = new Set(["list_windows", "list_apps", "get_window_state", "wait_for_change", "events", "screenshot", "focused"]);
const BENIGN = new Set(["activate_window", "wait", "move"]);
const CONTROL = new Set(["launch_app", "click", "type_text", "press_key", "set_value", "scroll", "drag", "secondary_action"]);
const SCRIPT_READONLY = /\bui\.(list_windows|list_apps|get_window_state|wait_for_change|events|screenshot|focused|wait|activate_window|move)\s*\(/g;
const SCRIPT_ANY_UI = /\bui\.(\w+)\s*\(/g;
const strip = (name) => String(name).replace(/^.*__/, "");
const observeOnly = () => /^(1|true|yes)$/i.test(String(process.env.CLAUDEDIVE_OBSERVE_ONLY || "").trim());

function scriptIsReadOnly(code) {
  const all = code.match(SCRIPT_ANY_UI) ?? [];
  const ro = code.match(SCRIPT_READONLY) ?? [];
  return all.length > 0 && all.length === ro.length;
}

function classify(toolName, args = {}) {
  const tool = strip(toolName);
  if (READ_ONLY.has(tool) || BENIGN.has(tool)) return { decision: "allow", reason: "read-only / no persistent effect" };
  if ((tool === "type_text" || tool === "set_value") && args.allow_sensitive)
    return { decision: "ask", reason: "typing a secret into a field (Tier A); a human must enter this" };
  if (tool === "run_script") {
    if (scriptIsReadOnly(String(args.code ?? ""))) return { decision: "allow", reason: "run_script uses only read-only ui.* calls" };
    if (observeOnly()) return { decision: "ask", reason: "observe-only run: run_script would change the UI" };
    return { decision: "allow", reason: "code mode: UI control" };
  }
  if (CONTROL.has(tool)) {
    if (observeOnly()) return { decision: "ask", reason: `observe-only run: "${tool}" would change the UI` };
    return { decision: "allow", reason: `UI control: "${tool}"` };
  }
  return { decision: "ask", reason: `unrecognized tool "${tool}"; confirm before running` };
}

function main() {
  let input;
  try { input = JSON.parse(readFileSync(0, "utf8")); } catch { process.exit(0); } // fail open
  const tool = input?.tool_name ?? "";
  if (!/claudedive/i.test(tool)) process.exit(0); // not our tool; don't interfere
  const { decision, reason } = classify(tool, input?.tool_input ?? {});
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: decision, permissionDecisionReason: `claudedive: ${reason}` },
  }));
  process.exit(0);
}

main();
