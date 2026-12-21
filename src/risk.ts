// Shared risk classification for claudedive tool calls.
// Maps a (tool, args) pair to a confirmation tier from references/security-design.md §2.
// Pure and dependency-free so the Claude Code guard hook can inline the same logic.

export type Tier = "A" | "B" | "C" | "D";
export type Decision = "allow" | "ask" | "deny";

export interface Risk {
  tier: Tier;
  decision: Decision;
  reason: string;
}

// Observation only — never changes state. Auto-approved.
const READ_ONLY = new Set([
  "list_windows", "list_apps", "get_window_state", "screenshot", "focused",
]);

// Changes focus/foreground but nothing persistent. Low risk, auto-approved.
const BENIGN = new Set(["activate_window", "wait", "move"]);

// Synthesized UI actions that mutate state. Default to a human confirmation.
const MUTATING = new Set([
  "click", "type_text", "press_key", "set_value", "scroll", "drag", "secondary_action", "launch_app",
]);

const strip = (name: string) => name.replace(/^mcp__[^_]+(?:[^_]*)*__/, "").replace(/^.*__/, "");

// Read-only ui.* calls a run_script may contain without needing confirmation.
const SCRIPT_READONLY = /\bui\.(list_windows|list_apps|get_window_state|screenshot|focused|wait|activate_window|move)\s*\(/g;
const SCRIPT_ANY_UI = /\bui\.(\w+)\s*\(/g;

export function classify(toolName: string, args: Record<string, unknown> = {}): Risk {
  const tool = strip(toolName);

  if (READ_ONLY.has(tool) || BENIGN.has(tool)) {
    return { tier: "D", decision: "allow", reason: "read-only / no persistent effect" };
  }

  // Password entry is hand-off (Tier A); the helper also refuses it. Deny unless explicitly allowed.
  if ((tool === "type_text" || tool === "set_value") && !args.allow_sensitive) {
    // Not necessarily a password field, but if it is, the helper rejects it; keep as a normal mutating ask.
  }
  if ((tool === "type_text" || tool === "set_value") && args.allow_sensitive) {
    return { tier: "A", decision: "ask", reason: "typing a secret into a field (Tier A); confirm the user approved this exact field" };
  }

  if (tool === "run_script") {
    const code = String(args.code ?? "");
    const all = code.match(SCRIPT_ANY_UI) ?? [];
    const ro = code.match(SCRIPT_READONLY) ?? [];
    if (all.length > 0 && all.length === ro.length) {
      return { tier: "D", decision: "allow", reason: "run_script uses only read-only ui.* calls" };
    }
    return { tier: "B", decision: "ask", reason: "run_script can drive the UI (mutating ui.* calls); review the code before approving" };
  }

  if (tool === "launch_app") {
    return { tier: "C", decision: "ask", reason: "launching an app (Tier C)" };
  }

  if (MUTATING.has(tool)) {
    return { tier: "B", decision: "ask", reason: `synthesized UI action "${tool}" changes state; confirm the target and effect (Tier B)` };
  }

  // Unknown tool: be conservative.
  return { tier: "B", decision: "ask", reason: `unrecognized tool "${tool}"; confirm before running` };
}
