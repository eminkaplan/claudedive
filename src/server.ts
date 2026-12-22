// claudedive-ui: MCP server exposing Windows desktop control (UI Automation + SendInput + screenshots).
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { HelperClient } from "./helper-client.ts";
import { Guard, type Approval } from "./guard.ts";
import { COMMANDS, observeOnly } from "./risk.ts";
import { ScriptRunner } from "./script.ts";
import { connectControl } from "./control.ts";

const helper = new HelperClient();
const server = new McpServer({ name: "claudedive-ui", version: "1.1.0" });

// Who can say yes: the desktop app over its control pipe, or the person at the MCP client (elicitation).
// With neither, whatever needs approval is refused.
async function approve(a: Approval): Promise<boolean> {
  if (control) return control.approve(a);
  if (!server.server.getClientCapabilities()?.elicitation) return false;
  const r = await server.server.elicitInput(
    { message: `claudedive wants to ${a.reason}.\n${a.detail}`, requestedSchema: { type: "object", properties: {} } },
    { timeout: 300000 },
  );
  return r.action === "accept";
}

// Every desktop command goes through the guard; the tools below never talk to the helper directly.
const desktop = new Guard(helper, { observeOnly: observeOnly(), approve });

function stop(why: string) {
  helper.stop();
  desktop.stop();
  scripts.cancel(why);
}
helper.onStopped = () => { stop("stopped by the user (Esc twice)"); control?.send({ type: "stopped" }); };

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
  else if (st.screenshot_omitted) lines.push("(no screenshot: the tree describes this window; pass include_screenshot=true only if you must see it)");
  out.push(text(lines.join("\n")));
  if (st.screenshot) out.push(image(st.screenshot));
  return out;
}

// System events since the previous tool call (dialogs/windows opening or closing, title changes, foreground
// switches, menus), appended to every result so the model notices them without re-observing.
let eventSeq = 0;
async function eventLines(): Promise<Content[]> {
  try {
    const r = await desktop.call("events", { since: eventSeq });
    eventSeq = r.latest;
    const evs = (r.events as any[]).slice(-8);
    if (!evs.length) return [];
    return [text("events since last call:\n" + evs.map((e) =>
      `- ${e.kind}${e.title ? ` "${e.title}"` : ""}${e.app ? ` (${e.app})` : ""} window ${e.window}`).join("\n"))];
  } catch { return []; }
}

async function run(fn: () => Promise<Content[]>) {
  try { return { content: [...await fn(), ...await eventLines()] }; }
  catch (e: any) { return { content: [text(`error: ${e.message}`), ...await eventLines()], isError: true }; }
}

// Optional follow-up observation after an action, saving a round trip (Skydive batches the same way).
const after = {
  then_state: z.boolean().optional().describe("After the action, return the window's state (accessibility diff). Requires window."),
  then_screenshot: z.boolean().optional().describe("With then_state, also include a screenshot."),
};

async function withAfter(args: any, result: unknown): Promise<Content[]> {
  const out: Content[] = [text(typeof result === "string" ? result : JSON.stringify(result))];
  if (args.then_state && args.window) {
    const st = await desktop.call("get_window_state", { window: args.window, include_screenshot: !!args.then_screenshot });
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
  const wins = await desktop.call("list_windows", a);
  return [text(wins.length ? wins.map(windowLine).join("\n") : "no matching windows")];
}));

server.registerTool("list_apps", {
  description: "List Start-menu apps (name and launchable id) and which apps currently have windows.",
  inputSchema: { filter: z.string().optional() },
  annotations: { readOnlyHint: true },
}, (a) => run(async () => [text(JSON.stringify(await desktop.call("list_apps", a), null, 1))]));

server.registerTool("launch_app", {
  description: "Launch an app without a shell: exe name (chrome, notepad), full path, Start-menu id from list_apps, shell:AppsFolder\\<AUMID>, or URL. Returns windows that appeared.",
  inputSchema: { app: z.string(), args: z.string().optional(), wait_ms: z.number().int().optional() },
}, (a) => run(async () => {
  const r = await desktop.call("launch_app", a);
  return [text(`started pid=${r.pid ?? "?"}\n` + (r.new_windows.length ? r.new_windows.map(windowLine).join("\n") : "no new window yet; call list_windows"))];
}));

server.registerTool("activate_window", {
  description: "Bring a window to the foreground. Input tools do this automatically; use it only when you need focus without input.",
  inputSchema: { window: windowArg },
}, (a) => run(async () => [text(windowLine(await desktop.call("activate_window", a)))]));

