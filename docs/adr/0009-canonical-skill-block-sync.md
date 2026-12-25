# 0009 — Single source and sync/check tool for canonical skill blocks

- Status: Accepted
- Date: 2026-12-25

## Context

The loop-hygiene block is duplicated byte-for-byte in 39 `SKILL.md` files and the
concurrency block in 30 top-level `SKILL.md` files. Editing them required manual mass
edits; parity tests detected drift only after the fact. The 2026-12-25 Qian cybernetics
gap review flagged this as architecture entropy/interface-control debt.

## Decision

1. Keep canonical copies at `config/skill-blocks/loop-hygiene.md` and
   `config/skill-blocks/concurrency.md`, byte-identical to the current blocks.
2. Add `scripts/sync-skill-blocks.mjs` with `--check` (default) and `--write` plus
   `--project <path>`; `package.json` exposes `skills:blocks:check` and
   `skills:blocks:sync`.
   - Loop-hygiene markers must exist exactly once per `skills/**/SKILL.md`; replace
     only the text between markers.
   - The exact concurrency heading must exist in top-level `skills/peaks-*/SKILL.md`;
     replace only that section up to the next `## ` heading. Missing/duplicate markers
     or headings fail closed; unrelated text is never touched.
3. Add a test with a temp fixture pinning drift detection, idempotent write, failure
   on missing markers/headings, and that `--check` passes on the repository with zero
   skill diffs.

## Consequences

- Future changes to either shared block can be authored once and synced/checked with
  one command instead of editing up to 39 files by hand.
- The remaining parity tests stay valid as an independent drift guard.
