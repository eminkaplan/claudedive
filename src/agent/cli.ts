// claudedive standalone agent CLI: `node src/agent/cli.ts "<task>"`
// Observes and drives the desktop with Claude; prompts you to confirm state-changing actions.
import { createInterface } from "node:readline/promises";
import { stdin, stdout, stderr, argv, env, exit } from "node:process";
import { HelperClient } from "../helper-client.ts";
import { makeAnthropicBrain } from "./anthropic-brain.ts";
import { runAgent, type AgentEvent, type ConfirmRequest } from "./loop.ts";

const dim = (s: string) => `\x1b[2m${s}\x1b[0m`;
const bold = (s: string) => `\x1b[1m${s}\x1b[0m`;
const yellow = (s: string) => `\x1b[33m${s}\x1b[0m`;
const green = (s: string) => `\x1b[32m${s}\x1b[0m`;
const red = (s: string) => `\x1b[31m${s}\x1b[0m`;

function hasCredentials(): boolean {
  return Boolean(env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN);
}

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

async function main() {
  const task = argv.slice(2).join(" ").trim();
  if (!task) { stderr.write('usage: node src/agent/cli.ts "<task>"\n'); exit(2); }

  if (!hasCredentials()) {
    stderr.write(red("No Anthropic credentials found.\n"));
    stderr.write("Set ANTHROPIC_API_KEY, or run `ant auth login`, then retry.\n");
    exit(1);
  }

  const helper = new HelperClient();
  const brain = makeAnthropicBrain();
  const rl = createInterface({ input: stdin, output: stdout });

  const confirmer = async (req: ConfirmRequest): Promise<boolean> => {
    stderr.write(`\n${yellow("? confirm")} ${bold(req.tool)} ${dim(JSON.stringify(req.input))}\n  ${req.reason}\n`);
    const answer = (await rl.question("  proceed? [y/N] ")).trim().toLowerCase();
    return answer === "y" || answer === "yes";
  };

  stderr.write(dim(`task: ${task}\n\n`));
  try {
    const result = await runAgent({ brain, helper, task, confirmer, onEvent: reporter });
    stdout.write(result.summary + "\n");
    exit(result.blocked ? 1 : 0);
  } finally {
    rl.close();
    helper.close();
  }
}

main().catch((e) => { stderr.write(red(`fatal: ${e?.stack ?? e}\n`)); exit(1); });
