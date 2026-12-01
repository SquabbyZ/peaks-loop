# Verbatim excerpt — .peaks/_runtime/2026-11-29-session-5c8e65/qa/test-reports/rid-534.md

Recorded 2026-12-01 (the rid-534 ledger run). The source path is ephemeral
(gitignored); this copy is the durable evidence the retro ticket references.

---

- Slice: `feat(cli): add code control contract and slice declaration commands`
- Commit: `7aa0bd15` (full sha `7aa0bd158a9e8f7eeed7a713f58c9a207a1c7a7f`, sole author SquabbyZ)
- Session: `2026-11-29-session-5c8e65`
- Role: qa
- Request type: feature

## What the slice changes

The feature commit adds `src/services/control/contract-store.ts` (a fail-closed,
project-scoped JSON contract store keyed by lane) and
`src/cli/commands/code-control-commands.ts` (`contract set/show` and
`slice declare` under `peaks code control`), with two-line registration in
`src/cli/commands/code-commands.ts`.

This ledger changes no `src/**` line. It expands the existing
`tests/unit/cli/code-control.test.ts` into two sub-500-line suites
(`code-control.test.ts` for the command surface, `code-control-store.test.ts`
for the store and its round trips) plus a shared fixture module, so the pair
stays inside the 500-line root-tests cap.
