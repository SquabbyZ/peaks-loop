# 0005 — Memory-aware adaptive default concurrency for `peaks exec`

- Status: Accepted
- Date: 2026-12-25

## Context

`peaks exec` defaulted to `min(8, availableParallelism())`, ignoring available memory
and host load. That is an open-loop actuator setting: on a memory-tight machine it can
oversubscribe the host, while on a healthy machine it leaves capacity unused. The
dispatch wave planner already has a memory-aware policy (`assessMemory` with
`suggestedMaxConcurrent`, `HARD_CAP` and `TIGHT_FREE_MB`).

## Decision

1. Reuse the existing dispatch memory-aware policy through a pure
   `chooseDefaultJobs(snapshot)` helper; `defaultJobs()` samples the host via
   `systemSnapshot` and clamps the result to 1..`HARD_CAP`.
2. Explicit manifest `jobs` and CLI `--jobs` remain the hard override; the resolved
   plan/report `jobs` stays a concrete integer 1..32 for both Go and Node runners.
3. Allow tests to inject a `SystemSnapshot` through `ExecServiceOptions` so healthy,
   tight and critical memory cases are deterministic without touching the host.

## Consequences

- Default concurrency responds to host memory pressure; tight machines run fewer
  tasks automatically while healthy hosts still use multiple workers.
- Users who want a fixed concurrency can always pass manifest `jobs` or `--jobs`.