server.registerTool("get_window_state", {
  description:
    "Observe a window as an indexed accessibility tree (click/type by [index]). Works on windows behind others. " +
    "After the first call the tree is returned as a diff (+ added, ~ changed, - removed). Indexes stay stable for the same element. " +
    "A screenshot is attached only when the tree can't describe the window (canvas, game, remote desktop) or you pass include_screenshot=true. " +
    "After input the runtime waits until the window stops changing before reading it.",
  inputSchema: {
    window: windowArg,
    include_screenshot: z.boolean().optional().describe("default: only when the tree is too sparse to describe the window"),
    include_text: z.boolean().optional().describe("default true"),
    mode: z.enum(["auto", "full", "diff"]).optional().describe("auto (default) sends a diff when it is smaller"),
    query: z.string().optional().describe("Only elements whose line contains this text, plus their ancestors"),
    max_nodes: z.number().int().optional().describe("default 600"),
    include_offscreen: z.boolean().optional(),
  },
  annotations: { readOnlyHint: true },
}, (a) => run(async () => stateContent(await desktop.call("get_window_state", a))));

server.registerTool("wait_for_change", {
  description:
    "Wait, watching locally, until the window changes and settles (relative to just before your last input to it), " +
    "or until until_text appears in its title or accessibility tree — e.g. a page or dialog finishing loading. Returns the new state " +
    "(tree diff, no screenshot unless asked). Use it instead of sleeping or observing repeatedly.",
  inputSchema: {
    window: windowArg,
    until_text: z.string().optional().describe("Wait for this text (case-insensitive) instead of any change"),
    timeout_ms: z.number().int().optional().describe("default 8000, max 30000"),
    stable_ms: z.number().int().optional().describe("With until_text: give up early once the window has been still this long (default 1500; 0 = wait the full timeout, e.g. for a slow download)"),
    include_screenshot: z.boolean().optional(),
  },
  annotations: { readOnlyHint: true },
}, (a) => run(async () => {
  const r = await desktop.call("wait_for_change", a, 35000);
  const head = text(`wait: ${r.result} after ${r.waited_ms} ms`);
  return r.window ? [head, ...stateContent(r)] : [head];
}));

server.registerTool("screenshot", {
  description: "Screenshot of one window (occlusion-safe) or, without window, the whole desktop. Coordinates on it can be used with screenshot_id.",
  inputSchema: { window: windowArg.optional(), max_edge: z.number().int().optional() },
  annotations: { readOnlyHint: true },
}, (a) => run(async () => { const s = await desktop.call("screenshot", a); return [text(shotLine(s)), image(s)]; }));

server.registerTool("click", {
  description: "Click an element by index (preferred) or a point on a screenshot. Activates the window and refuses if another window covers the point.",
  inputSchema: {
    ...target,
    button: z.enum(["left", "right", "middle"]).optional(),
    count: z.number().int().min(1).max(3).optional().describe("2 = double click"),
    key: z.string().optional().describe("Modifier chord held during the click, e.g. ctrl"),
    ...after,
  },
}, (a) => run(async () => withAfter(a, await desktop.call("click", a))));

server.registerTool("type_text", {
  description:
    "Type text (any Unicode, incl. Turkish and emoji) into the focused control, or into element after focusing it. A trailing \\n presses Enter. " +
    "Text is pasted atomically (clipboard borrowed and restored, kept out of clipboard history) or typed as keys; text with tabs is always typed. " +
    "Refuses password fields unless allow_sensitive (secrets are always typed, never pasted).",
  inputSchema: {
    window: windowArg.optional(),
    element: z.number().int().optional(),
    text: z.string(),
    mode: z.enum(["auto", "keys", "paste"]).optional().describe("auto (default): paste 3+ characters, keys otherwise. keys for games/terminals that ignore paste"),
    allow_sensitive: z.boolean().optional().describe("Only after the user explicitly approved typing a secret here"),
    ...after,
  },
}, (a) => run(async () => withAfter(a, await desktop.call("type_text", a))));

server.registerTool("press_key", {
  description: "Press a key or chord: Return, Tab, Escape, ctrl+l, ctrl+shift+t, alt+F4, Up, Page_Down, F5, win+d …",
  inputSchema: { window: windowArg.optional(), key: z.string(), hold_ms: z.number().int().optional(), ...after },
}, (a) => run(async () => withAfter(a, await desktop.call("press_key", a))));

server.registerTool("set_value", {
  description: "Replace the value of an editable element directly (UIA ValuePattern), without typing.",
  inputSchema: { window: windowArg, element: z.number().int(), value: z.string(), allow_sensitive: z.boolean().optional(), ...after },
}, (a) => run(async () => withAfter(a, await desktop.call("set_value", a))));

