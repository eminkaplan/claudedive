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
- **Safe / Auto.** Starts in **Safe** mode (observe only). Flip to **Auto** to let it perform actions.
- **Speaks your language.** The UI auto-detects the OS locale (English and Turkish), and the agent replies in it.

The UI design source is [`design/claudedive-ui.html`](design/claudedive-ui.html); the live app is in [`app/`](app/).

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
- **Confirmation enforced in the loop.** Every tool call is classified by `src/risk.ts`; state-changing actions
  pause for a terminal `y/N` prompt, and a declined action is reported back to the model — it never reaches the
  desktop.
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
