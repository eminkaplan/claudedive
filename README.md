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

Early. The computer-use layer works end to end; see the roadmap items in `references/security-design.md` §4
(self-input `LLKHF_INJECTED` rejection, agent-loop confirmation gates, encrypted task history).

## License

MIT
