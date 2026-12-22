// Latency benchmark: runs the fixed tasks through the same Claude Code launch the desktop app uses and records
// where the time goes. Usage:
//   node bench/run.ts --label baseline [--profile baseline|fast] [--model opus] [--effort low] [--warm]
//                     [--tasks calculator,notepad-type] [--repeat 2] [--lang tr]
// Results: out/bench/<label>.json (per run) and out/bench/summary.md (one row per label). out/ is gitignored:
// stream logs can contain screen text.
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync, appendFileSync, existsSync } from "node:fs";
import path from "node:path";
import { HelperClient } from "../src/helper-client.ts";
import { TASKS, pids, type Ctx } from "./tasks.ts";

const require = createRequire(import.meta.url);
const profile = require("../app/profile.cjs");

const argv = process.argv.slice(2);
const opt = (name: string, def?: string) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : def; };
const flag = (name: string) => argv.includes(`--${name}`);

const label = opt("label", "run")!;
const profileName = opt("profile", "baseline")!;
const model = opt("model", "opus")!;
const effort = opt("effort");
const warm = flag("warm");
const lang = opt("lang", "tr") as "tr" | "en";
const repeat = Number(opt("repeat", "1"));
const only = opt("tasks")?.split(",");
const tasks = TASKS.filter((t) => !only || only.includes(t.id));

const OUT = path.join(profile.ROOT, "out", "bench");
mkdirSync(OUT, { recursive: true });

interface Run {
  task: string; ok: boolean; wall_ms: number; spawn_to_init_ms: number | null; submit_to_init_ms: number | null;
  first_tool_ms: number | null; tool_ms: number; turns: number; tool_calls: number; tools: Record<string, number>; images: number;
  api_ms: number | null; input_tokens: number; cache_read: number; cache_write: number; output_tokens: number;
  cost_usd: number | null; result: string; error?: string;
}

function launch() {
  const args = profile.buildArgs({ task: null, lang, model, effort, profile: profileName });
  const child = spawn(profile.findClaude(), args, { cwd: profile.ROOT, env: process.env, stdio: ["pipe", "pipe", "pipe"] });
  return { child, spawnedAt: performance.now() };
}

// Starts the CLI, optionally waits (warm = the app pre-started it), submits the task, and streams events.
async function runTask(taskId: string, prompt: string, pre?: ReturnType<typeof launch>): Promise<Run> {
  const proc = pre ?? launch();
  const { child } = proc;
  const r: Run = {
    task: taskId, ok: false, wall_ms: 0, spawn_to_init_ms: null, submit_to_init_ms: null, first_tool_ms: null, tool_ms: 0, turns: 0,
    tool_calls: 0, tools: {}, images: 0, api_ms: null, input_tokens: 0, cache_read: 0, cache_write: 0, output_tokens: 0,
    cost_usd: null, result: "",
  };
  const log: string[] = [];
  const toolStart = new Map<string, number>();
  const submitted = performance.now();
  child.stdin.write(profile.userMessage(prompt));

  await new Promise<void>((resolve) => {
    let buf = "";
    const timer = setTimeout(() => { r.error = "timeout"; child.kill(); }, 6 * 60_000);
    child.stdout.on("data", (chunk) => {
      buf += chunk.toString();
      let nl;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        const now = performance.now();
        log.push(`${Math.round(now - submitted)}	${line}`);
        let m: any;
        try { m = JSON.parse(line); } catch { continue; }
        if (m.type === "system" && m.subtype === "init" && r.submit_to_init_ms === null) {
          r.submit_to_init_ms = Math.max(0, now - submitted);
          r.spawn_to_init_ms = now - proc.spawnedAt;
        }
        if (m.type === "assistant") {
          for (const b of m.message?.content ?? []) {
            if (b.type !== "tool_use") continue;
            if (r.first_tool_ms === null) r.first_tool_ms = now - submitted;
            toolStart.set(b.id, now);
            const name = String(b.name).replace(/^mcp__[^_]+__/, "");
            r.tool_calls++;
            r.tools[name] = (r.tools[name] ?? 0) + 1;
          }
        }
        if (m.type === "user") {
          for (const b of m.message?.content ?? []) {
            if (b.type === "tool_result" && toolStart.has(b.tool_use_id)) r.tool_ms += now - toolStart.get(b.tool_use_id)!;
            if (b.type !== "tool_result" || !Array.isArray(b.content)) continue;
            r.images += b.content.filter((c: any) => c.type === "image").length;
          }
        }
        if (m.type === "result") {
          r.wall_ms = now - submitted;
          r.turns = m.num_turns ?? 0;
          r.api_ms = m.duration_api_ms ?? null;
          r.cost_usd = m.total_cost_usd ?? null;
          r.result = String(m.result ?? "");
          const u = m.usage ?? {};
          r.input_tokens = u.input_tokens ?? 0;
          r.cache_read = u.cache_read_input_tokens ?? 0;
          r.cache_write = u.cache_creation_input_tokens ?? 0;
          r.output_tokens = u.output_tokens ?? 0;
          clearTimeout(timer);
          child.stdin.end();
          resolve();
        }
      }
    });
    child.on("close", () => { clearTimeout(timer); if (!r.wall_ms) r.wall_ms = performance.now() - submitted; resolve(); });
  });
  writeFileSync(path.join(OUT, `${label}-${taskId}-${Date.now()}.jsonl`), log.join("\n"));
  return r;
}

