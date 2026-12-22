// The one door to the desktop. Every command, from any tool or script, passes through Guard.call: the policy runs on
// the exact arguments that will be sent, approvals are collected from a human, and only then does the helper act.
import { classify, isInput, type Risk, type Target } from "./risk.ts";
import type { Link } from "./launch-policy.ts";

export interface Desktop {
  call(cmd: string, args?: Record<string, unknown>, timeoutMs?: number): Promise<any>;
}

export interface Approval { tool: string; reason: string; detail: string; input: Record<string, unknown> }

// Resolves true only when a human agreed. Rejecting (or having nobody to ask) counts as no.
export type Approver = (a: Approval) => Promise<boolean>;

export interface GuardOptions {
  observeOnly?: boolean;
  approve?: Approver;
}

export class Refused extends Error {}

const clip = (v: unknown, n = 300) => { const s = String(v ?? ""); return s.length > n ? s.slice(0, n) + "…" : s; };

// What the human sees. Secrets are described, never printed.
function describe(cmd: string, args: Record<string, unknown>, target?: Target, link?: Link | null): string {
  const where = target?.app ? ` in "${clip(target.title, 80)}" (${target.app})` : "";
  if (args.allow_sensitive) return `${cmd}: a secret of ${String(args.text ?? args.value ?? "").length} characters${where}`;
  if (cmd === "launch_app") return clip(`${args.app}${args.args ? " " + args.args : ""}${link?.target ? ` → ${link.target} ${link.args}` : ""}`);
  if (cmd === "type_text" || cmd === "set_value") return `${cmd}${where}: ${clip(args.text ?? args.value)}`;
  if (cmd === "press_key") return `press ${clip(args.key, 40)}${where}`;
  return `${cmd}${where}`;
}

export class Guard implements Desktop {
  private helper: Desktop;
  private opts: GuardOptions;
  private queue: Promise<unknown> = Promise.resolve();
  private approved = new Set<string>();
  private stopped = false;                      // the user hit stop; nothing acts again until they agree
  private dropQuestion: (() => void) | null = null;
  waitingForHuman = false; // script timeouts don't count this time

  constructor(helper: Desktop, opts: GuardOptions = {}) {
    this.helper = helper;
    this.opts = opts;
  }

  // The user pressed Stop (or Esc twice): an open question counts as "no".
  stop() { this.stopped = true; this.dropQuestion?.(); }

  // The user spoke again, or agreed to go on.
  async resume() { this.stopped = false; await this.helper.call("resume"); }

  // One command at a time, approval included: nothing else can act (or click the approval) while a human decides.
  call(cmd: string, args: Record<string, unknown> = {}, timeoutMs?: number, cancelled?: () => string | null): Promise<any> {
    const sent = JSON.parse(JSON.stringify(args ?? {})); // a private copy: what is checked is what is sent
    const run = async () => {
      const alive = () => { const why = cancelled?.(); if (why) throw new Refused(why); };
      alive();
      await this.check(cmd, sent);
      alive();
      return this.helper.call(cmd, sent, timeoutMs);
    };
    const result = this.queue.then(run, run);
    this.queue = result.catch(() => undefined);
    return result;
  }

  private async check(cmd: string, args: Record<string, unknown>) {
    const observeOnly = this.opts.observeOnly;
    const first = classify(cmd, args, { observeOnly });
    if (first.decision === "deny") throw new Refused(`refused: ${first.reason}`);

    let target: Target | undefined;
    let link: Link | null | undefined;
    if (isInput(cmd) || cmd === "launch_app") {
      const { window, element, x, y, from_x, from_y, screenshot_id, force } = args;
      target = await this.helper.call("input_target", cmd === "launch_app" ? {} : { window, element, x, y, from_x, from_y, screenshot_id, force }) as Target;
      if (this.stopped || target.stopped) {
        await this.ask({ tool: cmd, reason: "continue after you stopped claudedive", detail: "You stopped it. Let it act again?", input: {} });
        await this.resume();
      }
      // Keys go where the policy looked, even if focus moves meanwhile (for example to an approval prompt).
      if ((cmd === "type_text" || cmd === "press_key") && !args.window && target.window) args.window = target.window;
    }
    if (cmd === "launch_app" && /\.lnk"?\s*$/i.test(String(args.app ?? "")))
      link = await this.helper.call("resolve_link", { path: args.app }).catch(() => null);

    let risk: Risk = classify(cmd, args, { observeOnly, target, link });
    if (cmd === "drag" && risk.decision === "allow") { // where it ends matters as much as where it starts
      const { window, to_x, to_y, screenshot_id } = args;
      target = await this.helper.call("input_target", { window, x: to_x, y: to_y, screenshot_id, force: true }) as Target;
      risk = classify(cmd, args, { observeOnly, target });
    }
    if (risk.decision === "allow") return;
    if (risk.decision === "deny") throw new Refused(`refused: ${risk.reason}`);
    if (risk.remember && this.approved.has(risk.remember)) return;
    await this.ask({ tool: cmd, reason: risk.reason, detail: describe(cmd, args, cmd === "launch_app" ? undefined : target, link), input: args });
    if (risk.remember) this.approved.add(risk.remember);
  }

  private async ask(a: Approval) {
    let ok = false;
    this.waitingForHuman = true;
    const dropped = new Promise<boolean>((r) => { this.dropQuestion = () => r(false); });
    try { ok = !!this.opts.approve && await Promise.race([this.opts.approve(a), dropped]); }
    catch { ok = false; }
    finally { this.waitingForHuman = false; this.dropQuestion = null; }
    if (!ok) throw new Refused(`declined: the user did not approve this (${a.reason}). Don't retry or work around it; tell the user what you need.`);
  }
}
