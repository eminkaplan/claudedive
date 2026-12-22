<p align="center">
  <img src="assets/banner.svg" alt="claudedive: Claude drives your Windows desktop, reading the screen as text, not pixels" width="100%">
</p>

<p align="center">
  <a href="https://github.com/eminkaplan/claudedive/actions/workflows/ci.yml"><img src="https://github.com/eminkaplan/claudedive/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-1a9fb4" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/Windows-10%20%7C%2011-0b2a45?logo=windows" alt="Windows 10 and 11">
  <img src="https://img.shields.io/badge/MCP-server-0e7490" alt="MCP server">
  <img src="https://img.shields.io/badge/Claude-Opus%20%7C%20Sonnet-e8805a" alt="Claude Opus and Sonnet">
  <img src="https://img.shields.io/badge/API%20key-not%20needed-46c48f" alt="No API key needed">
</p>

<p align="center">
  <b>An open-source, Claude-native desktop agent for Windows.</b><br>
  Type a task, press Enter, and Claude operates your real apps: it clicks, types and reads, in about four seconds.
</p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#speed">Speed</a> ·
  <a href="#tools">Tools</a> ·
  <a href="#safety">Safety</a> ·
  <a href="#faq">FAQ</a>
</p>

<p align="center">
  <img src="assets/demo.svg" alt="The claudedive command bar: the task 'Open Calculator and compute 25 × 4' runs as one tool call and answers 100 in 4.6 seconds" width="88%">
</p>

---

## Why claudedive

