# 0007 — Paired benchmark comparison with exact McNemar boundary

- Status: Accepted
- Date: 2026-12-25

## Context

ADR 0002 added Wilson confidence intervals, sample adequacy and an explicit no-replay
limitation to benchmark outputs, but still compared aggregate first-pass rates from two
different windows. To make before/after differences more defensible, overlapping keys
that appear in both measurement key sets can be paired and compared directly.

## Decision

1. Add pure `src/services/observability/benchmark-paired.ts`
   `buildPairedComparison(before, after)` matching keys by `(rid, state)` across the
   union of evaluation and holdout keys from both measurements. It reports
   `pairedKeys`, only-before/only-after keys, improved, regressed, both-pass,
   both-fail, net first-pass delta (pp, rounded to 2 decimals), discordant count and an
   exact two-sided McNemar p-value (binomial p=0.5; 0 discordant → 1).
2. Extend the existing `peaks observability benchmark measure` command with optional
   `--compare <beforeMeasurementPath>`. The before record is read and hash-verified
   with the existing measurement reader, must be phase `before` and carry the same
   `benchmarkId`; `pairedComparison` is returned as additive JSON envelope data and
   never stored in measurement files or content hashes.
3. Keep unmatched keys visible as `onlyBeforeKeys` / `onlyAfterKeys` and state in
   `limitations` that only overlapping keys are paired; this is not a complete replay.

## Consequences

- When before/after windows share keys, reviewers get a paired effect and exact
  discordance significance test alongside confidence intervals.
- Existing benchmark artifacts and measurements stay valid; without `--compare`,
  command output is unchanged.
