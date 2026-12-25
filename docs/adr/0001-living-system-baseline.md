# 0001 — Living system technical baseline and capacity ceilings

- Status: Accepted
- Date: 2026-12-25

## Context

The 2026-12-25 Qian cybernetics gap review assessed peaks-loop against engineering
cybernetics: feedback, observability, capacity limits, and controlled change. It found
three gaps. Capability growth was measured only by ad-hoc audits with no persistent
record. There was no single living technical baseline for the repository's size and
surface. Architectural decisions had no durable index. Point-in-time overviews — for
example `.peaks/docs/capability-overview.md`, a v4.1.12 snapshot — drifted from the tree
with nothing noticing.

## Decision

1. Keep a living system technical baseline at `.peaks/docs/system-baseline.json` and
   `.peaks/docs/system-baseline.md`, generated deterministically by
   `node scripts/system-baseline.mjs --write` (exposed as `pnpm system:baseline`). The
   artifacts carry no timestamp, so an unchanged tree produces identical bytes.
2. Verify the committed baseline with `node scripts/system-baseline.mjs --check`
   (`pnpm system:baseline:check`). It recomputes every metric, fails when either file is
   missing or differs from the current measurement, and fails closed when the
   capability-usage audit fails or reports `matcher: SUSPECT`.
3. Enforce upper bounds with capacity ceilings in `.peaks/system-baseline-budget.json`.
   Both `--write` and `--check` exit 1 and name every exceeded metric when a metric is
   above its ceiling. Ceilings change only by a reviewed edit to the budget file; the
   tool never raises them silently.
4. Govern architectural decisions with ADRs under `docs/adr/`, indexed in
   `docs/adr/README.md`; the tracked ADR count is reported as `adrFiles` in the baseline.

## Consequences

- Growth in tracked files, skills, references, backlog archives, registered and
  unreferenced capabilities, and duplicate-copy counters is visible in one generated,
  timestamp-free artifact.
- A change that crosses a ceiling fails the baseline command until the ceiling or the
  change is reviewed deliberately.
- Because the tracked population is `git ls-files`, new files must be staged or declared
  with `git add -N` before `pnpm system:baseline`, or they are not measured yet.
- `--check` is deterministic and read-only, so it can run in local verification or CI
  without writing the working tree.
- Superseding this decision requires a new ADR that references this one rather than an
  edit to the decision history.
