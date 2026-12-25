# 0002 — Report measurement strength, uncertainty and explicit replay limits

- Status: Accepted
- Date: 2026-12-25

## Context

The 2026-12-25 Qian cybernetics gap review found that peaks-loop measures first-pass
quality and frozen benchmarks, but reports mostly point estimates. Samples are often
small (the self-evolution audit had 43% unmeasured keys; downstream real-task samples
were 11 tasks; template experiments used N=12/30), before/after comparison uses two
different time windows rather than a paired replay, and evaluator independence is
mostly context isolation within one model family. A point score alone cannot tell a
reviewer whether a delta is evidence or noise, and a "no-replay" comparison must not
be presented as causal.

## Decision

1. Benchmark `freeze` and `measure` JSON envelopes carry a derived `statistics` block
   computed by `src/services/observability/benchmark-statistics.ts`: Wilson 95% score
   intervals for the evaluation and holdout splits, unmeasured counts/share, a
   sample-adequacy verdict (evaluation ≥30 keys, holdout ≥10 keys, unmeasured share
   ≤20%) with explicit reasons, and a `limitations` list that states before/after are
   different time windows/key sets, not a paired replay.
2. The statistics are derived output only; stored benchmark artifacts, measurement
   records, validators and `contentHash` values stay unchanged, so existing frozen
   benchmarks remain valid and reproducible.
3. Any future causal or paired claim must add a replay/paired dataset with repeated
   trials, effect sizes and uncertainty, and should prefer cross-model or external
   oracle evaluators over same-model context isolation. Until then, keep the
   no-replay limitation visible in every report.

## Consequences

- Reviewers and LLM consumers can see confidence intervals and sample adequacy next
  to every benchmark score without breaking old artifacts.
- Small or unbalanced windows are visibly labelled as such instead of being read as
  precise measurements.
- The protocol is honest about what is still missing (paired replay, repeated trials,
  cross-family evaluator independence) rather than implying causal certainty.
