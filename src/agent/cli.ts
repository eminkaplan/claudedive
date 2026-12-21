#!/usr/bin/env node
// claudedive agent CLI. Two backends:
//   default  — Claude Code (your subscription, no API key). Claude Code is the brain + loop; claudedive
//              supplies the computer-use tools, the policy, and the permission layer from this project.
//   --api    — claudedive's own enforced loop via the Anthropic SDK (needs ANTHROPIC_API_KEY).
// Usage: node src/agent/cli.ts [--api] [--print] "<task>"
import { argv, stderr, exit } from "node:process";
import { runViaClaudeCode } from "./claude-code-runner.ts";

function parse(args: string[]) {
  const flags = new Set<string>();
  const rest: string[] = [];
  for (const a of args) {
    if (a === "--api" || a === "--print" || a === "--headless") flags.add(a);
    else rest.push(a);
  }
  return { flags, task: rest.join(" ").trim() };
}

async function main() {
  const { flags, task } = parse(argv.slice(2));
  if (!task) {
    stderr.write('usage: node src/agent/cli.ts [--api] [--print] "<task>"\n');
    stderr.write("  default: run through Claude Code with your subscription (no API key)\n");
    stderr.write("  --api:   use claudedive's own loop via the Anthropic SDK (needs ANTHROPIC_API_KEY)\n");
    stderr.write("  --print: headless (read-only safe; actions that need confirmation are skipped)\n");
    exit(2);
  }

  if (flags.has("--api")) {
    const { runSdkCli } = await import("./sdk-cli.ts");
    exit(await runSdkCli(task));
  }

  const code = await runViaClaudeCode({ task, print: flags.has("--print") || flags.has("--headless") });
  exit(code);
}

main().catch((e) => { stderr.write(`\x1b[31mfatal: ${e?.message ?? e}\x1b[0m\n`); exit(1); });
