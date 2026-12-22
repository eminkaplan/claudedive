// One conversation with the agent: a Claude Code process that stays alive between messages, plus a private pipe to its
// MCP server for approvals and Stop. No Electron in here, so test/app-session.test.ts can run it as is.
// Latency: a session can be started ahead of time ("warm"); it waits for its first message on stdin.
const { spawn, execFile } = require("node:child_process");
const { randomBytes, timingSafeEqual } = require("node:crypto");
const { createServer } = require("node:net");
const profile = require("./profile.cjs");

const APPROVAL_MS = 120000; // nobody answered: that's a no
const INTERRUPT_MS = 3000;  // Stop: how long the CLI gets to end its turn before the process is ended

const sameToken = (a, b) => typeof a === "string" && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

function killTree(proc) {
  if (proc.exitCode !== null || !proc.pid) return;
  if (process.platform === "win32") execFile("taskkill", ["/T", "/F", "/PID", String(proc.pid)], { windowsHide: true }, () => {});
  else proc.kill();
}

class Session {
  // onEvent receives { kind: "text" | "tool" | "approve" | "approval-closed" | "done" | "stopped" | "error" | "end", … }
  constructor({ observe = false, onEvent, approvalMs = APPROVAL_MS, ...options }) {
    this.observe = observe;
    this.onEvent = onEvent;
    this.approvalMs = approvalMs;
    this.running = false;  // a message is being worked on
    this.used = false;     // has had a message
    this.closed = false;
    this.stopping = false;
    this.socket = null;
    this.questions = new Map();
    this.token = randomBytes(24).toString("hex");
    const pipe = process.platform === "win32" ? `\\\\.\\pipe\\claudedive-${randomBytes(16).toString("hex")}` : `/tmp/claudedive-${randomBytes(16).toString("hex")}`;
    this.server = createServer((s) => this.connected(s));
    this.server.on("error", (e) => this.fail(`control pipe: ${e.message}`));
    this.ready = new Promise((r) => this.server.listen(pipe, r)).then(() => { if (!this.closed) this.start(pipe, options); });
  }

