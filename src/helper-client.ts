// Spawns bin/claudedive-helper.exe and speaks its JSON-lines protocol.
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import path from "node:path";

const HELPER = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "bin", "claudedive-helper.exe");

type Pending = { resolve: (v: any) => void; reject: (e: Error) => void; timer: NodeJS.Timeout };

export class HelperClient {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private pending = new Map<number, Pending>();
  private nextId = 1;
  private queue: Promise<unknown> = Promise.resolve();

  private start(): ChildProcessWithoutNullStreams {
    if (this.proc && this.proc.exitCode === null) return this.proc;
    const proc = spawn(HELPER, [], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    createInterface({ input: proc.stdout }).on("line", (line) => {
      let msg: any;
      try { msg = JSON.parse(line); } catch { return; }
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

  close() { this.proc?.kill(); }
}
