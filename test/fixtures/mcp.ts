// Runs the real MCP server (src/server.ts) against the fake helper and talks to it as an MCP client would.
import { mkdtempSync, existsSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));

export interface Session {
  call: (tool: string, args?: Record<string, unknown>) => Promise<{ text: string; isError: boolean; images: number }>;
  script: (code: string, timeout_ms?: number) => Promise<string>;
  sent: () => { cmd: string; args: any }[];      // every command that reached the helper
  acted: (cmd: string) => any[];                 // args of each call of one command
  asked: string[];                               // approval questions shown to the human
  dir: string;
}

export interface Opts {
  env?: Record<string, string>;
  human?: "accept" | "decline" | "none";         // "none": the client can't ask anyone
}

export async function withServer(opts: Opts, fn: (s: Session) => Promise<void>) {
  const dir = mkdtempSync(path.join(tmpdir(), "claudedive-test-"));
  const log = path.join(dir, "helper.jsonl");
  const human = opts.human ?? "none";
  const client = new Client({ name: "test", version: "0" }, { capabilities: human === "none" ? {} : { elicitation: {} } });
  const asked: string[] = [];
  if (human !== "none") {
    client.setRequestHandler(ElicitRequestSchema, async (req) => {
      asked.push(String(req.params.message));
      return human === "accept" ? { action: "accept" as const, content: {} } : { action: "decline" as const };
    });
  }
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: [path.join(HERE, "..", "..", "src", "server.ts")],
    env: {
      ...process.env as Record<string, string>, CLAUDEDIVE_OBSERVE_ONLY: "", CLAUDEDIVE_CONTROL_PIPE: "",
      CLAUDEDIVE_HELPER: path.join(HERE, "fake-helper.mjs"), FAKE_HELPER_LOG: log, ...opts.env,
    },
    stderr: "ignore",
  }));
  const sent = () => existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
  const call: Session["call"] = async (tool, args = {}) => {
    const r: any = await client.callTool({ name: tool, arguments: args });
    return {
      text: r.content.filter((c: any) => c.type === "text").map((c: any) => c.text).join("\n"),
      isError: !!r.isError, images: r.content.filter((c: any) => c.type === "image").length,
    };
  };
  try {
    await fn({
      call, sent, asked, dir,
      script: async (code, timeout_ms) => (await call("run_script", { code, ...(timeout_ms ? { timeout_ms } : {}) })).text,
      acted: (cmd) => sent().filter((s) => s.cmd === cmd).map((s) => s.args),
    });
  } finally {
    await client.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}
