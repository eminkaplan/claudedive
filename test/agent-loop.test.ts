// Headless tests for the agent loop: tool dispatch, confirmation gating, and termination.
// No API and no GUI — a scripted mock brain drives the loop against a recording mock helper.
import { test } from "node:test";
import assert from "node:assert/strict";
import type Anthropic from "@anthropic-ai/sdk";
import { runAgent, type Brain, type ConfirmRequest } from "../src/agent/loop.ts";
import type { HelperLike } from "../src/agent/tools.ts";

const msg = (content: any[], stop_reason = "tool_use"): Anthropic.Message =>
  ({ role: "assistant", content, stop_reason } as unknown as Anthropic.Message);
const tu = (id: string, name: string, input: any) => ({ type: "tool_use", id, name, input });
const txt = (text: string) => ({ type: "text", text });

function scriptedBrain(replies: Anthropic.Message[]): Brain {
  let i = 0;
  return { async next() { if (i >= replies.length) throw new Error("brain ran out of replies"); return replies[i++]; } };
}

function recordingHelper(): HelperLike & { calls: { name: string; input: any }[] } {
  const calls: { name: string; input: any }[] = [];
  return {
    calls,
    async call(name, input = {}) {
      if (name === "input_target") return { window: 1, title: "Notepad", app: "notepad.exe" }; // the guard's look before input
      calls.push({ name, input });
      if (name === "list_windows") return [{ id: 1, title: "Notepad", app: "notepad.exe", width: 800, height: 600, focused: true }];
      if (name === "get_window_state")
        return {
          window: { id: 1, title: "Notepad", width: 800, height: 600, focused: true },
          accessibility: { elements: 2, mode: "full", focused: "[2] edit", tree: "[1] window\n [2] edit" },
          screenshot: { data: "QUJD", mime: "image/jpeg", width: 10, height: 10 },
        };
      return "ok";
    },
  };
}

const allow = async () => true;
const deny = async () => false;

test("runs read-only tool without confirmation, then terminates on done", async () => {
  const helper = recordingHelper();
  let confirmations = 0;
  const brain = scriptedBrain([
    msg([txt("Listing windows"), tu("a", "list_windows", {})]),
    msg([tu("b", "done", { summary: "found Notepad", blocked: false })]),
  ]);
  const res = await runAgent({ brain, helper, task: "find notepad", confirmer: async () => { confirmations++; return true; } });
  assert.equal(confirmations, 0, "read-only tool must not ask");
  assert.deepEqual(helper.calls.map((c) => c.name), ["list_windows"]);
  assert.equal(res.blocked, false);
  assert.equal(res.summary, "found Notepad");
});

test("ordinary UI control runs without a confirmation prompt", async () => {
  const helper = recordingHelper();
  const seen: ConfirmRequest[] = [];
  const brain = scriptedBrain([
    msg([tu("a", "click", { window: 1, element: 5 })]),
    msg([tu("b", "done", { summary: "clicked" })]),
  ]);
  const res = await runAgent({
    brain, helper, task: "click it",
    confirmer: async (r) => { seen.push(r); return true; },
  });
  assert.equal(seen.length, 0, "a click must not ask");
  assert.deepEqual(helper.calls.map((c) => c.name), ["click"]);
  assert.equal(res.summary, "clicked");
});

test("a sensitive action asks, and a declined one never reaches the helper", async () => {
  const helper = recordingHelper();
  const seen: ConfirmRequest[] = [];
  const brain = scriptedBrain([
    msg([tu("a", "type_text", { window: 1, element: 2, text: "hunter2", allow_sensitive: true })]),
    msg([tu("b", "done", { summary: "stopped", blocked: true })]),
  ]);
  const res = await runAgent({ brain, helper, task: "type a secret", confirmer: async (r) => { seen.push(r); return false; } });
  assert.equal(seen.length, 1);
  assert.match(seen[0].reason, /secret/i);
  assert.deepEqual(helper.calls, [], "declined tool must not be dispatched");
  const toolResult = res.messages.find((m) => m.role === "user" && Array.isArray(m.content) && (m.content as any[]).some((c) => c.type === "tool_result"));
  const block = (toolResult!.content as any[]).find((c) => c.type === "tool_result");
  assert.equal(block.is_error, true);
  assert.match(String(block.content), /declined/i);
  assert.equal(res.blocked, true);
});

test("get_window_state result carries text and a screenshot image to the model", async () => {
  const helper = recordingHelper();
  const brain = scriptedBrain([
    msg([tu("a", "get_window_state", { window: 1 })]),
    msg([tu("b", "done", { summary: "observed" })]),
  ]);
  const res = await runAgent({ brain, helper, task: "look", confirmer: allow });
  const userMsg = res.messages.find((m) => m.role === "user" && Array.isArray(m.content) && (m.content as any[]).some((c) => c.type === "tool_result"))!;
  const result = (userMsg.content as any[]).find((c) => c.type === "tool_result");
  const kinds = (result.content as any[]).map((c) => c.type);
  assert.ok(kinds.includes("text"));
  assert.ok(kinds.includes("image"));
});

test("refusal ends the run as blocked", async () => {
  const helper = recordingHelper();
  const brain = scriptedBrain([msg([txt("I can't do that")], "refusal")]);
  const res = await runAgent({ brain, helper, task: "x", confirmer: allow });
  assert.equal(res.blocked, true);
  assert.deepEqual(helper.calls, []);
});

test("assistant content (incl. any thinking) is preserved in history", async () => {
  const helper = recordingHelper();
  const brain = scriptedBrain([
    msg([{ type: "thinking", thinking: "plan" } as any, tu("a", "list_windows", {})]),
    msg([tu("b", "done", { summary: "ok" })]),
  ]);
  const res = await runAgent({ brain, helper, task: "x", confirmer: allow });
  const assistant = res.messages.find((m) => m.role === "assistant")!;
  assert.ok((assistant.content as any[]).some((b) => b.type === "thinking"), "thinking block must be echoed back");
});
