// claudedive-ui: MCP server exposing Windows desktop control (UI Automation + SendInput + screenshots).
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import vm from "node:vm";
import { HelperClient } from "./helper-client.ts";

const helper = new HelperClient();
const server = new McpServer({ name: "claudedive-ui", version: "0.1.0" });

type Content = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };

const text = (t: string): Content => ({ type: "text", text: t });
const image = (shot: any): Content => ({ type: "image", data: shot.data, mimeType: shot.mime ?? "image/jpeg" });

function shotLine(shot: any) {
  return `screenshot ${shot.id} ${shot.width}x${shot.height} (scale ${Number(shot.scale).toFixed(3)}; pass screenshot_id=${shot.id} with x/y measured on this image)`;
}

function windowLine(w: any) {
  return `window ${w.id} "${w.title}" app=${w.app} ${w.width}x${w.height} at ${w.x},${w.y}${w.minimized ? " minimized" : ""}${w.focused ? " focused" : ""}`;
}

function stateContent(st: any): Content[] {
  const out: Content[] = [];
  const lines = [windowLine(st.window)];
  if (st.accessibility) {
    const a = st.accessibility;
    lines.push(`accessibility: ${a.elements} elements, ${a.mode}${a.focused ? `, focused ${a.focused}` : ""}`);
    lines.push(a.tree.trimEnd() || "(no accessible elements; use the screenshot and x/y)");
  }
  if (st.screenshot) lines.push(shotLine(st.screenshot));
  out.push(text(lines.join("\n")));
  if (st.screenshot) out.push(image(st.screenshot));
  return out;
}

async function run(fn: () => Promise<Content[]>) {
  try { return { content: await fn() }; }
  catch (e: any) { return { content: [text(`error: ${e.message}`)], isError: true }; }
}

// Optional follow-up observation after an action, saving a round trip (Skydive batches the same way).
const after = {
  then_state: z.boolean().optional().describe("After the action, return the window's state (accessibility diff). Requires window."),
  then_screenshot: z.boolean().optional().describe("With then_state, also include a screenshot."),
};

async function withAfter(args: any, result: unknown): Promise<Content[]> {
  const out: Content[] = [text(typeof result === "string" ? result : JSON.stringify(result))];
  if (args.then_state && args.window) {
    const st = await helper.call("get_window_state", { window: args.window, include_screenshot: !!args.then_screenshot });
    out.push(...stateContent(st));
  }
  return out;
}

const windowArg = z.number().int().describe("Window id from list_windows / list_apps / launch_app");
const target = {
  window: windowArg.optional().describe("Target window id. Input activates it first. Omit for desktop-wide input."),
  element: z.number().int().optional().describe("Element index from this window's latest get_window_state"),
  x: z.number().optional().describe("X on the latest screenshot (or screenshot_id)"),
  y: z.number().optional().describe("Y on the latest screenshot (or screenshot_id)"),
  screenshot_id: z.string().optional().describe("Screenshot the x/y were measured on; defaults to the window's latest"),
  force: z.boolean().optional().describe("Skip the check that the point is over the target window (popups, overlays)"),
};

server.registerTool("list_windows", {
  description: "List open top-level windows (id, title, app, bounds, focus). Start here to choose a target window.",
  inputSchema: { filter: z.string().optional().describe("Case-insensitive match on title/app/class"), include_hidden: z.boolean().optional() },
  annotations: { readOnlyHint: true },
}, (a) => run(async () => {
  const wins = await helper.call("list_windows", a);
  return [text(wins.length ? wins.map(windowLine).join("\n") : "no matching windows")];
}));

server.registerTool("list_apps", {
  description: "List Start-menu apps (name and launchable id) and which apps currently have windows.",
  inputSchema: { filter: z.string().optional() },
  annotations: { readOnlyHint: true },
}, (a) => run(async () => [text(JSON.stringify(await helper.call("list_apps", a), null, 1))]));

