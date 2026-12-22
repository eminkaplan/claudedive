# Contributing to claudedive

Thanks for your interest. claudedive is a small, open toolkit; contributions that keep it simple and safe are welcome.

## Development setup

- Windows 10/11, Node 22.18+ (CI uses 24).
- No external build toolchain: the helper compiles with the C# compiler shipped in Windows (.NET Framework 4).

```powershell
npm install
npm run build        # bin/claudedive-helper.exe
npm run typecheck
npm test             # server, policy, sandbox and app tests, with a fake helper
npm run test:helper  # C# tests, some with a real window: leave the mouse alone for a few seconds
npm run smoke        # end-to-end over MCP (needs a desktop session + an open Chrome window)
```

## Layout

| Path | What |
|------|------|
| `helper/*.cs` | C# helper: UI Automation (`Tree`), input (`Input`, `Clip`), the user's stop and pause (`Control`), change watcher (`Watch`), system events (`Events`), screenshots (`Capture`). Built by `scripts/build-helper.ps1`. |
| `app/` | Electron command bar; `profile.cjs` is how the agent (Claude Code CLI) is launched, `session.cjs` runs one conversation with it. |
| `bench/` | Benchmark: short, long and prompt-injection tasks, verified against the screen. `npm run bench -- --suite long --profile fast --warm`. |
| `src/server.ts` | MCP server exposing the tools + `run_script` code mode. |
| `src/helper-client.ts` | Spawns the helper, serializes the JSON-lines protocol. |
| `src/guard.ts` | The one door to the desktop: applies the policy to every command and collects approvals. |
| `src/risk.ts`, `src/launch-policy.ts` | The policy: what runs, what asks, what is refused. |
| `src/script.ts` | The `run_script` sandbox (QuickJS in WebAssembly). |
| `hooks/claudedive-guard.mjs` | Claude Code hook that skips its own per-tool prompt. A convenience, not a security boundary. |
| `.claude/` | Skill (agent behaviour + policy) and settings (permissions + hook). |
| `references/security-design.md` | The security model and the reasoning behind it. |

## Ground rules

- **Safety first.** Every desktop command goes through `Guard.call`; never call the helper directly from a tool. A new
  command is refused until it is classified in `src/risk.ts`. Add a test for the direct call and one for the call from
  `run_script`.
- **Respect the agent-to-agent boundary.** Do not add features whose purpose is to drive, or defeat the input
  protections of, another automation agent. See `references/security-design.md` §3.
- **No personal data in the repo.** `out/` (screenshots, logs) is gitignored; keep it that way.
- Keep the helper dependency-free (framework assemblies only) so it builds on a bare Windows install.
- Run `npm run typecheck`, `npm test` and `npm run test:helper` before opening a PR. If the change can affect latency, include `npm run bench` numbers from before and after.

## Commit messages

Describe the change and why. CI must pass (build + typecheck + tests on Windows).
