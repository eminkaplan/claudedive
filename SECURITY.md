# Security policy

claudedive operates a real desktop, so security reports are taken seriously.

## Reporting a vulnerability

Please **do not open a public issue** for a security problem. Use GitHub's
[private vulnerability reporting](https://github.com/eminkaplan/claudedive/security/advisories/new) instead,
and include steps to reproduce. You should get a first answer within a few days.

## In scope

- A desktop command that gets past the policy in the server (`src/guard.ts`): a secret, shell or unknown program that
  runs without approval, or anything that touches the desktop in Observe mode.
- A way out of the `run_script` sandbox.
- On-screen text that makes the agent do something the user didn't ask for. The model can be fooled, so a reproducible
  case is useful even when no code was bypassed.
- Ways to answer an approval for the user, or to keep Esc twice, Stop or the mouse pause from working.
- Secrets leaking: typed passwords, clipboard contents, or screenshots ending up somewhere they shouldn't.
- Input reaching the wrong window, or getting past the helper's refusals (password fields, window checks).
- Ways for another process to drive claudedive's own command bar.

## Out of scope

- Behaviour that a task explicitly asked for.
- The gaps listed under [Safety](README.md#safety) in the README (ideas for closing them are welcome as normal issues).
- Attacks by a program that already runs under the user's account.
- Issues in Claude Code, Electron or Windows themselves (please report those upstream).

The threat model and design rationale are in [`references/security-design.md`](references/security-design.md).