const helper = new HelperClient();
const runs: Run[] = [];
for (let rep = 0; rep < repeat; rep++) {
  for (const t of tasks) {
    const ctx: Ctx = { helper, pidsBefore: new Map((t.processes ?? []).map((p) => [p, pids(p)])) };
    await t.setup?.(ctx);
    let pre: ReturnType<typeof launch> | undefined;
    if (warm) { pre = launch(); await new Promise((res) => setTimeout(res, 8000)); } // the app keeps one ready
    process.stdout.write(`${t.id} … `);
    const r = await runTask(t.id, t.prompt[lang], pre);
    try { r.ok = !r.error && await t.verify(r.result, ctx); } catch (e: any) { r.error = String(e?.message ?? e); }
    try { await t.cleanup?.(ctx); } catch { /* best effort */ }
    runs.push(r);
    console.log(`${r.ok ? "OK " : "FAIL"} ${(r.wall_ms / 1000).toFixed(1)}s  tool=${(r.tool_ms / 1000).toFixed(1)}s tools=${r.tool_calls} images=${r.images} turns=${r.turns}${r.error ? "  " + r.error : ""}`);
    await new Promise((res) => setTimeout(res, 1500));
  }
}
helper.close();

const sum = (f: (r: Run) => number) => runs.reduce((a, r) => a + f(r), 0);
const med = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)] : 0; };
const summary = {
  label, profile: profileName, model, effort: effort ?? "default", warm, lang, at: new Date().toISOString(),
  runs: runs.length, ok: runs.filter((r) => r.ok).length,
  wall_s_total: +(sum((r) => r.wall_ms) / 1000).toFixed(1),
  wall_s_median: +(med(runs.map((r) => r.wall_ms)) / 1000).toFixed(1),
  submit_to_init_s_median: +(med(runs.map((r) => r.submit_to_init_ms ?? 0)) / 1000).toFixed(2),
  tool_s: +(sum((r) => r.tool_ms) / 1000).toFixed(1), model_s: +(sum((r) => r.wall_ms - r.tool_ms) / 1000).toFixed(1),
  tool_calls: sum((r) => r.tool_calls), images: sum((r) => r.images), turns: sum((r) => r.turns),
  input_tokens_total: sum((r) => r.input_tokens + r.cache_read + r.cache_write), output_tokens: sum((r) => r.output_tokens),
  cost_usd: +sum((r) => r.cost_usd ?? 0).toFixed(3),
};
writeFileSync(path.join(OUT, `${label}.json`), JSON.stringify({ summary, runs }, null, 1));
const md = path.join(OUT, "summary.md");
if (!existsSync(md)) appendFileSync(md, "| label | profile | model | effort | warm | ok | total s | median s | tool s | model+boot s | submit→init s | tools | images | turns | in tok | out tok | $ |\n|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|\n");
appendFileSync(md, `| ${label} | ${summary.profile} | ${model} | ${summary.effort} | ${warm} | ${summary.ok}/${summary.runs} | ${summary.wall_s_total} | ${summary.wall_s_median} | ${summary.tool_s} | ${summary.model_s} | ${summary.submit_to_init_s_median} | ${summary.tool_calls} | ${summary.images} | ${summary.turns} | ${summary.input_tokens_total} | ${summary.output_tokens} | ${summary.cost_usd} |\n`);
console.log(JSON.stringify(summary, null, 1));
