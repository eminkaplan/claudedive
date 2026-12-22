# Security policy

claudedive operates a real desktop, so security reports are taken seriously.

## Reporting a vulnerability

Please **do not open a public issue** for a security problem. Use GitHub's
[private vulnerability reporting](https://github.com/eminkaplan/claudedive/security/advisories/new) instead,
and include steps to reproduce. You should get a first answer within a few days.

## In scope

- A way to make claudedive act without the user's intent: prompt injection from on-screen text that bypasses
  the policy, or a bypass of the guard hook or of observe-only mode.
- Secrets leaking: typed passwords, clipboard contents, or screenshots ending up somewhere they shouldn't.
- Input reaching the wrong window, or getting past the helper's refusals (password fields, window checks).
- Ways for another process to drive claudedive's own command bar.

## Out of scope

- Behaviour that a task explicitly asked for.
- Issues in Claude Code, Electron or Windows themselves (please report those upstream).

The threat model and design rationale are in [`references/security-design.md`](references/security-design.md).