server.registerTool("launch_app", {
  description: "Launch an app without a shell: exe name (chrome, notepad), full path, Start-menu id from list_apps, shell:AppsFolder\\<AUMID>, or URL. Returns windows that appeared.",
  inputSchema: { app: z.string(), args: z.string().optional(), wait_ms: z.number().int().optional() },
}, (a) => run(async () => {
  const r = await helper.call("launch_app", a);
  return [text(`started pid=${r.pid ?? "?"}\n` + (r.new_windows.length ? r.new_windows.map(windowLine).join("\n") : "no new window yet; call list_windows"))];
}));

server.registerTool("activate_window", {
  description: "Bring a window to the foreground. Input tools do this automatically; use it only when you need focus without input.",
  inputSchema: { window: windowArg },
}, (a) => run(async () => [text(windowLine(await helper.call("activate_window", a)))]));

server.registerTool("get_window_state", {
  description:
    "Observe a window: indexed accessibility tree (click/type by [index]) plus a screenshot. Works on windows behind others. " +
    "After the first call the tree is returned as a diff (+ added, ~ changed, - removed). Indexes stay stable for the same element. " +
    "Call it after actions that change the UI instead of guessing; the runtime waits for the UI to settle.",
  inputSchema: {
    window: windowArg,
    include_screenshot: z.boolean().optional().describe("default true"),
    include_text: z.boolean().optional().describe("default true"),
    mode: z.enum(["auto", "full", "diff"]).optional().describe("auto (default) sends a diff when it is smaller"),
    query: z.string().optional().describe("Only elements whose line contains this text, plus their ancestors"),
    max_nodes: z.number().int().optional().describe("default 600"),
    include_offscreen: z.boolean().optional(),
  },
  annotations: { readOnlyHint: true },
}, (a) => run(async () => stateContent(await helper.call("get_window_state", a))));

server.registerTool("screenshot", {
  description: "Screenshot of one window (occlusion-safe) or, without window, the whole desktop. Coordinates on it can be used with screenshot_id.",
  inputSchema: { window: windowArg.optional(), max_edge: z.number().int().optional() },
  annotations: { readOnlyHint: true },
}, (a) => run(async () => { const s = await helper.call("screenshot", a); return [text(shotLine(s)), image(s)]; }));

server.registerTool("click", {
  description: "Click an element by index (preferred) or a point on a screenshot. Activates the window and refuses if another window covers the point.",
  inputSchema: {
    ...target,
    button: z.enum(["left", "right", "middle"]).optional(),
    count: z.number().int().min(1).max(3).optional().describe("2 = double click"),
    key: z.string().optional().describe("Modifier chord held during the click, e.g. ctrl"),
    ...after,
  },
}, (a) => run(async () => withAfter(a, await helper.call("click", a))));

server.registerTool("type_text", {
  description: "Type text (any Unicode, incl. Turkish) into the focused control, or into element after focusing it. Refuses password fields unless allow_sensitive.",
  inputSchema: {
    window: windowArg.optional(),
    element: z.number().int().optional(),
    text: z.string(),
    allow_sensitive: z.boolean().optional().describe("Only after the user explicitly approved typing a secret here"),
    ...after,
  },
}, (a) => run(async () => withAfter(a, await helper.call("type_text", a))));

server.registerTool("press_key", {
  description: "Press a key or chord: Return, Tab, Escape, ctrl+l, ctrl+shift+t, alt+F4, Up, Page_Down, F5, win+d …",
  inputSchema: { window: windowArg.optional(), key: z.string(), hold_ms: z.number().int().optional(), ...after },
}, (a) => run(async () => withAfter(a, await helper.call("press_key", a))));

server.registerTool("set_value", {
  description: "Replace the value of an editable element directly (UIA ValuePattern), without typing.",
  inputSchema: { window: windowArg, element: z.number().int(), value: z.string(), allow_sensitive: z.boolean().optional(), ...after },
}, (a) => run(async () => withAfter(a, await helper.call("set_value", a))));

server.registerTool("scroll", {
  description: "Scroll with the mouse wheel over an element, a point, or the window center.",
  inputSchema: {
    ...target,
    direction: z.enum(["up", "down", "left", "right"]),
    amount: z.number().int().min(1).max(50).optional().describe("Wheel notches, default 3"),
    ...after,
  },
}, (a) => run(async () => withAfter(a, await helper.call("scroll", a))));

