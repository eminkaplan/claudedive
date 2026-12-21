// Read-only observer for a running Skydive task: windows, foreground, task-store counters, periodic desktop shots.
// usage: node scripts/observe.ts <outDir> <seconds>
import { HelperClient } from "../src/helper-client.ts";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync, appendFileSync, readdirSync } from "node:fs";
import path from "node:path";
import os from "node:os";

const outDir = process.argv[2] ?? "out/obs";
const seconds = Number(process.argv[3] ?? 240);
mkdirSync(outDir, { recursive: true });
const log = path.join(outDir, "log.jsonl");

const SQLITE = path.join(os.homedir(), "AppData/Local/Microsoft/WinGet/Packages/Google.PlatformTools_Microsoft.Winget.Source_8wekyb3d8bbwe/platform-tools/sqlite3.exe");
const tasksDir = path.join(os.homedir(), ".codex/skydive/tasks");
const storeDir = readdirSync(tasksDir).map((d) => path.join(tasksDir, d)).find((d) => d.includes("com.openai.skydive"))!;
const dbDir = readdirSync(storeDir).map((d) => path.join(storeDir, d)).find((d) => !d.endsWith("Canvases"))!;
const DB = path.join(dbDir, "primary.sqlite3").replaceAll("\\", "/");

function db(sql: string): string {
  try { return execFileSync(SQLITE, [`file:${DB}?mode=ro`, sql], { encoding: "utf8", timeout: 5000 }).trim(); }
  catch (e: any) { return "ERR " + String(e.message).slice(0, 80); }
}

const h = new HelperClient();
const start = Date.now();
let tick = 0;
let lastKey = "";
while (Date.now() - start < seconds * 1000) {
  const t = ((Date.now() - start) / 1000).toFixed(1);
  const wins = (await h.call("list_windows", { include_hidden: true })) as any[];
  const sky = wins.filter((w) => w.app === "Skydive.exe" && w.visible && !String(w.class).includes("Taskbar") && w.class !== "IME" && w.class !== "MSCTFIME UI")
    .map((w) => `${w.title || w.class.replace("OpenAI.Skydive.", "")}@${w.x},${w.y}:${w.width}x${w.height}`);
  const fg = (await h.call("focused")) as any;
  const counts = db("select kind||'='||count(*) from history_items group by kind; select 'tasks='||count(*)||' last='||max(id) from tasks;").replaceAll("\n", " ");
  const lastTask = db("select json_extract(cast(record as text),'$.state')||'|'||ifnull(json_extract(cast(record as text),'$.reason'),'')||'|'||ifnull(json_extract(cast(record as text),'$.title'),'') from tasks order by id desc limit 1");
  const entry = { t, fg: `${fg.window?.app}:${fg.window?.title}`, focus: fg.element, sky, counts, lastTask };
  const key = JSON.stringify({ ...entry, t: 0 });
  if (key !== lastKey) { appendFileSync(log, JSON.stringify(entry) + "\n"); lastKey = key; }
  if (tick % 3 === 0) {
    const shot = (await h.call("screenshot", { max_edge: 1920 })) as any;
    writeFileSync(path.join(outDir, `t${String(Math.round(Number(t))).padStart(4, "0")}.jpg`), Buffer.from(shot.data, "base64"));
  }
  tick++;
  await h.call("wait", { ms: 1500 });
}
h.close();
appendFileSync(log, JSON.stringify({ done: true }) + "\n");
