// End-to-end check through the MCP protocol: tools listed, read-only observation of a Chrome window, code mode.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const client = new Client({ name: "smoke", version: "0" });
await client.connect(new StdioClientTransport({ command: process.execPath, args: ["src/server.ts"] }));

const show = (r: any) => r.content.map((c: any) => (c.type === "text" ? c.text : `[image ${c.mimeType} ${Math.round(c.data.length * 0.75 / 1024)} KB]`)).join("\n");

const tools = await client.listTools();
console.log("tools:", tools.tools.map((t) => t.name).join(", "));

const wins = await client.callTool({ name: "list_windows", arguments: { filter: "chrome" } });
console.log(show(wins));
const id = Number(/window (\d+)/.exec((wins.content as any)[0].text)?.[1]);

const t0 = Date.now();
const st = await client.callTool({ name: "get_window_state", arguments: { window: id, max_nodes: 40 } });
console.log(`\n--- get_window_state (${Date.now() - t0} ms)\n` + show(st));

const t1 = Date.now();
const st2 = await client.callTool({ name: "get_window_state", arguments: { window: id, include_screenshot: false } });
console.log(`\n--- second call, diff (${Date.now() - t1} ms)\n` + show(st2));

const q = await client.callTool({ name: "get_window_state", arguments: { window: id, include_screenshot: false, query: "adres" } });
console.log("\n--- query 'adres'\n" + show(q));

const sc = await client.callTool({ name: "run_script", arguments: { code: `
  const w = (await ui.list_windows({ filter: "chrome" }))[0];
  state.win = w.id;
  const s = await ui.get_window_state({ window: w.id, include_screenshot: false, emit: false });
  return { id: w.id, elements: s.accessibility.elements, mode: s.accessibility.mode };
` } });
console.log("\n--- run_script\n" + show(sc));
const sc2 = await client.callTool({ name: "run_script", arguments: { code: "return state.win" } });
console.log("persisted state.win =", show(sc2));

await client.close();