Most computer-use agents work from a flipbook of screenshots: look, think, click, look again. That is slow,
expensive, and fragile. claudedive takes a different approach, inspired by how OpenAI's Skydive is built and
rebuilt from scratch on Claude and the [Model Context Protocol](https://modelcontextprotocol.io):

|  |  |
|---|---|
| 🧭 **Reads the screen as text** | Windows UI Automation gives Claude a numbered accessibility tree, so it acts on `[12] button "Save"`, not on pixel coordinates. Later reads come back as a small diff. |
| ⚡ **Few round trips** | *Code mode* (`run_script`) batches launch, typing and keys into one call. A typical task takes one tool call and two model turns. |
| 👁️ **Local eyes between turns** | The helper watches the window itself: it knows when the screen has changed and settled, and it reports events (a dialog opened, a title changed). The model only hears the outcome. |
| 🖼️ **Screenshots are the exception** | An image is sent only when the tree can't describe a window (canvas apps, games, remote desktops). In our benchmark, zero screenshots were needed. |
| 🔑 **No API key** | The brain is your installed Claude Code CLI, running on your existing subscription. There is also an optional API-key backend. |
| 🛡️ **Control-first, with real guardrails** | Ordinary UI control just runs. Passwords are handed to you, an observe-only mode never touches anything, and claudedive refuses to drive other automation agents. |

## Quick start

**Requirements:** Windows 10 or 11, [Node.js](https://nodejs.org) 20+ and [Claude Code](https://claude.com/claude-code)
(logged in). Nothing else is needed: the C# helper is compiled with the `csc.exe` that ships with Windows.

```powershell
git clone https://github.com/eminkaplan/claudedive.git
cd claudedive
npm install
npm run build      # builds the UI-automation helper and claudedive.exe
npm run app        # opens the floating command bar (or double-click bin\claudedive.exe)
```

Press **Alt+Space** to show or hide the bar. Type a task, for example *"Open Chrome, go to example.com and
tell me the page title"*, and press Enter.

<details>
<summary><b>Use it from Claude Code (MCP)</b></summary>

The repo ships a `.mcp.json` that registers the `claudedive-ui` server, plus a skill
(`.claude/skills/claudedive-windows`) and a permission hook. Open Claude Code in this folder and ask in
plain language:

```text
> open eminnet.com.tr/paketler in Chrome and list the GigaPon tariffs
```

To use the tools from another project, add the server to that project's MCP config:

```json
{ "mcpServers": { "claudedive-ui": { "command": "node", "args": ["C:/path/to/claudedive/src/server.ts"] } } }
```
</details>

<details>
<summary><b>Run it from a terminal</b></summary>

```powershell
npm run agent -- "open Notepad and write a haiku about the sea"           # Claude Code backend, no key
npm run agent -- --print "which windows are open?"                         # headless, read-only
$env:ANTHROPIC_API_KEY = "sk-ant-..."; npm run agent -- --api "<task>"     # claudedive's own loop, API key
```

The `--api` backend (`src/agent/`) is an *observe → ask → confirm → act* loop on the Anthropic SDK. It is
brain-agnostic and unit-tested with a scripted mock model.
</details>

## How it works

```mermaid
flowchart LR
    U(["You: 'open Calculator and compute 25 × 4'"]) --> B["claudedive app<br/>floating command bar"]
    B -->|"task (warm process)"| C["Claude Code CLI<br/>Opus · your subscription"]
    C <-->|"MCP tools"| S["MCP server<br/>src/server.ts<br/>+ run_script code mode"]
    S <-->|"JSON lines"| H["helper (C#)<br/>bin/claudedive-helper.exe"]
    H --> UIA["UI Automation<br/>indexed tree + diffs"]
    H --> IN["SendInput / paste<br/>click · type · keys"]
    H --> W["Change watcher<br/>changed? settled?"]
    H --> EV["WinEvent hooks<br/>dialogs · titles · focus"]
    H --> CAP["PrintWindow<br/>screenshot, only if needed"]
```

1. **Observe as text.** `get_window_state` returns the window's accessibility tree with stable `[index]`
   numbers. The second read returns only what changed (`+` added, `~` changed, `-` removed).
2. **Act by index.** `click {element: 12}`, `set_value`, `secondary_action` (invoke, toggle, expand…) work
   even on windows behind others. Coordinates are a fallback.
3. **Batch.** `run_script` runs async JavaScript with `ui.*` calls and a persistent `state` object. Predictable
   steps go into one call that ends with a single observation.
4. **Wait smart.** After input, the helper compares a 64×40 signature of the window every 35 ms until it stops
   changing. `wait_for_change` waits for a change, or for a given text to appear.
5. **Hear about events.** WinEvent hooks append `events since last call` to every result, so Claude notices a
   Save dialog without looking again.

## Speed

<p align="center">
  <img src="assets/speed.svg" alt="Seconds per task: before 15.1, now 5.0. Input tokens per task: before 189 thousand, now 20 thousand." width="88%">
</p>

The benchmark (`npm run bench`) runs 5 fixed tasks: reading a window title, Calculator, typing in Notepad, a
Chrome page, and a Settings page. Each result is checked against what is actually on screen, never against the
model's own claim.

| Windows 11, Claude Opus | per task | median | tool calls | model turns | screenshots | input tokens | cost |
|---|---|---|---|---|---|---|---|
| before (Claude Code defaults) | 15.1 s | 14.0 s | 4.2 | 5.4 | 4 in 5 tasks | 189k | $0.216 |
| **now** (fast profile, warm agent) | **5.0 s** | **4.3 s** | 1.4 | 2.4 | 0 | 20k | $0.025 |

What made the difference:
- **A dedicated agent profile.** Only the claudedive tools and a desktop prompt, instead of a coding agent's
  full setup: 167 tools down to 15, and a 33k-token prompt down to 7k.
- **A warm agent.** The app starts the next agent ahead of time, so pressing Enter costs no boot time.
- **No default screenshots, local settle detection, events and code-mode batching.**

Sonnet runs about as fast as Opus at half the cost (`CLAUDEDIVE_MODEL=sonnet`). The full write-up, with
per-model numbers and what is still model-bound, is in
[`references/live-perception-research.md`](references/live-perception-research.md).

## Tools

| Tool | What it does |
|---|---|
| `list_windows` · `list_apps` | Find windows (id, title, app, bounds) and Start-menu apps |
| `launch_app` · `activate_window` | Start an app, URL or `ms-settings:` page; bring a window forward |
| `get_window_state` | Indexed accessibility tree, as a diff after the first read; a screenshot only when needed |
| `wait_for_change` | Wait until the window changes and settles, or until `until_text` appears |
| `click` · `scroll` · `drag` | By element index (preferred) or screenshot coordinates |
| `type_text` · `press_key` · `set_value` | Any Unicode text: atomic paste with the clipboard restored, or real key strokes |
| `secondary_action` | Invoke, toggle, expand, select, focus… without the mouse |
| `screenshot` | Occlusion-safe capture of a window or the desktop |
| `run_script` | Code mode: several `ui.*` steps in one call, with persistent `state` |

## Safety

claudedive operates your PC, so its safety model is **control-first**: ordinary UI control is the job and runs
without friction, and only what is genuinely dangerous is gated.

- **Policy** ([`SKILL.md`](.claude/skills/claudedive-windows/SKILL.md)): Claude stops and confirms before
  destructive, irreversible or sensitive actions the task did not ask for, such as deleting data, payments,
  sending messages, or changing system and security settings.
- **Deterministic guard** ([`hooks/claudedive-guard.mjs`](hooks/claudedive-guard.mjs), mirroring
  [`src/risk.ts`](src/risk.ts)): typed secrets always go to a human, and an **Observe** mode
  (`CLAUDEDIVE_OBSERVE_ONLY=1`) withholds every state-changing tool.
- **Hard refusals in the helper:**
  - Password fields reject typed input unless you approved it.
  - Secrets are never pasted through the clipboard.
  - Input aimed at the wrong window is refused.
- **Agent-to-agent boundary:** claudedive will not drive the command input of another automation agent. When a
  target deliberately rejects synthetic input (Skydive does this), claudedive treats it as a security control,
  not an obstacle.

The full threat model is in [`references/security-design.md`](references/security-design.md).

## Project layout

```text
app/          Electron command bar + agent profile (main.cjs, profile.cjs, renderer.html)
src/          MCP server, risk classifier, standalone agent (src/agent/)
helper/       C# UI-automation helper: Tree, Input, Watch, Events, Clip, Capture
bench/        latency benchmark (tasks + runner)
hooks/        Claude Code PreToolUse guard
references/   security design, latency research
assets/       logo, banner, demo
```

## Roadmap

- [x] MCP server with UI Automation, input and occlusion-safe capture
- [x] Code mode (`run_script`) and accessibility-tree diffs
- [x] Floating command bar, English and Turkish UI
- [x] No-key Claude Code backend, plus an SDK backend
- [x] Control-first safety: guard hook, observe-only mode, password hand-off
- [x] Low latency: fast profile, warm agent, change watcher, events, paste typing ([#7](https://github.com/eminkaplan/claudedive/pull/7))
- [ ] Reject self-injected input to claudedive's own command bar (`LLKHF_INJECTED`)
- [ ] Encrypted local task history
- [ ] Voice commands via local speech-to-text
- [ ] Packaged installer

## FAQ

<details>
<summary><b>Is this affiliated with OpenAI or Anthropic?</b></summary>

No. claudedive is an independent open-source project. It studies how OpenAI's Skydive desktop agent is
built and implements the same ideas on Claude. It contains no code from either company.
</details>

<details>
<summary><b>Does it watch my screen continuously?</b></summary>

No. Nothing is recorded or streamed. Between turns the helper compares a tiny 64×40 grayscale signature of the
target window, in memory, to know whether the window changed. Claude sees the accessibility text of the windows
it works on, and a screenshot only when the tree is not enough. Screenshots are never stored in the repo.
</details>

<details>
<summary><b>Can Claude see video or hear audio like GPT-6.3 Astra?</b></summary>

Not today: Claude's inputs are text and images. claudedive compensates by perceiving locally and sending only the
outcome, which is why it doesn't need video for app automation. Tasks that depend on sound or motion are out of
scope for now. See the [research notes](references/live-perception-research.md).
</details>

<details>
<summary><b>Why does it use the clipboard when typing?</b></summary>

Some modern apps, Windows 11 Notepad among them, garble fast synthetic keystrokes. Pasting is atomic.
claudedive borrows the clipboard only for the moment the app reads it, then restores your previous text, and
keeps the pasted text out of clipboard history. If your clipboard holds an image or files, it is left
untouched and claudedive types key by key instead. Passwords are never pasted.
</details>

## Contributing

Issues and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md). Run `npm run typecheck`,
`npm test` and `npm run smoke` before sending a change. For a change that affects latency, include
`npm run bench` numbers from before and after.

## License

[MIT](LICENSE) © Emin Kaplan
