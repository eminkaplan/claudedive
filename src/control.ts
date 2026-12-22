// The desktop app's side channel: approvals, stop, and "the user sent a new message", as JSON lines over a named pipe.
// The app picks a random pipe name and token per agent process and hands them over in the environment.
import { connect } from "node:net";
import { createInterface } from "node:readline";
import type { Approval } from "./guard.ts";

export interface Control {
  approve(a: Approval): Promise<boolean>;
  send(msg: Record<string, unknown>): void;
}

export interface ControlHandlers { stop: () => void; turn: (on: boolean) => void }

// null when not started by the app. A pipe that is configured but broken approves nothing.
export async function connectControl(on: ControlHandlers): Promise<Control | null> {
  const pipe = process.env.CLAUDEDIVE_CONTROL_PIPE;
  if (!pipe) return null;
  const waiting = new Map<number, (ok: boolean) => void>();
  let nextId = 1;
  let open = false;
  const socket = connect(pipe);
  const send = (msg: Record<string, unknown>) => { if (open) socket.write(JSON.stringify(msg) + "\n"); };
  const lost = () => { open = false; for (const [, r] of waiting) r(false); waiting.clear(); };
  socket.on("close", lost);
  socket.on("error", lost);
  await new Promise<void>((r) => { socket.once("connect", () => { open = true; r(); }); socket.once("close", () => r()); });
  const lines = createInterface({ input: socket });
  lines.on("error", lost);
  lines.on("line", (line) => {
    let m: any;
    try { m = JSON.parse(line); } catch { return; }
    if (m.type === "answer") { waiting.get(m.id)?.(m.ok === true); waiting.delete(m.id); }
    else if (m.type === "stop") on.stop();
    else if (m.type === "turn") on.turn(m.on === true);
  });
  send({ type: "hello", token: process.env.CLAUDEDIVE_CONTROL_TOKEN });
  return {
    send,
    approve: (a) => new Promise((resolve) => {
      if (!open) return resolve(false);
      const id = nextId++;
      waiting.set(id, resolve);
      send({ type: "approve", id, tool: a.tool, reason: a.reason, detail: a.detail });
    }),
  };
}
