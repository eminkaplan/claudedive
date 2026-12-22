// claudedive desktop app — a frameless, always-on-top floating command bar (modeled on Skydive).
// The brain is the installed Claude Code CLI (your subscription, no API key); the renderer shows the live session.
// Latency: the next agent process is started ahead of time ("warm") and waits for its task on stdin, so the CLI
// boot, MCP server and helper are already up when the user presses Enter.
const { app, BrowserWindow, ipcMain, globalShortcut, screen } = require("electron");
const { spawn } = require("node:child_process");
const path = require("node:path");
const profile = require("./profile.cjs");

const BAR_W = 760;
const BAR_H = 78;
const PROFILE = process.env.CLAUDEDIVE_PROFILE || "fast";   // fast | baseline (for comparison)
const MODEL = process.env.CLAUDEDIVE_MODEL || "opus";
const EFFORT = process.env.CLAUDEDIVE_EFFORT || null;

let win = null;
let child = null;  // the process running the current task
let warm = null;   // { proc, observe } started ahead of time, waiting for a task
let LANG = "en";   // detected from the OS locale at startup (en | tr)

function startAgent(observe) {
  const args = profile.buildArgs({ task: null, lang: LANG, model: MODEL, effort: EFFORT, profile: PROFILE });
  const env = { ...process.env };
  if (observe) env.CLAUDEDIVE_OBSERVE_ONLY = "1"; // Observe-only run: the agent may look but not act
  const proc = spawn(profile.findClaude(), args, { cwd: profile.ROOT, env, stdio: ["pipe", "pipe", "pipe"] });
  proc.on("error", () => { if (warm && warm.proc === proc) warm = null; });
  proc.on("exit", () => { if (warm && warm.proc === proc) warm = null; });
  return proc;
}

function prewarm(observe = false) {
  if (warm && warm.observe === observe && warm.proc.exitCode === null) return;
  if (warm) { try { warm.proc.kill(); } catch {} }
  try { warm = { proc: startAgent(observe), observe }; } catch { warm = null; }
}

function createWindow() {
  const { width } = screen.getPrimaryDisplay().workAreaSize;
  win = new BrowserWindow({
    width: BAR_W, height: BAR_H,
    x: Math.round((width - BAR_W) / 2), y: 64,
    frame: false, transparent: true, resizable: false, movable: true,
    alwaysOnTop: true, skipTaskbar: false, fullscreenable: false, maximizable: false,
    title: "claudedive",
    webPreferences: { preload: path.join(__dirname, "preload.cjs"), contextIsolation: true, nodeIntegration: false },
  });
  win.setAlwaysOnTop(true, "floating");
  win.loadFile(path.join(__dirname, "renderer.html"), { query: { lang: LANG } });
  win.on("closed", () => { win = null; });
}

// Grow/shrink the floating window to fit the renderer's content.
ipcMain.on("resize", (_e, h) => {
  if (!win) return;
  const b = win.getBounds();
  win.setBounds({ x: b.x, y: b.y, width: BAR_W, height: Math.max(BAR_H, Math.round(h)) });
});

ipcMain.on("hide", () => { if (win) win.hide(); });
ipcMain.on("quit", () => app.quit());
ipcMain.on("cancel", () => { if (child) { try { child.kill(); } catch {} } });

ipcMain.on("run", (_e, { task, observe }) => {
  if (!task || !win || child) return;
  const send = (d) => { if (win && !win.isDestroyed()) win.webContents.send("event", d); };
  send({ kind: "start", observe: !!observe });

  // Take the warm process if it matches the mode; otherwise start one now (cold).
  let proc;
  if (warm && warm.observe === !!observe && warm.proc.exitCode === null) { proc = warm.proc; warm = null; }
  else {
    try { proc = startAgent(!!observe); }
    catch (e) { send({ kind: "error", text: "could not launch Claude Code: " + e.message }); return; }
  }
  child = proc;
  proc.on("error", (e) => send({ kind: "error", text: "could not launch Claude Code: " + e.message }));

  let buf = "";
  let finished = false;
  proc.stdout.on("data", (chunk) => {
    buf += chunk.toString();
    let nl;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { continue; }
      handle(msg, send);
      if (msg.type === "result" && !finished) { finished = true; try { proc.stdin.end(); } catch {} }
    }
  });
  let err = "";
  proc.stderr.on("data", (c) => { err += c.toString(); });
  proc.on("close", (code) => {
    if (child === proc) child = null;
    send({ kind: "end", code, err: finished || code === 0 ? "" : err.trim().slice(0, 400) });
    prewarm(false); // the next task starts warm
  });
  proc.stdin.write(profile.userMessage(task));
});

function handle(msg, send) {
  if (msg.type === "assistant" && msg.message && Array.isArray(msg.message.content)) {
    for (const b of msg.message.content) {
      if (b.type === "text" && b.text && b.text.trim()) send({ kind: "text", text: b.text.trim() });
      else if (b.type === "tool_use") send({ kind: "tool", name: String(b.name || "").replace(/^mcp__[^_]+__/, ""), input: b.input || {} });
    }
  } else if (msg.type === "result") {
    send({ kind: "done", text: (msg.result || "").toString().trim() });
  }
}

app.whenReady().then(() => {
  LANG = String(app.getLocale() || "en").toLowerCase().startsWith("tr") ? "tr" : "en";
  createWindow();
  prewarm(false);
  try { globalShortcut.register("Alt+Space", () => { if (win) (win.isVisible() ? win.hide() : (win.show(), win.focus())); }); } catch {}
  app.on("activate", () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on("will-quit", () => {
  globalShortcut.unregisterAll();
  for (const p of [child, warm && warm.proc]) { if (p) { try { p.kill(); } catch {} } }
});
app.on("window-all-closed", () => app.quit());