server.registerTool("scroll", {
  description: "Scroll with the mouse wheel over an element, a point, or the window center.",
  inputSchema: {
    ...target,
    direction: z.enum(["up", "down", "left", "right"]),
    amount: z.number().int().min(1).max(50).optional().describe("Wheel notches, default 3"),
    ...after,
  },
}, (a) => run(async () => withAfter(a, await desktop.call("scroll", a))));

server.registerTool("drag", {
  description: "Drag with the left button between two points on a screenshot.",
  inputSchema: {
    window: windowArg.optional(),
    from_x: z.number(), from_y: z.number(), to_x: z.number(), to_y: z.number(),
    screenshot_id: z.string().optional(), force: z.boolean().optional(),
    ...after,
  },
}, (a) => run(async () => withAfter(a, await desktop.call("drag", a))));

server.registerTool("secondary_action", {
  description: "Run an accessibility action on an element without the mouse: invoke, toggle, expand, collapse, select, add_to_selection, scroll_into_view, focus, context_menu.",
  inputSchema: { window: windowArg, element: z.number().int(), action: z.string(), ...after },
}, (a) => run(async () => withAfter(a, await desktop.call("secondary_action", a))));

// ---- code mode ----

let outputs: Content[] = [];
const shots = new Map<string, any>(); // images stay on this side; scripts hold only their ids

// Observations display themselves, like Skydive's REPL; pass emit:false to suppress.
function emitResult(cmd: string, r: any) {
  if (cmd === "wait_for_change") outputs.push(text(`wait: ${r.result} after ${r.waited_ms} ms`));
  if (cmd === "get_window_state" || (cmd === "wait_for_change" && r.window)) outputs.push(...stateContent(r));
  if (cmd === "screenshot") outputs.push(text(shotLine(r)), image(r));
}

function keepShot(shot: any) {
  shots.set(shot.id, shot);
  if (shots.size > 10) shots.delete(shots.keys().next().value!);
  const { data, ...rest } = shot;
  return rest;
}

const scripts = new ScriptRunner({
  commands: COMMANDS,
  paused: () => desktop.waitingForHuman,
  write: (s) => { outputs.push(text(s)); },
  show: (id) => { const s = shots.get(id); if (s) outputs.push(image(s)); },
  async call(cmd, args, cancelled) {
    const { emit, ...rest } = args;
    const r = await desktop.call(cmd, rest, cmd === "wait_for_change" ? 35000 : undefined, cancelled);
    if (cancelled()) return null;
    if (emit !== false) emitResult(cmd, r);
    if (cmd === "screenshot") return keepShot(r);
    if (r?.screenshot) return { ...r, screenshot: keepShot(r.screenshot) };
    return r;
  },
});

server.registerTool("run_script", {
  description:
    "Code mode: run async JavaScript that drives the UI in several steps in one call. Globals: ui.<command>(args) for every tool above " +
    "(list_windows, get_window_state, wait_for_change, click, type_text, press_key, scroll, set_value, secondary_action, launch_app, screenshot, focused), " +
    "write(value), show(screenshot), sleep(ms), and a persistent `state` object (top-level variables do not persist; use state.x). " +
    "Plain JavaScript only: no Node APIs, files or network. " +
    "get_window_state and screenshot results display automatically unless emit:false. Use `return` to output a final value. " +
    "Batch predictable steps (launch, type, keys) and end with one get_window_state or wait_for_change.",
  inputSchema: { code: z.string(), timeout_ms: z.number().int().optional().describe("default 120000") },
}, (a, { signal }) => run(async () => {
  outputs = [];
  const cancel = () => scripts.cancel("cancelled by the user");
  signal.addEventListener("abort", cancel);
  try {
    const value = await scripts.run(a.code, a.timeout_ms ?? 120000);
    if (value) outputs.push(text(value));
  } catch (e: any) {
    outputs.push(text(`script error: ${e?.message ?? e}`));
  } finally {
    signal.removeEventListener("abort", cancel);
  }
  const result = outputs;
  outputs = [];
  // Keep only the last 3 images to bound context size.
  const imgs = result.filter((o) => o.type === "image");
  const drop = new Set<Content>(imgs.slice(0, Math.max(0, imgs.length - 3)));
  const kept = result.filter((o) => !drop.has(o));
  return kept.length ? kept : [text("ok (no output)")];
}));

const control = await connectControl({
  stop: () => stop("stopped by the user"),
  // A new message from the user: whatever they stopped before, they want this done.
  turn: (on) => {
    if (on) desktop.resume().catch(() => undefined);
    helper.call("active", { on }).catch(() => undefined);
  },
});

process.on("exit", () => helper.close());
process.stdin.on("end", () => process.exit(0)); // the client is gone: take the helper down too
process.stdin.on("close", () => process.exit(0));
await server.connect(new StdioServerTransport());
