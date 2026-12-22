// Risk classification for claudedive tool calls — control-first.
// claudedive exists to operate the PC, so normal UI control (launch apps, click, type, draw, navigate) runs
// without friction. The deterministic layer blocks only what it can reliably recognize as sensitive: typing a
// secret into a password field. Judgment about genuinely destructive or sensitive actions (deleting important
// data, payments, sending messages on the user's behalf, system/security settings) lives in the model's policy
// (SKILL.md / the agent system prompt), because a tool name alone can't tell a safe click from a dangerous one.
// Pure and dependency-free so the Claude Code guard hook can inline the same logic.

export type Tier = "A" | "B" | "C" | "D";
export type Decision = "allow" | "ask" | "deny";

export interface Risk {
  tier: Tier;
  decision: Decision;
  reason: string;
}

export interface Opts {
  // Observe-only: a run where the agent may look but not act. Every state-changing tool is withheld.
  observeOnly?: boolean;
}

// Observation — never changes state.
const READ_ONLY = new Set(["list_windows", "list_apps", "get_window_state", "wait_for_change", "events", "screenshot", "focused"]);
const BENIGN = new Set(["activate_window", "wait", "move"]);
// The point of the tool: direct UI control. Allowed by default.
const CONTROL = new Set(["launch_app", "click", "type_text", "press_key", "set_value", "scroll", "drag", "secondary_action"]);

const strip = (name: string) => name.replace(/^mcp__[^_]+(?:[^_]*)*__/, "").replace(/^.*__/, "");

const SCRIPT_READONLY = /\bui\.(list_windows|list_apps|get_window_state|wait_for_change|events|screenshot|focused|wait|activate_window|move)\s*\(/g;
const SCRIPT_ANY_UI = /\bui\.(\w+)\s*\(/g;

function scriptIsReadOnly(code: string): boolean {
  const all = code.match(SCRIPT_ANY_UI) ?? [];
  const ro = code.match(SCRIPT_READONLY) ?? [];
  return all.length > 0 && all.length === ro.length;
}

export function classify(toolName: string, args: Record<string, unknown> = {}, opts: Opts = {}): Risk {
  const tool = strip(toolName);

  if (READ_ONLY.has(tool) || BENIGN.has(tool)) {
    return { tier: "D", decision: "allow", reason: "read-only / no persistent effect" };
  }

  // Typing a secret always hands off to a human, in every mode.
  if ((tool === "type_text" || tool === "set_value") && args.allow_sensitive) {
    return { tier: "A", decision: "ask", reason: "typing a secret into a field (Tier A); a human must enter this" };
  }

  if (tool === "run_script") {
    if (scriptIsReadOnly(String(args.code ?? ""))) {
      return { tier: "D", decision: "allow", reason: "run_script uses only read-only ui.* calls" };
    }
    if (opts.observeOnly) return { tier: "D", decision: "ask", reason: "observe-only run: run_script would change the UI" };
    return { tier: "C", decision: "allow", reason: "code mode: UI control" };
  }

  if (CONTROL.has(tool)) {
    if (opts.observeOnly) return { tier: "D", decision: "ask", reason: `observe-only run: "${tool}" would change the UI` };
    return { tier: "C", decision: "allow", reason: `UI control: "${tool}" (the agent's purpose)` };
  }

  // Unknown tool: be conservative.
  return { tier: "B", decision: "ask", reason: `unrecognized tool "${tool}"; confirm before running` };
}
