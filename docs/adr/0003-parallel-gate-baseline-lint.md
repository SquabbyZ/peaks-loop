# 0003 — Parallelize gate-baseline ESLint batches with bounded concurrency

- Status: Accepted
- Date: 2026-12-25

## Context

Refreshing `.peaks/lint/gate-baseline.json` required 32 sequential ESLint batches over
the whole scope; on Windows the refresh took roughly 15–20 minutes. Long feedback
delays weaken the feedback loop (a P1 finding of the 2026-12-25 Qian cybernetics gap
review): developers wait, queue work, or avoid refreshing the ratchet.

## Decision

1. `.husky/baseline/eslint-leg.mjs` runs the same batched ESLint invocations through
   asynchronous `execFile` with bounded concurrency (default 2; overridable with
   `PEAKS_BASELINE_ESLINT_CONCURRENCY` in 1..4). Batch slicing, ESLint arguments,
   JSON parsing, error fallback, classification and logged summary stay unchanged.
2. Results are assembled in original batch order, so the generated artifact is
   byte-identical regardless of batch completion order; a batch failing without usable
   stdout fails the run closed.
3. `.husky/peaks-gate-baseline.mjs` awaits the now-async measurement leg.

## Consequences

- Baseline refresh latency is reduced while the measured output and ratchet remain
  identical; memory usage stays bounded because concurrency is capped.
- The concurrency knob is optional and defaults conservatively; lower values remain
  available on memory-constrained hosts.
