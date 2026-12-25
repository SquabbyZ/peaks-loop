# Architecture Decision Records

This directory records durable architectural decisions for peaks-loop. Each ADR states one
decision, the context that forced it, and its consequences. The living system baseline is
recorded as ADR 0001.

## Convention

- Filename: `docs/adr/NNNN-short-kebab-title.md`, starting at `0001` and incrementing by one.
- Status: one of `Proposed`, `Accepted`, `Superseded by ADR-NNNN`, or `Deprecated`.
- Sections: Title, Status, Date, Context, Decision, Consequences.
- An accepted ADR is immutable; a later decision that changes it is a new ADR that
  supersedes the old one.
- `node scripts/system-baseline.mjs --write` counts tracked `docs/adr/<number>*.md` files as
  `adrFiles` in `.peaks/docs/system-baseline.json`. New ADRs enter that count once staged or
  declared with `git add -N`, because `git ls-files` is the tracked population.

## Index

| ADR | Title | Status |
|---|---|---|
| [0001](0001-living-system-baseline.md) | Living system technical baseline and capacity ceilings | Accepted |
| [0002](0002-measurement-strength-and-replay-limits.md) | Report measurement strength, uncertainty and explicit replay limits | Accepted |
| [0003](0003-parallel-gate-baseline-lint.md) | Parallelize gate-baseline ESLint batches with bounded concurrency | Accepted |
| [0004](0004-full-orchestration-role-observability.md) | Observe every orchestration role in the event stream | Accepted |
| [0005](0005-adaptive-default-exec-concurrency.md) | Memory-aware adaptive default concurrency for peaks exec | Accepted |
| [0006](0006-human-decision-task-outcome-fields.md) | Record human decision calibration in task outcomes | Accepted |
| [0007](0007-paired-benchmark-comparison.md) | Paired benchmark comparison with exact McNemar boundary | Accepted |
| [0008](0008-default-four-vitest-workers.md) | Use four vitest workers as the local default | Accepted |
| [0009](0009-canonical-skill-block-sync.md) | Single source and sync/check tool for canonical skill blocks | Accepted |
