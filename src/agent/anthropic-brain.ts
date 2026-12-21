// Real brain: Claude via the Anthropic SDK, with the claudedive tool surface.
import Anthropic from "@anthropic-ai/sdk";
import type { Brain } from "./loop.ts";
import { TOOL_DEFS } from "./tools.ts";
import { SYSTEM_PROMPT } from "./system-prompt.ts";

export interface AnthropicBrainOptions {
  model?: string;
  effort?: "low" | "medium" | "high" | "xhigh" | "max";
  maxTokens?: number;
  client?: Anthropic;
}

// Default to Opus 5.5 with adaptive thinking; stream so long turns don't hit HTTP timeouts.
export function makeAnthropicBrain(opts: AnthropicBrainOptions = {}): Brain {
  const client = opts.client ?? new Anthropic();
  const model = opts.model ?? "claude-opus-5-5";
  const effort = opts.effort ?? "high";
  const maxTokens = opts.maxTokens ?? 16000;

  return {
    async next(messages) {
      const stream = client.messages.stream({
        model,
        max_tokens: maxTokens,
        thinking: { type: "adaptive" },
        output_config: { effort },
        system: [{ type: "text", text: SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }],
        tools: TOOL_DEFS,
        messages,
      });
      return await stream.finalMessage();
    },
  };
}