  start(pipe, options) {
    const bin = profile.findClaude();
    const args = profile.buildArgs({ ...options, task: null });
    // The MCP server picks these up from the environment (see mcpConfig in profile.cjs), not from the command line,
    // which other programs can read.
    const env = {
      ...process.env,
      CLAUDEDIVE_OBSERVE_ONLY: this.observe ? "1" : "",
      CLAUDEDIVE_CONTROL_PIPE: pipe,
      CLAUDEDIVE_CONTROL_TOKEN: this.token,
      CLAUDEDIVE_APP_PID: String(process.pid),
    };
    const [cmd, cmdArgs] = bin.endsWith(".mjs") ? [process.execPath, [bin, ...args]] : [bin, args]; // .mjs: tests
    let err = "";
    let proc;
    try { proc = this.proc = spawn(cmd, cmdArgs, { cwd: profile.ROOT, env, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] }); }
    catch (e) { this.fail(`could not launch Claude Code: ${e.message}`); return; }
    proc.on("error", (e) => this.fail(`could not launch Claude Code: ${e.message}`));
    proc.stdin.on("error", () => {}); // it exited; "close" reports that
    proc.stderr.on("data", (c) => { err = (err + c).slice(-2000); });
    proc.on("close", (code) => {
      const was = this.running;
      this.dispose();
      if (was || this.stopping) this.onEvent({ kind: "end", stopped: this.stopping, code, err: this.stopping || code === 0 ? "" : err.trim().slice(-400) });
    });
    readLines(proc.stdout, (msg) => this.fromAgent(msg));
  }

  get alive() { return !this.closed && (!this.proc || this.proc.exitCode === null); }

  // ---- the user's side ----

  async send(task) {
    if (this.running || !this.alive) return false;
    this.running = this.used = true;
    this.stopping = false;
    await this.ready;
    if (!this.proc || !this.alive) return false;
    this.tell({ type: "turn", on: true });
    this.proc.stdin.write(profile.userMessage(task));
    return true;
  }

  answer(id, ok) {
    const q = this.questions.get(id);
    if (!q) return;
    clearTimeout(q);
    this.questions.delete(id);
    this.tell({ type: "answer", id, ok: ok === true });
    this.onEvent({ kind: "approval-closed", id, ok: ok === true });
  }

  // The desktop stops first (the MCP server drops the current input), then the model's turn.
  stop() {
    if (!this.running || this.stopping) return;
    this.tell({ type: "stop" });
    this.interrupt();
  }

  interrupt() {
    this.stopping = true;
    for (const id of [...this.questions.keys()]) this.answer(id, false);
    if (this.proc) this.proc.stdin.write(JSON.stringify({ type: "control_request", request_id: randomBytes(8).toString("hex"), request: { subtype: "interrupt" } }) + "\n");
    this.killTimer = setTimeout(() => { if (this.proc) killTree(this.proc); }, INTERRUPT_MS);
  }

  close() {
    if (this.closed) return;
    this.running = this.stopping = false;
    this.dispose();
    if (this.proc) killTree(this.proc);
  }

  // ---- the agent's side ----

  fromAgent(msg) {
    if (msg.type === "assistant" && msg.message && Array.isArray(msg.message.content)) {
      for (const b of msg.message.content) {
        if (b.type === "text" && b.text && b.text.trim()) this.onEvent({ kind: "text", text: b.text.trim() });
        else if (b.type === "tool_use") this.onEvent({ kind: "tool", name: String(b.name || "").replace(/^mcp__.+?__/, ""), input: shown(b.input) });
      }
    } else if (msg.type === "result") {
      clearTimeout(this.killTimer);
      const stopped = this.stopping;
      this.running = this.stopping = false;
      this.tell({ type: "turn", on: false });
      if (stopped) this.onEvent({ kind: "stopped" });
      else if (msg.is_error || (msg.subtype && msg.subtype !== "success")) this.onEvent({ kind: "error", text: String(msg.result || msg.subtype || "error") });
      else this.onEvent({ kind: "done", text: String(msg.result || "").trim() });
    }
  }

  connected(socket) {
    socket.on("error", () => {});
    let known = false;
    const hello = setTimeout(() => { if (!known) socket.destroy(); }, 5000);
    socket.on("close", () => { clearTimeout(hello); if (this.socket === socket) this.lost(); });
    readLines(socket, (m) => {
      if (!known) {
        known = m.type === "hello" && !this.socket && sameToken(m.token, this.token);
        if (!known) { socket.destroy(); return; }
        this.socket = socket;
        if (this.running) this.tell(this.stopping ? { type: "stop" } : { type: "turn", on: true });
      } else if (m.type === "approve") this.ask(m);
      else if (m.type === "stopped" && this.running && !this.stopping) this.interrupt(); // Esc twice
    });
  }

  ask({ id, tool, reason, detail }) {
    if (!this.running || this.stopping) { this.tell({ type: "answer", id, ok: false }); return; }
    this.questions.set(id, setTimeout(() => this.answer(id, false), this.approvalMs));
    this.onEvent({ kind: "approve", id, tool: String(tool), reason: String(reason), detail: String(detail), ms: this.approvalMs });
  }

  // The MCP server went away and took its questions with it.
  lost() {
    this.socket = null;
    for (const id of [...this.questions.keys()]) this.answer(id, false);
  }

  tell(msg) { if (this.socket) this.socket.write(JSON.stringify(msg) + "\n"); }

  fail(text) {
    if (this.closed) return;
    this.dispose();
    this.onEvent({ kind: "error", text });
  }

  dispose() {
    this.closed = true;
    this.running = false;
    clearTimeout(this.killTimer);
    for (const t of this.questions.values()) clearTimeout(t);
    this.questions.clear();
    if (this.socket) this.socket.destroy();
    this.server.close();
  }
}

// What the session list shows of a tool call: never a secret.
function shown(input = {}) {
  if (!input.allow_sensitive) return input;
  const out = { ...input };
  for (const k of ["text", "value"]) if (out[k] !== undefined) out[k] = "•••";
  return out;
}

function readLines(stream, onMessage) {
  let buf = "";
  stream.setEncoding("utf8");
  stream.on("data", (chunk) => {
    buf += chunk;
    let nl;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { continue; }
      if (msg && typeof msg === "object") onMessage(msg);
    }
  });
}

module.exports = { Session };
