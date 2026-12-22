// Tool surface the agent model sees, and dispatch to the helper.
// The model acts by element index from the latest get_window_state (preferred) or by coordinates.
import type Anthropic from "@anthropic-ai/sdk";

export const DONE_TOOL = "done";

export const TOOL_DEFS: Anthropic.Tool[] = [
  {
    name: "list_windows",
    description: "List open top-level windows (id, title, app, bounds). Start here to find the target window.",
    input_schema: {
      type: "object",
      properties: { filter: { type: "string", description: "Case-insensitive match on title/app" } },
    },
  },
  {
    name: "launch_app",
    description: "Launch an app without a shell: exe name (chrome, notepad), full path, or a URL. Returns new windows.",
    input_schema: {
      type: "object",
      properties: { app: { type: "string" }, args: { type: "string" } },
      required: ["app"],
    },
  },
  {
    name: "get_window_state",
    description:
      "Observe a window: a numbered accessibility tree (act on elements by [index]); a screenshot only when the tree can't describe the window. " +
      "Call this after actions that change the UI. Use `query` to narrow a large tree.",
    input_schema: {
      type: "object",
      properties: {
        window: { type: "number", description: "Window id" },
        query: { type: "string", description: "Only elements whose line contains this text, plus ancestors" },
        include_screenshot: { type: "boolean", description: "default: only when the tree can't describe the window" },
      },
      required: ["window"],
    },
  },
  {
    name: "wait_for_change",
    description:
      "Wait (watching locally) until the window changes and settles after your last input, or until until_text appears in it. " +
      "Returns the new state. Use it instead of sleeping or observing repeatedly.",
    input_schema: {
      type: "object",
      properties: {
        window: { type: "number", description: "Window id" },
        until_text: { type: "string", description: "Wait for this text instead of any change" },
        timeout_ms: { type: "number", description: "default 8000" },
      },
      required: ["window"],
    },
  },
  {
    name: "click",
    description: "Click an element by index (preferred) or a window-relative x/y point.",
    input_schema: {
      type: "object",
      properties: {
        window: { type: "number" },
        element: { type: "number", description: "Element index from the latest get_window_state" },
        x: { type: "number" }, y: { type: "number" },
        button: { type: "string", enum: ["left", "right", "middle"] },
        count: { type: "number", description: "2 = double click" },
      },
      required: ["window"],
    },
  },
  {
    name: "type_text",
    description: "Type text into the focused control, or into `element` after focusing it. Any Unicode (incl. Turkish).",
    input_schema: {
      type: "object",
      properties: {
        window: { type: "number" },
        element: { type: "number" },
        text: { type: "string" },
      },
      required: ["text"],
    },
  },
  {
    name: "press_key",
    description: "Press a key or chord: Return, Tab, Escape, ctrl+l, ctrl+a, alt+F4, Up, Page_Down, F5, …",
    input_schema: {
      type: "object",
      properties: { window: { type: "number" }, key: { type: "string" } },
      required: ["key"],
    },
  },
  {
    name: "set_value",
    description: "Replace the value of an editable element directly (no keystrokes). Good for address bars and fields.",
    input_schema: {
      type: "object",
      properties: { window: { type: "number" }, element: { type: "number" }, value: { type: "string" } },
      required: ["window", "element", "value"],
    },
  },
  {
    name: "scroll",
    description: "Scroll over an element, a point, or the window center.",
    input_schema: {
      type: "object",
      properties: {
        window: { type: "number" },
        element: { type: "number" }, x: { type: "number" }, y: { type: "number" },
        direction: { type: "string", enum: ["up", "down", "left", "right"] },
        amount: { type: "number", description: "Wheel notches, default 3" },
      },
      required: ["window", "direction"],
    },
  },
  {
    name: "secondary_action",
    description: "Run an accessibility action on an element without the mouse: invoke, toggle, expand, collapse, select, scroll_into_view, focus, context_menu.",
    input_schema: {
      type: "object",
      properties: { window: { type: "number" }, element: { type: "number" }, action: { type: "string" } },
      required: ["window", "element", "action"],
    },
  },
  {
    name: DONE_TOOL,
    description: "Call this when the task is complete, or when you are blocked and cannot continue. Provide a summary of what you did or why you stopped.",
    input_schema: {
      type: "object",
      properties: {
        summary: { type: "string", description: "What was accomplished, or the concrete blocker" },
        blocked: { type: "boolean", description: "true if you could not complete the task" },
      },
      required: ["summary"],
    },
  },
];

// Tools whose result should carry the screenshot image back to the model.
const VISUAL = new Set(["get_window_state", "wait_for_change"]);

export interface HelperLike {
  call(cmd: string, args?: Record<string, unknown>): Promise<any>;
}

export type ToolResultContent = Array<
  | { type: "text"; text: string }
  | { type: "image"; source: { type: "base64"; media_type: "image/jpeg"; data: string } }
>;

// Execute one (non-terminal) tool call against the helper, returning model-visible content.
export async function dispatch(helper: HelperLike, name: string, input: Record<string, unknown>): Promise<ToolResultContent> {
  const r = await helper.call(name, input);
  if (VISUAL.has(name)) {
    const out: ToolResultContent = [];
    const w = r.window;
    const a = r.accessibility;
    const header = w ? `window ${w.id} "${w.title}" ${w.width}x${w.height}${w.focused ? " focused" : ""}` : "";
    const tree = a ? `${a.elements} elements (${a.mode})${a.focused ? `, focused ${a.focused}` : ""}\n${a.tree}` : "";
    out.push({ type: "text", text: [header, tree].filter(Boolean).join("\n") || "(no accessible content)" });
    if (r.screenshot?.data) out.push({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: r.screenshot.data } });
    return out;
  }
  return [{ type: "text", text: typeof r === "string" ? r : JSON.stringify(r) }];
}
