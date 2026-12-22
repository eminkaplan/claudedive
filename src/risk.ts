// What claudedive may do on its own, what needs a human, and what is refused — control-first.
// Ordinary UI control (launch apps, click, type, draw, navigate) runs without friction: that is the job. This layer
// decides on facts it can check: which command, its arguments, and which window receives the input. It never reads
// script source. src/guard.ts applies it in front of every helper call, whether the call came from an MCP tool, from
// ui.* inside run_script, or from the SDK loop. Judgment about destructive or sensitive actions the policy can't
// recognize (deleting data, payments, sending messages) lives in the model's instructions (SKILL.md, system prompts).
import { isShell, launchProblem, type Link } from "./launch-policy.ts";

export type Tier = "A" | "B" | "C" | "D";
export type Decision = "allow" | "ask" | "deny";

export interface Risk {
  tier: Tier;
  decision: Decision;
  reason: string;
  remember?: string; // approving once covers later calls with the same key (this server process only)
}

// The window that will receive the input, as reported by the helper.
export interface Target { window?: number; title?: string; app?: string; class?: string; stopped?: boolean }

export interface Opts {
  observeOnly?: boolean; // look but don't touch: everything that changes the desktop is refused
  target?: Target;
  link?: Link | null;    // launch_app of a .lnk: where it points
}

const READ_ONLY = new Set(["list_windows", "list_apps", "get_window_state", "wait_for_change", "events", "screenshot", "focused", "wait"]);
const BENIGN = new Set(["activate_window", "move"]); // no lasting effect, but they do touch the desktop
const INPUT = new Set(["click", "type_text", "press_key", "set_value", "scroll", "drag", "secondary_action"]);

export const COMMANDS = [...READ_ONLY, ...BENIGN, ...INPUT, "launch_app"];
export const isInput = (cmd: string) => INPUT.has(cmd) || BENIGN.has(cmd);

// The host's look-but-don't-touch switch.
export const observeOnly = () => /^(1|true|yes)$/i.test((process.env.CLAUDEDIVE_OBSERVE_ONLY ?? "").trim());

export const strip = (name: string) => name.replace(/^.*__/, "");

const TERMINAL_CLASS = /^(ConsoleWindowClass|CASCADIA_HOSTING_WINDOW_CLASS|mintty|VirtualConsoleClass|PuTTY|Alacritty|org\.wezfurlong\.wezterm)$/i;
const LAUNCHERS = /^(explorer|searchhost|searchapp|startmenuexperiencehost)\.exe$/i;

const isTerminal = (t: Target) => TERMINAL_CLASS.test(t.class ?? "") || isShell(t.app ?? "");
const isRunDialog = (t: Target) => t.class === "#32770" && /^explorer\.exe$/i.test(t.app ?? "");

// win+r (Run) and win+x (the menu with Terminal in it) lead straight to a command line.
function opensCommandLine(key: string): boolean {
  const parts = key.toLowerCase().split("+").map((k) => k.trim());
  return parts.some((k) => /^(l?win|windows|super(_l)?|meta|cmd)$/.test(k)) && parts.some((k) => k === "r" || k === "x");
}

export function classify(toolName: string, args: Record<string, unknown> = {}, opts: Opts = {}): Risk {
  const tool = strip(toolName);

  if (READ_ONLY.has(tool)) return { tier: "D", decision: "allow", reason: "read-only" };
  // The script itself touches nothing; each ui.* call it makes is classified on its own.
  if (tool === "run_script") return { tier: "D", decision: "allow", reason: "code mode: every ui.* call is checked by the server" };

  if (opts.observeOnly) return { tier: "D", decision: "deny", reason: `observe-only run: "${tool}" would touch the desktop` };

  // Typing a secret always goes to a human, every single time.
  if (args.allow_sensitive) return { tier: "A", decision: "ask", reason: "type a secret into a field" };

  if (tool === "launch_app") {
    const problem = launchProblem(String(args.app ?? ""), String(args.args ?? ""), opts.link);
    if (!problem) return { tier: "C", decision: "allow", reason: "opens an app" };
    return { tier: "B", decision: "ask", reason: `launch a program: ${problem}`, remember: `launch:${args.app}\n${args.args ?? ""}` };
  }

  if (opensCommandLine(String(args.key ?? "")))
    return { tier: "B", decision: "ask", reason: "open the Run dialog or the power-user menu" };

  if (INPUT.has(tool) && tool !== "scroll" && opts.target) {
    const t = opts.target;
    if (isTerminal(t))
      return { tier: "B", decision: "ask", reason: "use a terminal, which can run any command", remember: `terminal:${t.window}` };
    if (isRunDialog(t)) return { tier: "B", decision: "ask", reason: "use the Run dialog or a system prompt" };
    const text = String(args.text ?? args.value ?? "").trim();
    if (text && LAUNCHERS.test(t.app ?? "") && isShell(text.split(/\s/)[0]))
      return { tier: "B", decision: "ask", reason: "start a shell from Explorer or Start" };
  }

  if (INPUT.has(tool) || BENIGN.has(tool)) return { tier: "C", decision: "allow", reason: `UI control: "${tool}"` };

  return { tier: "B", decision: "deny", reason: `unknown command "${tool}"` };
}
