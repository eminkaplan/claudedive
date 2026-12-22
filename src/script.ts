// Code mode's JavaScript engine: QuickJS compiled to WebAssembly. Scripts get ui.*, write, show, sleep, console.log and
// a persistent `state`, and nothing else: no process, no require, no network, no host objects. Only strings cross the
// boundary, so there is no host prototype to climb. (node:vm, used before, is not a security boundary.)
import { newQuickJSWASMModule, type QuickJSContext, type QuickJSDeferredPromise, type QuickJSHandle } from "quickjs-emscripten";

const MEMORY_BYTES = 64 * 1024 * 1024;
const STACK_BYTES = 512 * 1024;
const CPU_SLICE_MS = 3000; // longest a script may compute without awaiting; the server can't answer meanwhile

export interface ScriptHost {
  commands: string[];
  // Runs one ui.* command. `cancelled` turns into a reason once the script is over, so queued calls never act.
  call(cmd: string, args: Record<string, unknown>, cancelled: () => string | null): Promise<unknown>;
  write(text: string): void;
  show(shotId: string): void;
  paused?: () => boolean; // time that doesn't count toward the timeout (a human is deciding)
}

const BOOT = (commands: string[]) => `(() => {
  const call = __call, write = __write, show = __show, sleep = __sleep;
  delete globalThis.__call; delete globalThis.__write; delete globalThis.__show; delete globalThis.__sleep;
  const { stringify, parse } = JSON;
  const str = (v, indent) => typeof v === "string" ? v : String(stringify(v, null, indent));
  const define = (name, value) => Object.defineProperty(globalThis, name, { value, enumerable: true });
  define("ui", Object.freeze(Object.fromEntries(${JSON.stringify(commands)}.map((c) =>
    [c, async (args) => parse(await call(c, stringify(args ?? {})))]))));
  define("write", (v) => write(str(v, 1)));
  define("show", (shot) => { if (shot && shot.id) show(String(shot.id)); });
  define("sleep", async (ms) => { await sleep(Number(ms) || 0); });
  define("console", Object.freeze({ log: (...v) => write(v.map((x) => str(x)).join(" ")) }));
  define("__run", async (main) => { const v = await main(); return v === undefined ? "" : "=" + str(v, 1); });
  globalThis.state = {};
})()`;

export class ScriptRunner {
  private host: ScriptHost;
  private vm: Promise<QuickJSContext> | null = null;
  private sliceEnd = 0;
  private stop: ((why: string) => void) | null = null;
  private over: () => string | null = () => "no script is running";
  private pending = new Set<QuickJSDeferredPromise>();

  constructor(host: ScriptHost) { this.host = host; }

  private async create(): Promise<QuickJSContext> {
    const runtime = (await newQuickJSWASMModule()).newRuntime();
    runtime.setMemoryLimit(MEMORY_BYTES);
    runtime.setMaxStackSize(STACK_BYTES);
    runtime.setInterruptHandler(() => performance.now() > this.sliceEnd);
    const vm = runtime.newContext();

    const define = (name: string, fn: (...a: QuickJSHandle[]) => QuickJSHandle | undefined) => {
      const f = vm.newFunction(name, fn as any);
      vm.setProp(vm.global, name, f);
      f.dispose();
    };
    // Exposes host work as a promise inside the VM. A script that is already over gets no answer.
    const promise = (work: Promise<string>) => {
      const over = this.over;
      const d = vm.newPromise();
      this.pending.add(d);
      const settle = (fn: () => void) => { if (over() || !this.pending.delete(d)) return; fn(); this.pump(vm); };
      work.then(
        (v) => settle(() => { const h = vm.newString(v); d.resolve(h); h.dispose(); }),
        (e) => settle(() => { const h = vm.newError(String(e?.message ?? e)); d.reject(h); h.dispose(); }),
      );
      return d.handle;
    };
    define("__call", (cmd, args) => {
      const over = this.over;
      return promise(this.host.call(vm.getString(cmd), JSON.parse(vm.getString(args)), over).then((r) => JSON.stringify(r ?? null)));
    });
    define("__sleep", (ms) => promise(new Promise((r) => setTimeout(() => r(""), Math.min(vm.getNumber(ms), 30000)))));
    define("__write", (s) => { if (!this.over()) this.host.write(vm.getString(s)); return undefined; });
    define("__show", (s) => { if (!this.over()) this.host.show(vm.getString(s)); return undefined; });
    this.slice();
    vm.unwrapResult(vm.evalCode(BOOT(this.host.commands), "boot.js")).dispose();
    return vm;
  }

  private slice() { this.sliceEnd = performance.now() + CPU_SLICE_MS; }

  private pump(vm: QuickJSContext) {
    this.slice();
    const r = vm.runtime.executePendingJobs();
    if (r.error) { const e = vm.dump(r.error); r.error.dispose(); this.stop?.(String(e?.message ?? e)); }
  }

  // Ends the running script; its pending and future ui.* calls are dropped.
  cancel(why: string) { this.stop?.(why); }

  // Runs one script and resolves with its return value as text ("" for none). Throws the script's error.
  async run(code: string, timeoutMs: number): Promise<string> {
    if (this.stop) throw new Error("another script is still running");
    let ended: string | null = null;
    let timer: NodeJS.Timeout | undefined;
    const stopped = new Promise<never>((_, reject) => {
      this.stop = (why) => { if (!ended) { ended = why; reject(new Error(why)); } };
    });
    stopped.catch(() => undefined);
    this.over = () => ended;
    try {
      const vm = await (this.vm ??= this.create());
      let left = timeoutMs;
      timer = setInterval(() => {
        if (!this.host.paused?.() && (left -= 50) <= 0) this.stop?.(`script timed out after ${timeoutMs} ms`);
      }, 50);
      this.slice();
      const started = vm.evalCode(`__run(async () => {\n${code}\n})`, "run_script.js");
      if (started.error) { const e = vm.dump(started.error); started.error.dispose(); throw new Error(e?.message ?? String(e)); }
      const settled = vm.resolvePromise(started.value);
      started.value.dispose();
      this.pump(vm);
      const result = await Promise.race([settled, stopped]);
      if (result.error) { const e = vm.dump(result.error); result.error.dispose(); throw new Error(e?.message ?? String(e)); }
      const value = vm.getString(result.value);
      result.value.dispose();
      return value.slice(1);
    } finally {
      clearInterval(timer);
      // A stopped script may hold unresolved promises or a loop; start the next one in a fresh VM (state is lost).
      // The old instance is simply dropped: it is plain WebAssembly memory with nothing left that can call the host.
      if (ended) this.vm = null;
      ended ??= "the script has finished";
      this.pending.clear();
      this.stop = null;
    }
  }
}
