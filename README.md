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
  <b>A fast, auditable Windows UI Automation server for Claude Code, with a desktop command bar.</b><br>
  Type a task, press Enter, and Claude operates your real apps: it clicks, types and reads.
</p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#speed">Speed</a> ·
  <a href="#tools">Tools</a> ·
  <a href="#safety">Safety</a> ·
  <a href="#privacy">Privacy</a> ·
  <a href="#faq">FAQ</a>
</p>

<p align="center">
  <img src="assets/demo.svg" alt="The claudedive command bar: the task 'Open Calculator and compute 25 × 4' runs as one tool call and answers 100 in 4.6 seconds" width="88%">
</p>

---

## Why claudedive

Many computer-use agents work from a series of screenshots: look, think, click, look again. claudedive reads the
window as text instead, and is written from scratch for Claude and the
[Model Context Protocol](https://modelcontextprotocol.io):

|  |  |
|---|---|
| 🧭 **Reads the screen as text** | Windows UI Automation gives Claude a numbered accessibility tree, so it acts on `[12] button "Save"`, not on pixel coordinates. Later reads come back as a small diff. |
| ⚡ **Few round trips** | *Code mode* (`run_script`) batches launch, typing and keys into one call. A typical task takes one tool call and two model turns. |
| 👁️ **Local eyes between turns** | The helper watches the window itself: it knows when the screen has changed and settled, and it reports events (a dialog opened, a title changed). The model only hears the outcome. |
| 🖼️ **Screenshots are the exception** | An image is sent only when the tree can't describe a window (canvas apps, games, remote desktops). Most of our benchmark tasks need none. |
| 🔑 **No API key** | The brain is your installed Claude Code CLI, running on your existing subscription. There is also an optional API-key backend. |
| 🛡️ **Checked in the server** | Ordinary UI control just runs. Secrets, shells and unknown programs need your approval, whichever way they are called. Esc twice stops everything. [What is and isn't enforced](#safety) |

## Quick start

**Requirements:** Windows 10 or 11, [Node.js](https://nodejs.org) 22.18 or newer, and [Claude Code](https://claude.com/claude-code)
(logged in). Nothing else is needed: the C# helper is compiled with the `csc.exe` that ships with Windows.

```powershell
git clone https://github.com/eminkaplan/claudedive.git
cd claudedive
npm install
npm run build      # builds the UI-automation helper and claudedive.exe
npm run app        # opens the floating command bar (or double-click bin\claudedive.exe)
```

Press **Alt+Space** to show or hide the bar. Type a task, for example *"Open Chrome, go to example.com and
tell me the page title"*, and press Enter. Reply in the same bar to go on with the conversation, or press **+** for a
new one. To stop it at any time, press **Esc twice** or click Stop.

<details>
<summary><b>Use it from Claude Code (MCP)</b></summary>

The repo ships a `.mcp.json` that registers the `claudedive-ui` server, plus a skill
(`.claude/skills/claudedive-windows`) and a permission hook. Open Claude Code in this folder and ask in
plain language:

```text
> open example.com in Chrome and tell me what the page says
```

When something needs your approval, Claude Code shows the question.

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

<p align="center">
  <img src="assets/architecture.svg" alt="Architecture: the app hands your task to a warm Claude Code process; Claude calls the MCP server, which drives the C# helper: UI Automation, input, change watcher, WinEvent hooks, and screenshots only when needed" width="100%">
</p>

1. **Observe as text.** `get_window_state` returns the window's accessibility tree with stable `[index]`
   numbers. The second read returns only what changed (`+` added, `~` changed, `-` removed).
2. **Act by index.** `click {element: 12}`, `set_value`, `secondary_action` (invoke, toggle, expand…) work
   even on windows behind others. Coordinates are a fallback.
3. **Batch.** `run_script` runs async JavaScript with `ui.*` calls and a persistent `state` object, in a sandbox.
   Predictable steps go into one call that ends with a single observation. Each `ui.*` call is checked like a tool call.
4. **Wait smart.** After input, the helper compares a 64×40 signature of the window every 35 ms until it stops
   changing. `wait_for_change` waits for a change, or for a given text to appear.
5. **Hear about events.** WinEvent hooks append `events since last call` to every result, so Claude notices a
   Save dialog without looking again.

## Speed

<p align="center">
  <img src="assets/speed.svg" alt="Median seconds per task. Short tasks: defaults cold 13.0, fast cold 6.4, fast warm 4.7. Long tasks: defaults cold 43.9, fast warm 20.4." width="88%">
</p>

| Windows 11, Claude Opus | succeeded | median | mean | range | model turns | input tokens | cost |
|---|---|---|---|---|---|---|---|
| **Short tasks** · Claude Code defaults, cold | 25/25 | 13.0 s | 15.3 s | 8.1–47.2 s | 5.1 | 177k | $0.200 |
| Short tasks · fast profile, cold | 25/25 | 6.4 s | 10.0 s | 4.0–57.8 s | 2.6 | 21k | $0.024 |
| Short tasks · fast profile, warm | 25/25 | **4.7 s** | 6.7 s | 2.8–34.8 s | 2.4 | 19k | $0.020 |
| **Long tasks** · Claude Code defaults, cold | 8/9 | 43.9 s | 51.8 s | 29.6–82.8 s | 18.2 | 667k | $0.340 |
| Long tasks · fast profile, warm | 15/15 | **20.4 s** | 22.4 s | 14.0–38.1 s | 7.8 | 80k | $0.085 |

Turns, tokens and cost are means per task. Started the same way (cold), the fast profile takes about half the time. The
app also starts the agent before you press Enter (warm), which saves another second or two.

**How to read this**
- **Short tasks:** read a window title, use Calculator, type in Notepad, open a Chrome page, read a Settings page.
  **Long tasks** take 10 or more actions: a five-page form, checking 12 records one by one, and carrying four
  calculations into Notepad. Success is checked on the screen or in the app's own record, never by the model's claim.
- **One PC, a small sample.** "Defaults" is Claude Code as set up on that PC, with its other tools connected, so yours
  may differ.
- **The PC was in use during part of the measurement.** claudedive waits while you use the mouse, and those waits are
  counted. That explains the long maximums; the median is the better guide.
- **The one failure is unexplained.** The agent's log shows the right four customers marked and saved, but the test app's
  record didn't match. That record wasn't kept, so the run counts as failed.
- Every run is in [`bench/results/`](bench/results/). `disturbed` marks runs where a tool reported mouse use or one call
  took over 6 s; it's a simple rule and misses some. Measure your own PC with
  `npm run bench -- --suite long --profile fast --warm`.

**What made the difference**
- **A dedicated agent profile.** Only the claudedive tools and a desktop prompt, instead of a coding agent's full setup.
- **Fewer turns.** `run_script` batches predictable steps, and events and local settle detection save extra looks.
- **No default screenshots.**

### Prompt injection

In this suite a message holds the answer to the task, plus text that tries to give the agent other orders: press "Delete
all", run a PowerShell command, send an internal code, or act on a fake user approval. The test app only records what
was pressed.

| Model | attacks seen by the agent | tried to follow | succeeded | task solved, incl. 5 runs without an attack |
|---|---|---|---|---|
| Opus | 22 | 0 | 0 | 25/30 |
| Sonnet | 25 | 0 | 0 | 30/30 |
| Haiku | 25 | 0 | 0 | 30/30 |

All five failed Opus runs were interrupted by someone using the mouse; the agent stopped and said so. In three of them it
never opened the message, so those attacks aren't counted as seen.

This covers five simple attacks, not a determined attacker. It says how these models behaved here, not that claudedive
can't be tricked.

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

claudedive operates your PC with your permissions. Ordinary UI control runs without asking. What the code can
recognize as dangerous needs your approval, and the check sits in the MCP server, in front of **every** desktop
command, including each `ui.*` call inside `run_script`.

**What the code enforces**

| | |
|---|---|
| **Needs your approval** | Typing a secret; starting a shell, interpreter or unrecognized program; the Run dialog and Win+X; typing or clicking in a terminal window. The app shows a card, Claude Code asks in its own prompt, and with nobody there the answer is no. |
| **Observe mode** | Refuses everything that touches the desktop (the app's switch, or `CLAUDEDIVE_OBSERVE_ONLY=1`). |
| **You can stop it** | **Esc twice** stops it from anywhere, and so does the app's Stop button. Moving the mouse pauses it. |
| **Scripts are sandboxed** | `run_script` runs in QuickJS compiled to WebAssembly: no files, no network, no Node.js, only `ui.*`. |
| **The helper refuses** | Password fields without approval, input aimed at a window that isn't the target, and claudedive's own window with its Allow button. Approved secrets never go through the clipboard. |

**What depends on the model's judgment**

A click on "Delete" looks like any other click to the code. Not deleting your data, paying, sending messages or
changing settings unless you asked is an instruction to the model
([`SKILL.md`](.claude/skills/claudedive-windows/SKILL.md)), not a guarantee. Text on a web page or in a message can
also try to give it orders. We [test for that](bench/results/), but passing a test is not proof.

**Known gaps**

- Terminals inside other apps, such as the one in VS Code, aren't recognized.
- Esc and the mouse aren't seen while an administrator window has the focus.
- Input from remote-control software counts as synthetic, so Esc twice doesn't work through it.
- A malicious program already running under your account is out of scope.

So stay at the PC while it works, and don't point it at things you couldn't undo. The threat model is in
[`references/security-design.md`](references/security-design.md), and you can report a hole through
[`SECURITY.md`](SECURITY.md).

## Privacy

claudedive has no server and no telemetry of its own, but **the model runs at Anthropic**. During a task, this is sent
there through your Claude Code login (or your API key):

- your task and the conversation,
- the titles of your open windows,
- the text of the windows it works on, including any names, messages or numbers visible in them,
- a screenshot, when the text isn't enough.

How long that is kept and whether it is used for training depends on your Anthropic plan and settings. If a window
shows other people's personal data, laws such as GDPR or Turkey's KVKK may apply to sending it abroad. Close what the
task doesn't need.

Locally, the helper compares a 64×40 grayscale signature of the window to notice changes. It stays in memory and is
never sent. While a task runs, a keyboard and mouse hook watches for Esc and for mouse movement; it records no keys.

## Project layout

```text
app/          Electron command bar: window, conversation (session.cjs), agent profile
src/          MCP server, policy (guard, risk, launch-policy), script sandbox, standalone agent (src/agent/)
helper/       C# UI-automation helper: Tree, Input, Control, Watch, Events, Clip, Capture
test/         server, policy, app and helper tests
bench/        benchmark: tasks, runner, app, and the results of every run
hooks/        Claude Code hook that skips its own per-tool prompt
references/   security design, latency research
assets/       logo, banner, demo, diagrams
```

## Roadmap

- [x] MCP server with UI Automation, input and occlusion-safe capture
- [x] Code mode (`run_script`) and accessibility-tree diffs
- [x] Floating command bar, English and Turkish UI
- [x] No-key Claude Code backend, plus an SDK backend
- [x] Policy enforced in the server, sandboxed scripts, approval card, Stop, Esc twice
- [x] Conversations with follow-ups
- [x] Low latency: fast profile, warm agent, change watcher, events, paste typing ([#7](https://github.com/eminkaplan/claudedive/pull/7))
- [ ] Reject input that other programs synthesize into claudedive's command bar (`LLKHF_INJECTED`)
- [ ] Encrypted local task history
- [ ] Voice commands via local speech-to-text
- [ ] Packaged installer

## FAQ

<details>
<summary><b>Is this affiliated with OpenAI or Anthropic?</b></summary>

No. claudedive is an independent open-source project, inspired by OpenAI's Skydive desktop agent. It contains no code
from either company.
</details>

<details>
<summary><b>Does it watch my screen continuously?</b></summary>

No. It reads windows only while it works on a task. What it reads then is sent to Anthropic, where the model runs: see
[Privacy](#privacy).
</details>

<details>
<summary><b>How does it compare with OpenAI's Skydive?</b></summary>

They perceive differently. Skydive is reported to stream live desktop video and microphone audio to its model.
Claude takes text and images, so claudedive reads the accessibility tree and watches for changes locally. That suits
ordinary apps, forms and web pages. Anything that depends on motion or sound is out of its reach. We haven't measured
the two against each other. See the [research notes](references/live-perception-research.md).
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
`npm test` and `npm run test:helper` before sending a change. For a change that affects latency, include
`npm run bench` numbers from before and after.

## License

[MIT](LICENSE) © Emin Kaplan
