// Stands in for the Claude Code CLI in the app's tests: speaks its stream-json protocol and starts the real MCP server
// from the --mcp-config it was given. A user message is a JSON list of tool calls: [["press_key", {…}], …].
import { createInterface } from "node:readline";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const config = JSON.parse(process.argv[process.argv.indexOf("--mcp-config") + 1]).mcpServers["claudedive-ui"];
const env = Object.fromEntries(Object.entries(config.env).map(([k, v]) => [k, v.replace(/\$\{(\w+):-\}/g, (_, n) => process.env[n] ?? "")]));
const client = new Client({ name: "fake-claude", version: "1" });
await client.connect(new StdioClientTransport({ command: config.command, args: config.args, env: { ...process.env, ...env } }));

const out = (m) => process.stdout.write(JSON.stringify(m) + "\n");
let interrupted = false, abort = null;

async function turn(calls) {
  interrupted = false;
  const results = [];
  for (const [name, input] of calls) {
    if (interrupted) break;
    out({ type: "assistant", message: { content: [{ type: "tool_use", name: `mcp__claudedive-ui__${name}`, input }] } });
    abort = new AbortController();
    try { results.push((await client.callTool({ name, arguments: input }, undefined, { signal: abort.signal })).content.map((c) => c.text).join("\n")); }
    catch (e) { results.push(`failed: ${e.message}`); }
  }
  if (interrupted) out({ type: "result", subtype: "error_during_execution", is_error: true });
  else out({ type: "result", subtype: "success", result: results.join("\n") });
}

createInterface({ input: process.stdin }).on("line", (line) => {
  const m = JSON.parse(line);
  if (m.type === "user") turn(JSON.parse(m.message.content));
  else if (m.request?.subtype === "interrupt" && process.env.FAKE_CLAUDE_DEAF !== "1") { interrupted = true; abort?.abort(); }
}).on("close", () => process.exit(0));
