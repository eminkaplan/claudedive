<img src="assets/claudedive-icon.png" alt="claudedive" width="88" align="left">

# claudedive

A Claude-native desktop computer-use agent toolkit for Windows — an open-source take on the mechanism behind
OpenAI's Skydive, built on Claude via the Model Context Protocol.

<br clear="left">

The design question it answers is not *what* such an agent does, but *how*: how a model observes and drives
native Windows apps reliably, and how it does so safely. See [`references/security-design.md`](references/security-design.md).

## Desktop app

Launch `claudedive.exe` (or `npm run app`) and a frameless, always-on-top **floating command bar** appears at
the top of the screen — modeled on Skydive. Type a task, press Enter, and the session expands below with the
live trace. **Alt+Space** shows/hides it.

- **No API key.** The brain is your installed Claude Code CLI (your subscription).
- **Control by default.** Operating the PC is the point — it launches apps, clicks, types and draws without
  nagging. Flip to **Observe** when you only want it to look and report.
- **Speaks your language.** The UI auto-detects the OS locale (English and Turkish), and the agent replies in it.

The UI design source is [`design/claudedive-ui.html`](design/claudedive-ui.html); the live app is in [`app/`](app/).

## How it works

```
Claude (Claude Code / desktop)
  └─ MCP server  (src/server.ts)         ← tools + run_script "code mode"
       └─ helper  (bin/claudedive-helper.exe, C#)
            ├─ UI Automation   → indexed accessibility tree, as text, with diffs
            ├─ SendInput       → click / type / keys / scroll / drag (long text is pasted atomically)
            ├─ change watcher  → 64×40 screen signature: has it changed? has it settled?
            ├─ WinEvent hooks  → dialogs/windows opening, title changes, foreground switches
            └─ PrintWindow     → screenshots, only when the tree can't describe a window
```

Key ideas borrowed from Skydive and rebuilt on Claude:

- **Read the screen as text.** `get_window_state` returns a numbered accessibility tree; you act by element
  index, not fragile coordinates. Later calls return a **diff** (`+`/`~`/`-`), so observation stays cheap.
- **Code mode.** `run_script` runs async JavaScript that batches several UI steps and one observation in a
  single call, with a persistent `state` object — far fewer round trips than one tool call per click.
- **Occlusion-safe capture.** Screenshots use `PrintWindow`, so a window behind others can still be read.
- **Settle, don't sleep.** After input the helper watches the window locally until it stops changing; the model
  never guesses delays. `wait_for_change` waits for a change, or for `until_text` to appear.
- **Events instead of polling.** Every tool result ends with what happened in the meantime (a dialog opened, a
  title changed), so the model doesn't have to look again to find out.
- **Screenshots are the exception.** The model reads the tree. An image is attached only for windows the tree
  can't describe (canvas apps, games, remote desktops), or on request.

## Speed

Claude can't watch video, so claudedive makes every turn count instead. The local side (UI Automation, input,
change detection) runs in milliseconds, and the model only hears the outcome. Measured with `npm run bench`:
5 fixed tasks (read a window title, Calculator, typing in Notepad, a Chrome page, a Settings page), checked
against what is actually on screen rather than the model's claim. Windows 11, Opus:

| | per task | median | tool calls | model turns | screenshots | input tokens | cost |
|---|---|---|---|---|---|---|---|
| before (Claude Code defaults) | 15.1 s | 14.0 s | 4.2 | 5.4 | 4 in 5 tasks | 189k | $0.216 |
| now (fast profile, warm) | **5.0 s** | **4.3 s** | 1.4 | 2.4 | 0 | 20k | $0.025 |

What changed:
- **A dedicated agent profile.** Only the claudedive tools, and a desktop prompt instead of the coding-agent
  prompt: 167 tools down to 15, 33k prompt tokens down to 7k, and no tool-search turn.
- **A warm agent.** The app starts the next agent process ahead of time.
- **Fewer screenshots and waits.** Screenshots only when needed; the helper detects locally when the window has
  settled instead of waiting a fixed 800 ms; `wait_for_change`; system events.
- **Code-mode batching.** Several steps run in one call.

Details and per-model numbers are in [`references/live-perception-research.md`](references/live-perception-research.md).

## Tools

`list_windows`, `list_apps`, `launch_app`, `activate_window`, `get_window_state`, `wait_for_change`, `screenshot`,
`click`, `type_text`, `press_key`, `set_value`, `scroll`, `drag`, `secondary_action`, `run_script`.

## Safety

claudedive is a PC-control tool, so its safety model is **control-first**: ordinary UI control is the job and
runs without friction; only the genuinely dangerous is gated.