server.registerTool("drag", {
  description: "Drag with the left button between two points on a screenshot.",
  inputSchema: {
    window: windowArg.optional(),
    from_x: z.number(), from_y: z.number(), to_x: z.number(), to_y: z.number(),
    screenshot_id: z.string().optional(), force: z.boolean().optional(),
    ...after,
  },
}, (a) => run(async () => withAfter(a, await helper.call("drag", a))));

server.registerTool("secondary_action", {
  description: "Run an accessibility action on an element without the mouse: invoke, toggle, expand, collapse, select, add_to_selection, scroll_into_view, focus, context_menu.",
  inputSchema: { window: windowArg, element: z.number().int(), action: z.string(), ...after },
}, (a) => run(async () => withAfter(a, await helper.call("secondary_action", a))));

// ---- code mode ----

const outputs: Content[] = [];
const sandbox: Record<string, unknown> = {
  state: {},
  write: (v: unknown) => { outputs.push(text(typeof v === "string" ? v : JSON.stringify(v, null, 1))); },
  show: (shot: any) => { if (shot?.data) outputs.push(image(shot)); },
  sleep: (ms: number) => new Promise((r) => setTimeout(r, Math.min(ms, 30000))),
  console: { log: (...v: unknown[]) => outputs.push(text(v.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" "))) },
};
const COMMANDS = ["list_windows", "list_apps", "launch_app", "activate_window", "get_window_state", "screenshot", "focused", "click",
  "move", "drag", "scroll", "press_key", "type_text", "set_value", "secondary_action", "wait"];
sandbox.ui = Object.fromEntries(COMMANDS.map((c) => [c, async (args: Record<string, unknown> = {}) => {
  const r = await helper.call(c, args);
  // Observations display themselves, like Skydive's REPL; pass emit:false to suppress.
  if ((c === "get_window_state") && args.emit !== false) outputs.push(...stateContent(r));
  if (c === "screenshot" && args.emit !== false) { outputs.push(text(shotLine(r))); outputs.push(image(r)); }
  return r;
}]));
const context = vm.createContext(sandbox);

server.registerTool("run_script", {
  description:
    "Code mode: run async JavaScript that drives the UI in several steps in one call. Globals: ui.<command>(args) for every tool above " +
    "(list_windows, get_window_state, click, type_text, press_key, scroll, set_value, secondary_action, launch_app, screenshot, focused, wait), " +
    "write(value), show(screenshot), sleep(ms), and a persistent `state` object (top-level variables do not persist; use state.x). " +
    "get_window_state and screenshot results display automatically unless emit:false. Use `return` to output a final value. " +
    "Batch predictable steps, then observe once at the end.",
  inputSchema: { code: z.string(), timeout_ms: z.number().int().optional().describe("default 120000") },
}, (a) => run(async () => {
  outputs.length = 0;
  const script = new vm.Script(`(async () => {\n${a.code}\n})()`, { filename: "run_script.js" });
  const timeout = a.timeout_ms ?? 120000;
  let timer: NodeJS.Timeout | undefined;
  try {
    const value = await Promise.race([
      script.runInContext(context),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`script timed out after ${timeout} ms`)), timeout); }),
    ]);
    if (value !== undefined) outputs.push(text(typeof value === "string" ? value : JSON.stringify(value, null, 1)));
  } catch (e: any) {
    outputs.push(text(`script error: ${e?.message ?? e}`));
  } finally {
    clearTimeout(timer);
  }
  const imgs = outputs.filter((o) => o.type === "image");
  // Keep only the last 3 images to bound context size.
  const drop = new Set<Content>(imgs.slice(0, Math.max(0, imgs.length - 3)));
  const result = outputs.filter((o) => !drop.has(o));
  return result.length ? result : [text("ok (no output)")];
}));

process.on("exit", () => helper.close());
await server.connect(new StdioServerTransport());
