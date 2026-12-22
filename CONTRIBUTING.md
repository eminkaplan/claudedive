# Contributing to claudedive

Thanks for your interest. claudedive is a small, open toolkit; contributions that keep it simple and safe are welcome.

## Development setup

- Windows 10/11, Node 20+ (CI uses 24).
- No external build toolchain: the helper compiles with the C# compiler shipped in Windows (.NET Framework 4).

```powershell
npm install
npm run build        # bin/claudedive-helper.exe
npm run typecheck
npm test             # headless unit tests
npm run smoke        # end-to-end over MCP (needs a desktop session + an open Chrome window)
```

## Layout

| Path | What |
|------|------|
| `helper/*.cs` | C# helper: UI Automation (`Tree`), input (`Input`, `Clip`), change watcher (`Watch`), system events (`Events`), screenshots (`Capture`). Built by `scripts/build-helper.ps1`. |
| `app/` | Electron command bar; `profile.cjs` is how the agent (Claude Code CLI) is launched. |
| `bench/` | Latency benchmark: fixed tasks verified against the screen. `npm run bench -- --warm`. |
| `src/server.ts` | MCP server exposing the tools + `run_script` code mode. |
| `src/helper-client.ts` | Spawns the helper, serializes the JSON-lines protocol. |
| `src/risk.ts` | Risk classifier (the confirmation policy, as code). Unit-tested. |
| `hooks/claudedive-guard.mjs` | Claude Code PreToolUse hook mirroring `risk.ts`. |
| `.claude/` | Skill (agent behaviour + policy) and settings (permissions + hook). |
| `references/security-design.md` | The security model and the reasoning behind it. |

## Ground rules

- **Safety first.** Any new tool that can change state must be classified in `src/risk.ts` (and the hook kept
  in sync) so it prompts by default. Read-only tools may be auto-approved. Add a test in `test/risk.test.ts`.
- **Respect the agent-to-agent boundary.** Do not add features whose purpose is to drive, or defeat the input
  protections of, another automation agent. See `references/security-design.md` §3.
- **No personal data in the repo.** `out/` (screenshots, logs) is gitignored; keep it that way.
- Keep the helper dependency-free (framework assemblies only) so it builds on a bare Windows install.
- Run `npm run typecheck && npm test` before opening a PR. If the change can affect latency, include `npm run bench` numbers from before and after.

## Commit messages

Describe the change and why. CI must pass (build + typecheck + tests on Windows).
