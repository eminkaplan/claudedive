// Spawns bin/claudedive-helper.exe and speaks its JSON-lines protocol.
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import path from "node:path";

// CLAUDEDIVE_HELPER swaps in another helper; the tests use a script that never touches the desktop.
const HELPER = process.env.CLAUDEDIVE_HELPER || path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "bin", "claudedive-helper.exe");
const [COMMAND, COMMAND_ARGS]: [string, string[]] = HELPER.endsWith(".mjs") ? [process.execPath, [HELPER]] : [HELPER, []];

type Pending = { resolve: (v: any) => void; reject: (e: Error) => void; timer: NodeJS.Timeout };

export class HelperClient {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private pending = new Map<number, Pending>();
  private nextId = 1;
  private queue: Promise<unknown> = Promise.resolve();
  onStopped: (() => void) | null = null; // the user pressed Esc twice

  private start(): ChildProcessWithoutNullStreams {
    if (this.proc && this.proc.exitCode === null) return this.proc;
    const proc = spawn(COMMAND, COMMAND_ARGS, { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    createInterface({ input: proc.stdout }).on("line", (line) => {
      let msg: any;
      try { msg = JSON.parse(line); } catch { return; }
      if (msg.event === "stopped") { this.onStopped?.(); return; }
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      clearTimeout(p.timer);
      if (msg.ok) p.resolve(msg.result);
      else p.reject(new Error(msg.error));
    });
    proc.stderr.on("data", (d) => process.stderr.write(`[helper] ${d}`));
    proc.on("exit", (code) => {
      for (const [, p] of this.pending) { clearTimeout(p.timer); p.reject(new Error(`helper exited (code ${code})`)); }
      this.pending.clear();
      this.proc = null;
    });
    this.proc = proc;
    return proc;
  }

  // Calls are serialized: UI input must never interleave.
  call<T = any>(cmd: string, args: Record<string, unknown> = {}, timeoutMs = 60000): Promise<T> {
    const run = () => new Promise<T>((resolve, reject) => {
      const proc = this.start();
      const id = this.nextId++;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${cmd} timed out after ${timeoutMs} ms; helper restarted`));
        proc.kill();
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      const clean = Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined));
      proc.stdin.write(JSON.stringify({ id, cmd, args: clean }) + "\n");
    });
    const result = this.queue.then(run, run);
    this.queue = result.catch(() => undefined);
    return result;
  }

  // Skips the queue: the helper drops its current input and refuses more until "resume".
  stop() { if (this.proc?.exitCode === null) this.proc.stdin.write('{"id":0,"cmd":"stop"}\n'); }

  close() { this.proc?.kill(); }
}
