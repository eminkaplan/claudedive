# claudedive

A Claude-native desktop computer-use agent toolkit for Windows — an open-source take on the mechanism behind
OpenAI's Skydive, built on Claude via the Model Context Protocol.

The design question it answers is not *what* such an agent does, but *how*: how a model observes and drives
native Windows apps reliably, and how it does so safely. See [`references/security-design.md`](references/security-design.md).

## How it works

```
Claude (Claude Code / desktop)
  └─ MCP server  (src/server.ts)         ← tools + run_script "code mode"
       └─ helper  (bin/claudedive-helper.exe, C#)
            ├─ UI Automation   → indexed accessibility tree, as text, with diffs
            ├─ SendInput       → click / type / keys / scroll / drag
            └─ PrintWindow     → screenshots, even for occluded windows
```

Key ideas borrowed from Skydive and rebuilt on Claude:

- **Read the screen as text.** `get_window_state` returns a numbered accessibility tree; you act by element
  index, not fragile coordinates. Later calls return a **diff** (`+`/`~`/`-`), so observation stays cheap.
- **Code mode.** `run_script` runs async JavaScript that batches several UI steps and one observation in a
  single call, with a persistent `state` object — far fewer round trips than one tool call per click.
- **Occlusion-safe capture.** Screenshots use `PrintWindow`, so a window behind others can still be read.
- **Settle, don't sleep.** The helper waits for the UI to settle after input; the model never guesses delays.

## Tools

`list_windows`, `list_apps`, `launch_app`, `activate_window`, `get_window_state`, `screenshot`,
`click`, `type_text`, `press_key`, `set_value`, `scroll`, `drag`, `secondary_action`, `run_script`.

## Safety

The value of a computer-use agent is in the layer between the model and the machine, and most of that layer
is safety. claudedive enforces it in three places, not just prose:

1. **Confirmation policy** — a four-tier model (hand-off / confirm-every-time / confirm-unless-pre-approved /
   free) in [`.claude/skills/claudedive-windows/SKILL.md`](.claude/skills/claudedive-windows/SKILL.md).
2. **Deterministic permission layer** — [`.claude/settings.json`](.claude/settings.json) auto-approves the
   read-only tools (`get_window_state`, `screenshot`, `list_windows`, …) and lets every state-changing action
   fall to a human prompt. A PreToolUse hook ([`hooks/claudedive-guard.mjs`](hooks/claudedive-guard.mjs))
   classifies each call (see [`src/risk.ts`](src/risk.ts)): observation is allowed, mutating actions ask, and
   `run_script` is allowed only when it contains no mutating `ui.*` calls.
3. **Hard refusals in the helper** — password fields reject typed input unless explicitly approved; input over
   the wrong window is refused.

claudedive also respects an **agent-to-agent boundary**: it will not drive the command input of another
automation agent. When a target deliberately rejects synthesized input, that is a control to respect, not an
obstacle. See [`references/security-design.md`](references/security-design.md) for the full model and the
findings behind it.

## Worked example

With the server registered, ask Claude in natural language, e.g. *"open eminnet.com.tr/paketler in Chrome and
list the GigaPon tariffs."* Claude will, roughly:

```js
// via run_script — batched, one observation at the end
const w = (await ui.list_windows({ filter: "chrome" }))[0];
await ui.get_window_state({ window: w.id });        // read the address bar element index
await ui.set_value({ window: w.id, element: 10, value: "eminnet.com.tr/paketler" });
await ui.press_key({ window: w.id, key: "Return" });
return await ui.get_window_state({ window: w.id, query: "GigaPon" });
```

Observation steps auto-approve; `set_value` and `press_key` prompt you once each (Tier B), because they change
state. Navigating and reading never do.

## Build & run

```powershell
npm install
npm run build        # compiles bin/claudedive-helper.exe with the C# compiler shipped in Windows
npm run smoke        # end-to-end check through the MCP protocol
```

Register the server with Claude Code via `.mcp.json` (already in the repo). The agent behaviour and the
confirmation policy live in `.claude/skills/claudedive-windows/SKILL.md`.

## Requirements

Windows 10/11, Node 20+ (tested on 24), and the .NET Framework 4 C# compiler (`csc.exe`, present on every
Windows install). No external build toolchain.

## Status

The computer-use layer and the permission layer work end to end: observation auto-approves, state-changing
actions prompt, and the classifier is unit-tested (`npm test`). CI builds the helper, typechecks, and runs the
tests on Windows. Remaining roadmap items are in `references/security-design.md` §4 (self-input
`LLKHF_INJECTED` rejection, agent-loop confirmation gates built into a standalone loop, encrypted task history).

## License

MIT
