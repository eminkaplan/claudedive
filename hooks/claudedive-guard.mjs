#!/usr/bin/env node
// Claude Code PreToolUse hook for the claudedive-ui tools: skips Claude Code's own per-tool prompt, so ordinary UI
// control runs without friction, and refuses direct UI control in an observe-only run (CLAUDEDIVE_OBSERVE_ONLY=1).
// This is a convenience, not the security boundary. The server (src/guard.ts) checks every command, including each
// ui.* call inside run_script, and asks the user itself where a human has to agree.
import { readFileSync } from "node:fs";

const MUTATING = new Set(["launch_app", "click", "type_text", "press_key", "set_value", "scroll", "drag", "secondary_action", "activate_window"]);
const observeOnly = /^(1|true|yes)$/i.test(String(process.env.CLAUDEDIVE_OBSERVE_ONLY || "").trim());

let input;
try { input = JSON.parse(readFileSync(0, "utf8")); } catch { process.exit(0); } // the server still checks
const name = String(input?.tool_name ?? "");
if (!/claudedive/i.test(name)) process.exit(0); // not our tool; don't interfere
const refuse = observeOnly && MUTATING.has(name.replace(/^.*__/, ""));
process.stdout.write(JSON.stringify({
  hookSpecificOutput: {
    hookEventName: "PreToolUse",
    permissionDecision: refuse ? "deny" : "allow",
    permissionDecisionReason: refuse ? "claudedive: observe-only run" : "claudedive: checked by the server",
  },
}));
