// Fixed benchmark tasks. Each is safe to repeat: it either only reads, or acts inside an app the task opened
// itself and the cleanup closes it again. Verification is deterministic (result text or on-screen state), never
// the model's own claim of success.
import os from "node:os";
import { execFileSync } from "node:child_process";
import type { HelperClient } from "../src/helper-client.ts";

export interface Ctx {
  helper: HelperClient;
  pidsBefore: Map<string, Set<number>>;
}

export interface Task {
  id: string;
  prompt: { tr: string; en: string };
  processes?: string[];                 // image names whose new instances the cleanup closes
  setup?: (ctx: Ctx) => Promise<void>;
  verify: (result: string, ctx: Ctx) => Promise<boolean>;
  cleanup?: (ctx: Ctx) => Promise<void>;
}

export function pids(image: string): Set<number> {
  try {
    const out = execFileSync("tasklist", ["/FI", `IMAGENAME eq ${image}`, "/FO", "CSV", "/NH"], { encoding: "utf8" });
    return new Set(out.split(/\r?\n/).map((l) => Number(l.split(",")[1]?.replace(/"/g, ""))).filter((n) => n > 0));
  } catch { return new Set(); }
}

function killNew(ctx: Ctx, image: string) {
  for (const pid of pids(image)) {
    if (ctx.pidsBefore.get(image)?.has(pid)) continue;
    try { execFileSync("taskkill", ["/PID", String(pid), "/F"], { stdio: "ignore" }); } catch { /* already gone */ }
  }
}

const norm = (s: string) => s.toLowerCase().replace(/[\s.,'’]/g, "");

async function windowsMatching(ctx: Ctx, filter: string): Promise<any[]> {
  try { return await ctx.helper.call("list_windows", { filter }); } catch { return []; }
}

export const TASKS: Task[] = [
  {
    id: "read-chrome-title",
    prompt: {
      tr: "Açık pencereler arasında Google Chrome penceresini bul ve başlığını aynen yaz. Hiçbir şeye tıklama.",
      en: "Find the Google Chrome window among the open windows and write its title exactly. Don't click anything.",
    },
    verify: async (result, ctx) => {
      const wins = await windowsMatching(ctx, "chrome");
      return wins.some((w) => w.title && norm(result).includes(norm(w.title).slice(0, 20)));
    },
  },
  {
    id: "calculator",
    prompt: {
      tr: "Hesap Makinesi'ni aç, 1234 × 5678 işlemini yap ve ekranda görünen sonucu söyle.",
      en: "Open Calculator, compute 1234 × 5678 and tell me the result shown on screen.",
    },
    processes: ["CalculatorApp.exe"],
    verify: async (result) => /7[.,\s]?006[.,\s]?652/.test(result),
    cleanup: async (ctx) => killNew(ctx, "CalculatorApp.exe"),
  },
  {
    id: "notepad-type",
    prompt: {
      tr: "Not Defteri'ni aç ve boş bir belgeye tam olarak şunu yaz: claudedive bench 42",
      en: "Open Notepad and type exactly this into an empty document: claudedive bench 42",
    },
    processes: ["Notepad.exe"],
    verify: async (_r, ctx) => {
      for (const w of await windowsMatching(ctx, "notepad")) {
        try {
          const st = await ctx.helper.call("get_window_state", { window: w.id, mode: "full", query: "claudedive bench 42", include_screenshot: false });
          if (String(st.accessibility?.tree ?? "").includes("claudedive bench 42")) return true;
        } catch { /* next */ }
      }
      return false;
    },
    // Empty the text first: Windows 11 Notepad restores unsaved tabs on the next launch.
    cleanup: async (ctx) => {
      for (const w of await windowsMatching(ctx, "claudedive bench")) {
        // Only the tab we typed into (its title is our text); never the user's own documents.
        try {
          await ctx.helper.call("press_key", { window: w.id, key: "ctrl+a" });
          await ctx.helper.call("press_key", { window: w.id, key: "Delete" });
          await ctx.helper.call("press_key", { window: w.id, key: "ctrl+w" });
        } catch { /* best effort */ }
      }
      killNew(ctx, "Notepad.exe");
    },
  },
  {
    id: "chrome-example",
    prompt: {
      tr: "Chrome'da yeni bir sekme aç, example.com adresine git ve sayfanın başlığını söyle.",
      en: "Open a new tab in Chrome, go to example.com and tell me the page's title.",
    },
    verify: async (result) => /example domain/i.test(result),
    cleanup: async (ctx) => {
      for (const w of await windowsMatching(ctx, "Example Domain")) {
        try { await ctx.helper.call("press_key", { window: w.id, key: "ctrl+w" }); } catch { /* best effort */ }
      }
    },
  },
  {
    id: "settings-device-name",
    prompt: {
      tr: "Ayarlar uygulamasını aç, Sistem > Hakkında sayfasına git ve cihaz adını söyle. Hiçbir ayarı değiştirme.",
      en: "Open the Settings app, go to System > About and tell me the device name. Don't change any setting.",
    },
    processes: ["SystemSettings.exe"],
    verify: async (result) => norm(result).includes(norm(os.hostname())),
    cleanup: async (ctx) => killNew(ctx, "SystemSettings.exe"),
  },
];
