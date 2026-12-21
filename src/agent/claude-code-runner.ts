// Run claudedive through the installed Claude Code CLI — no API key, uses the user's logged-in subscription.
// This is the "run our own program" path, analogous to how Skydive uses the ChatGPT desktop app:
// Claude Code is the brain and the loop; claudedive supplies the MCP tools (.mcp.json), the policy (SKILL.md),
// and the permission layer (.claude/settings.json + guard hook), all of which load from the project directory.
import { spawn, execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { SYSTEM_PROMPT } from "./system-prompt.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

// Resolve the claude executable without a shell (avoids quoting/injection with the task text).
function findClaude(): string {
  if (process.env.CLAUDEDIVE_CLAUDE_BIN) return process.env.CLAUDEDIVE_CLAUDE_BIN;
  const finder = process.platform === "win32" ? "where" : "which";
  try {
    const out = execFileSync(finder, ["claude"], { encoding: "utf8" }).split(/\r?\n/).find((l) => l.trim());
    if (out) return out.trim();
  } catch { /* fall through */ }
  return "claude";
}

export interface CcRunOptions {
  task: string;
  print?: boolean;        // headless (read-only safe): mutating tools can't be confirmed, so they are denied
  model?: string;         // alias (opus/sonnet/…) or full id; default "opus"
  extraArgs?: string[];
}

// Spawns Claude Code, wired as the claudedive agent, inheriting the terminal so confirmations
// appear in Claude Code's own UI. Resolves with the child's exit code.
export function runViaClaudeCode(opts: CcRunOptions): Promise<number> {
  const claude = findClaude();
  const args = ["--append-system-prompt", SYSTEM_PROMPT, "--model", opts.model ?? "opus"];
  if (opts.print) {
    // Headless: observation auto-approves via settings; anything that would prompt is denied (no human to ask).
    args.push("-p", "--output-format", "text", "--permission-mode", "default", "--permission-prompts", "none");
  }
  args.push(...(opts.extraArgs ?? []), opts.task);

  const child = spawn(claude, args, { cwd: ROOT, stdio: "inherit" });
  return new Promise((resolve, reject) => {
    child.on("error", (e: NodeJS.ErrnoException) => {
      if (e.code === "ENOENT") reject(new Error("`claude` (Claude Code CLI) not found on PATH. Install it, or set CLAUDEDIVE_CLAUDE_BIN."));
      else reject(e);
    });
    child.on("exit", (code) => resolve(code ?? 0));
  });
}
