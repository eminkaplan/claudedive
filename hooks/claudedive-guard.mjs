#!/usr/bin/env node
// Claude Code PreToolUse hook for claudedive-ui tools.
// Observation is auto-approved; UI actions that change state ask for human confirmation.
// This is a backstop: Claude Code's own permission system and the SKILL.md policy are the primary gates.
// The classification mirrors src/risk.ts (kept inline so the hook has no imports and fails open on error).
import { readFileSync } from "node:fs";

const READ_ONLY = new Set(["list_windows", "list_apps", "get_window_state", "screenshot", "focused"]);
const BENIGN = new Set(["activate_window", "wait", "move"]);
const MUTATING = new Set(["click", "type_text", "press_key", "set_value", "scroll", "drag", "secondary_action", "launch_app"]);
const SCRIPT_READONLY = /\bui\.(list_windows|list_apps|get_window_state|screenshot|focused|wait|activate_window|move)\s*\(/g;
const SCRIPT_ANY_UI = /\bui\.(\w+)\s*\(/g;
const strip = (name) => String(name).replace(/^.*__/, "");

// Per-run pre-approval (Tier C): the operator explicitly authorized some actions for this run.
// CLAUDEDIVE_PREAPPROVE="*" pre-approves all mutating actions; or a comma list of tool base names.
// Never covers the Tier A secret case below — typing passwords always hands off to a human.
function preapproved(tool) {
  const v = (process.env.CLAUDEDIVE_PREAPPROVE || "").trim();
  if (!v) return false;
  if (v === "*" || v.toLowerCase() === "all") return true;
  return v.split(/[,\s]+/).map((s) => s.trim()).includes(tool);
}

function classify(toolName, args = {}) {
  const tool = strip(toolName);
  if (READ_ONLY.has(tool) || BENIGN.has(tool)) return { decision: "allow", reason: "read-only / no persistent effect" };
  if ((tool === "type_text" || tool === "set_value") && args.allow_sensitive)
    return { decision: "ask", reason: "typing a secret into a field (Tier A); confirm the user approved this exact field" };
  if (preapproved(tool)) return { decision: "allow", reason: `pre-approved for this run (CLAUDEDIVE_PREAPPROVE)` };
  if (tool === "run_script") {
    const code = String(args.code ?? "");
    const all = code.match(SCRIPT_ANY_UI) ?? [];
    const ro = code.match(SCRIPT_READONLY) ?? [];
    if (all.length > 0 && all.length === ro.length) return { decision: "allow", reason: "run_script uses only read-only ui.* calls" };
    return { decision: "ask", reason: "run_script can drive the UI; review the code before approving" };
  }
  if (tool === "launch_app") return { decision: "ask", reason: "launching an app (Tier C)" };
  if (MUTATING.has(tool)) return { decision: "ask", reason: `UI action "${tool}" changes state; confirm the target and effect (Tier B)` };
  return { decision: "ask", reason: `unrecognized tool "${tool}"; confirm before running` };
}

function main() {
  let input;
  try { input = JSON.parse(readFileSync(0, "utf8")); } catch { process.exit(0); } // fail open: defer to Claude Code defaults
  const tool = input?.tool_name ?? "";
  if (!/claudedive/i.test(tool)) process.exit(0); // not our tool; don't interfere
  const { decision, reason } = classify(tool, input?.tool_input ?? {});
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: decision,
      permissionDecisionReason: `claudedive: ${reason}`,
    },
  }));
  process.exit(0);
}

main();