1. **Control-first policy** — [`.claude/skills/claudedive-windows/SKILL.md`](.claude/skills/claudedive-windows/SKILL.md):
   launch apps, click, type, draw and navigate freely; stop and confirm only before destructive, irreversible or
   sensitive actions the task didn't ask for (deleting data, payments, sending messages, system/security
   settings); hand passwords off to a human.
2. **Deterministic permission layer** — the PreToolUse hook ([`hooks/claudedive-guard.mjs`](hooks/claudedive-guard.mjs),
   mirroring [`src/risk.ts`](src/risk.ts)) allows observation and UI control, hands off typed secrets, and
   enforces an **Observe-only** run (`CLAUDEDIVE_OBSERVE_ONLY=1`) that withholds every state-changing tool.
   Semantic danger (a *Delete* click vs a brush stroke) can't be told from a tool name, so that judgment lives
   with the model, not a static rule.
3. **Hard refusals in the helper** — password fields reject typed input unless explicitly approved; input over
   the wrong window is refused.

claudedive also respects an **agent-to-agent boundary**: it will not drive the command input of another
automation agent. See [`references/security-design.md`](references/security-design.md) for the full model.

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

Observation and ordinary UI control (`set_value`, `press_key`, clicks) just run — operating the app is the point.
Only genuinely dangerous steps are gated, and typed secrets hand off to you.

## Standalone agent

claudedive also runs as its own agent, with **two backends**:

### Default — Claude Code (no API key)

Uses your existing, logged-in Claude Code CLI as the brain — the same way OpenAI's Skydive uses the signed-in
ChatGPT app rather than a separate key. Claude Code supplies the agent loop and your subscription auth;
claudedive supplies the computer-use tools (`.mcp.json`), the policy (the skill), and the permission layer
(`.claude/settings.json` + guard hook), all loaded from this project.

```powershell
npm run agent -- "open eminnet.com.tr/paketler in Chrome and list the GigaPon tariffs"
```

No key, no extra setup — if you can use Claude Code, you can run this. Confirmations appear in Claude Code's own
UI (read-only tools auto-approve via the allow-list; state-changing ones prompt you). Add `--print` for a
headless, read-only run (anything that would need confirmation is skipped) — useful for "look at my screen and
report" and for scripts.

### `--api` — claudedive's own enforced loop (needs a key)

For API-key users who want claudedive to own the loop:

```powershell
$env:ANTHROPIC_API_KEY = "sk-ant-..."
npm run agent -- --api "open Notepad and type a haiku"
```

The loop (`src/agent/`) is **observe → ask Claude → confirm → act → repeat** until the model calls `done`:

- **Brain-agnostic.** `makeAnthropicBrain()` uses Claude (Opus 5.5, adaptive thinking, streaming); the loop only
  sees a `Brain` interface, so it is tested headlessly with a scripted mock brain (`test/agent-loop.test.ts`).
- **Control-first, with a gate for the dangerous.** Every tool call is classified by `src/risk.ts`; UI control
  runs, typed secrets pause for a terminal `y/N` prompt, and a declined action is reported back to the model —
  it never reaches the desktop.
- **Screenshots feed the model.** `get_window_state` results carry the numbered tree *and* the screenshot image.
- **Stuck budget.** The system prompt tells the model to call `done(blocked=true)` on a concrete blocker instead
  of looping; the loop also has a hard step limit.

Both backends share the same tools, system prompt, and the `risk.ts` confirmation policy.

## Build & run

```powershell
npm install
npm run build        # compiles bin/claudedive-helper.exe and bin/claudedive.exe (C# compiler shipped in Windows)
npm run smoke        # end-to-end check through the MCP protocol
```

`npm run build` produces two executables: the **helper** (`claudedive-helper.exe`, the UI-automation backend) and
the branded **launcher** (`claudedive.exe`, which opens the desktop app). The app icon lives in
[`assets/`](assets/) as SVG, PNG, and a multi-size `.ico` embedded in the launcher. The CLI is `npm run agent -- "<task>"`.

Register the server with Claude Code via `.mcp.json` (already in the repo). The agent behaviour and the
confirmation policy live in `.claude/skills/claudedive-windows/SKILL.md`.

## Requirements

Windows 10/11, Node 20+ (tested on 24), and the .NET Framework 4 C# compiler (`csc.exe`, present on every
Windows install). No external build toolchain.

## Status

Works end to end. The no-key Claude Code backend was verified driving the real desktop (reading the open-window
list through the MCP tools with no API key, subscription auth only). The computer-use layer, the permission
layer, and the SDK agent loop are in place; the classifier and the loop are unit-tested headlessly (`npm test`),
and CI builds the helper, typechecks, and runs the tests on Windows. Remaining roadmap items are in
`references/security-design.md` §4 (self-input `LLKHF_INJECTED` rejection, encrypted task history).

## License

MIT
