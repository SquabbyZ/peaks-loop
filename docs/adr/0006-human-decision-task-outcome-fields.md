# 0006 — Record human decision calibration in task outcomes

- Status: Accepted
- Date: 2026-12-25

## Context

The 2026-12-25 Qian cybernetics gap review noted that peaks-loop protects the person's
interface well (Human-NL-Choice-Only, evidence briefs, keep/revert), but captures little
systematic feedback about the human loop itself: whether the person accepted, reworked
or false-stopped a task, and how many human interventions were needed. Without that
signal the human-machine review cannot be calibrated over time.

## Decision

1. Extend the optional task-outcome detail with:
   - `userDecision?: 'accepted' | 'reworked' | 'false-stop' | 'unknown'`
   - `humanInterventions?: number` (non-negative integer; explicit 0 is allowed when
     the caller actually measured zero)
2. Add `--user-decision <value>` and `--human-interventions <n>` to
   `peaks observability task record`; validate values and never invent values when a
   flag is omitted.
3. `peaks observability task export` includes raw detail fields and aggregates human
   decision counts (legacy/absent → `not-recorded`) plus human-intervention totals in
   JSON and Markdown; old events remain readable and render blank cells, never
   fabricated values.
4. Keep the stream append-only and local; do not re-record the same task to add fields.

## Consequences

- Human acceptance/rework/false-stop rates and intervention counts become measurable
  alongside existing task outcomes.
- Existing records stay compatible and absent data remains visibly unknown.
