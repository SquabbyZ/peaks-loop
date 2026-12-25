# 0008 — Use four vitest workers as the local default

- Status: Accepted
- Date: 2026-12-25

## Context

The local pre-push full unit suite ran ~15 minutes at the fixed two-worker default;
CI already runs the same suite with `PEAKS_VITEST_MAX_WORKERS=4`, and the measured
2026-10-25 history in `vitest.workers.ts` shows 4 workers (~505s) materially faster
than 2 workers (~855s) without introducing load-shaped flakes. Local and CI feedback
latency should be closer.

## Decision

1. Raise `DEFAULT_MAX_WORKERS` in `vitest.workers.ts` from 2 to 4; update the policy
   comment in `vitest.config.ts`, the mirror in `.husky/test-duration-ratchet/ceiling.mjs`,
   and the CI comment (CI already sets 4).
2. Keep `PEAKS_VITEST_MAX_WORKERS` override precedence and the worker-cap tests; pin the
   new default and a below-default override in `tests/unit/vitest-concurrency-guard.test.ts`.
3. Do not change test-selection or full-suite fallback rules in this decision.

## Consequences

- Local full-suite feedback is expected to be roughly 40% faster at comparable load,
  and local defaults match CI.
- Concurrency remains bounded by the same cap; memory-constrained users can still lower
  it via the environment override.
