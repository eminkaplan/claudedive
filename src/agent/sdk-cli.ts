// SDK backend: claudedive's own enforced loop, driven by the Anthropic SDK (needs ANTHROPIC_API_KEY).
// The default backend is Claude Code (no key) — see claude-code-runner.ts; this path is for API-key users.
import { createInterface } from "node:readline/promises";
import { stdin, stdout, stderr, env, exit } from "node:process";
import { HelperClient } from "../helper-client.ts";
import { makeAnthropicBrain } from "./anthropic-brain.ts";
import { observeOnly } from "../risk.ts";
import { runAgent, type AgentEvent, type ConfirmRequest } from "./loop.ts";

const dim = (s: string) => `\x1b[2m${s}\x1b[0m`;
const bold = (s: string) => `\x1b[1m${s}\x1b[0m`;
const yellow = (s: string) => `\x1b[33m${s}\x1b[0m`;
const green = (s: string) => `\x1b[32m${s}\x1b[0m`;
const red = (s: string) => `\x1b[31m${s}\x1b[0m`;

function reporter(e: AgentEvent) {
  switch (e.type) {
    case "assistant_text": if (e.text.trim()) stderr.write(dim(`  ${e.text.trim()}\n`)); break;
    case "tool_call": stderr.write(`${bold("→")} ${e.tool} ${dim(JSON.stringify(e.input))}\n`); break;
    case "tool_result": stderr.write(`  ${e.ok ? green("✓") : red("✗")} ${dim(e.preview)}\n`); break;
    case "denied": stderr.write(`  ${red("✗ declined")} ${e.tool}\n`); break;
    case "done": stderr.write(`\n${e.blocked ? yellow("■ blocked") : green("■ done")}: ${e.summary}\n`); break;
    case "stopped": stderr.write(`\n${yellow("■ stopped")}: ${e.reason}\n`); break;
  }
}

export async function runSdkCli(task: string): Promise<number> {
  if (!env.ANTHROPIC_API_KEY && !env.ANTHROPIC_AUTH_TOKEN) {
    stderr.write(red("--api needs ANTHROPIC_API_KEY (or ANTHROPIC_AUTH_TOKEN).\n"));
    stderr.write("Omit --api to run through Claude Code with your subscription (no key needed).\n");
    return 1;
  }

  const helper = new HelperClient();
  const brain = makeAnthropicBrain();
  const rl = createInterface({ input: stdin, output: stdout });

  helper.onStopped = () => { stderr.write(yellow("\n■ stopped (Esc twice)\n")); helper.close(); exit(130); };

  const confirmer = async (req: ConfirmRequest): Promise<boolean> => {
    stderr.write(`\n${yellow("? confirm")} ${bold(req.tool)} ${dim(req.detail)}\n  ${req.reason}\n`);
    const answer = (await rl.question("  proceed? [y/N] ")).trim().toLowerCase();
    return answer === "y" || answer === "yes";
  };

  stderr.write(dim(`task: ${task}\n\n`));
  try {
    const result = await runAgent({ brain, helper, task, confirmer, onEvent: reporter, observeOnly: observeOnly() });
    stdout.write(result.summary + "\n");
    return result.blocked ? 1 : 0;
  } finally {
    rl.close();
    helper.close();
  }
}
