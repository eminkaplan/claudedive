// The agent loop: observe -> ask the model -> confirm risky actions -> act -> repeat, until done.
// Brain-agnostic (real Anthropic brain or a mock) and host-agnostic (readline confirmer or a stub).
import type Anthropic from "@anthropic-ai/sdk";
import { classify } from "../risk.ts";
import { DONE_TOOL, dispatch, type HelperLike, type ToolResultContent } from "./tools.ts";

// A brain turns the running message history into the next assistant message.
// It owns the model, system prompt and tool definitions; the loop owns execution.
export interface Brain {
  next(messages: Anthropic.MessageParam[]): Promise<Anthropic.Message>;
}

export interface ConfirmRequest { tool: string; input: Record<string, unknown>; reason: string; }
export type Confirmer = (req: ConfirmRequest) => Promise<boolean>;

export type AgentEvent =
  | { type: "assistant_text"; text: string }
  | { type: "tool_call"; tool: string; input: Record<string, unknown> }
  | { type: "tool_result"; tool: string; ok: boolean; preview: string }
  | { type: "awaiting_confirmation"; tool: string; reason: string }
  | { type: "denied"; tool: string }
  | { type: "done"; summary: string; blocked: boolean }
  | { type: "stopped"; reason: string };

export interface RunOptions {
  brain: Brain;
  helper: HelperLike;
  task: string;
  confirmer: Confirmer;
  onEvent?: (e: AgentEvent) => void;
  maxSteps?: number;
}

export interface RunResult {
  summary: string;
  blocked: boolean;
  steps: number;
  messages: Anthropic.MessageParam[];
}

const previewOf = (content: ToolResultContent): string => {
  const text = content.find((c) => c.type === "text");
  const img = content.some((c) => c.type === "image");
  const t = text && text.type === "text" ? text.text.replace(/\s+/g, " ").slice(0, 120) : "";
  return (t || "(ok)") + (img ? " [+screenshot]" : "");
};

export async function runAgent(opts: RunOptions): Promise<RunResult> {
  const { brain, helper, task, confirmer, onEvent } = opts;
  const maxSteps = opts.maxSteps ?? 40;
  const emit = (e: AgentEvent) => onEvent?.(e);
  const messages: Anthropic.MessageParam[] = [{ role: "user", content: task }];

  for (let step = 0; step < maxSteps; step++) {
    const reply = await brain.next(messages);
    // Preserve full content (including thinking blocks) for the next turn — Opus 5.5 preserved thinking.
    messages.push({ role: "assistant", content: reply.content });

    const toolUses = reply.content.filter((b): b is Anthropic.ToolUseBlock => b.type === "tool_use");
    for (const b of reply.content) {
      if (b.type === "text" && b.text.trim()) emit({ type: "assistant_text", text: b.text });
    }

    if (reply.stop_reason === "refusal") {
      emit({ type: "stopped", reason: "model refused" });
      return { summary: "model refused the task", blocked: true, steps: step + 1, messages };
    }

    if (toolUses.length === 0) {
      // No tool call and not done — nudge once, then treat as finished.
      const text = reply.content.filter((b) => b.type === "text").map((b) => (b as Anthropic.TextBlock).text).join("\n").trim();
      emit({ type: "stopped", reason: "model ended without calling done" });
      return { summary: text || "(model stopped without a summary)", blocked: false, steps: step + 1, messages };
    }

    const results: Anthropic.ToolResultBlockParam[] = [];
    let finished: RunResult | null = null;

    for (const tu of toolUses) {
      const input = (tu.input ?? {}) as Record<string, unknown>;
      emit({ type: "tool_call", tool: tu.name, input });

      if (tu.name === DONE_TOOL) {
        const summary = String(input.summary ?? "");
        const blocked = Boolean(input.blocked);
        results.push({ type: "tool_result", tool_use_id: tu.id, content: "acknowledged" });
        emit({ type: "done", summary, blocked });
        finished = { summary, blocked, steps: step + 1, messages };
        continue;
      }

      const risk = classify(tu.name, input);
      if (risk.decision === "ask") {
        emit({ type: "awaiting_confirmation", tool: tu.name, reason: risk.reason });
        const ok = await confirmer({ tool: tu.name, input, reason: risk.reason });
        if (!ok) {
          emit({ type: "denied", tool: tu.name });
          results.push({ type: "tool_result", tool_use_id: tu.id, is_error: true, content: "User declined this action. Do not retry it; choose another approach or call done with blocked=true." });
          continue;
        }
      }

      try {
        const content = await dispatch(helper, tu.name, input);
        emit({ type: "tool_result", tool: tu.name, ok: true, preview: previewOf(content) });
        results.push({ type: "tool_result", tool_use_id: tu.id, content });
      } catch (e: any) {
        const msg = `error: ${e?.message ?? e}`;
        emit({ type: "tool_result", tool: tu.name, ok: false, preview: msg });
        results.push({ type: "tool_result", tool_use_id: tu.id, is_error: true, content: msg });
      }
    }

    messages.push({ role: "user", content: results });
    if (finished) return finished;
  }

  emit({ type: "stopped", reason: `reached step limit (${maxSteps})` });
  return { summary: `stopped after ${maxSteps} steps without finishing`, blocked: true, steps: maxSteps, messages };
}
