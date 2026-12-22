// claudedive desktop app — a frameless, always-on-top floating command bar.
// The brain is the installed Claude Code CLI (your subscription, no API key); the renderer shows the live session.
// app/session.cjs runs the conversation; this file is the window around it.
const { app, BrowserWindow, ipcMain, globalShortcut, screen } = require("electron");
const path = require("node:path");
const profile = require("./profile.cjs");
const { Session } = require("./session.cjs");

const BAR_W = 760;
const BAR_H = 78;
const PROFILE = process.env.CLAUDEDIVE_PROFILE || "fast";   // fast | baseline (for comparison)
const MODEL = process.env.CLAUDEDIVE_MODEL || "opus";
const EFFORT = process.env.CLAUDEDIVE_EFFORT || null;

let win = null;
let session = null; // the current conversation, or a warm one waiting for its first message
let LANG = "en";    // detected from the OS locale at startup (en | tr)

const send = (d) => { if (win && !win.isDestroyed()) win.webContents.send("event", d); };

function newSession(observe) {
  if (session) session.close();
  const s = new Session({
    observe, lang: LANG, model: MODEL, effort: EFFORT, profile: PROFILE,
    onEvent: (d) => {
      if (s !== session) return; // a conversation the user already left
      if (d.kind === "approve" && win && !win.isVisible()) win.showInactive(); // ask where the user can see it
      send(d);
    },
  });
  session = s;
}

function createWindow() {
  const { width } = screen.getPrimaryDisplay().workAreaSize;
  win = new BrowserWindow({
    width: BAR_W, height: BAR_H,
    x: Math.round((width - BAR_W) / 2), y: 64,
    frame: false, transparent: true, resizable: false, movable: true,
    alwaysOnTop: true, skipTaskbar: false, fullscreenable: false, maximizable: false,
    title: "claudedive",
    webPreferences: { preload: path.join(__dirname, "preload.cjs"), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.setAlwaysOnTop(true, "floating");
  win.loadFile(path.join(__dirname, "renderer.html"), { query: { lang: LANG } });
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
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
ipcMain.on("stop", () => { if (session) session.stop(); });
ipcMain.on("answer", (_e, { id, ok }) => { if (session) session.answer(id, ok === true); });

// Leave this conversation; the next one starts warm.
ipcMain.on("new", (_e, observe) => newSession(!!observe));
// Control/Observe is fixed for a conversation (its MCP server enforces it), so an unused one is replaced right away
// and a used one when the next message arrives.
ipcMain.on("mode", (_e, observe) => { if (session && !session.used && session.observe !== !!observe) newSession(!!observe); });

ipcMain.on("run", (_e, { task, observe }) => {
  if (!task || (session && session.running)) return;
  if (!session || !session.alive || session.observe !== !!observe) newSession(!!observe);
  send({ kind: "start", fresh: !session.used });
  session.send(String(task));
});

app.whenReady().then(() => {
  LANG = String(app.getLocale() || "en").toLowerCase().startsWith("tr") ? "tr" : "en";
  createWindow();
  const problem = profile.nodeProblem();
  if (problem) win.webContents.once("did-finish-load", () => send({ kind: "error", text: problem }));
  else newSession(false);
  try { globalShortcut.register("Alt+Space", () => { if (win) (win.isVisible() ? win.hide() : (win.show(), win.focus())); }); } catch {}
  app.on("activate", () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on("will-quit", () => {
  globalShortcut.unregisterAll();
  if (session) session.close();
});
app.on("window-all-closed", () => app.quit());
