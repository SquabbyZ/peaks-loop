# 0004 — Observe every orchestration role in the event stream

- Status: Accepted
- Date: 2026-12-25

## Context

The observability event schema accepted only six sub-agent roles (`rd`, `qa`,
`code-reviewer`, `karpathy-reviewer`, `peaks-security-audit`,
`peaks-perf-audit`); dispatch events for `prd`, `ui`, `sc` and `txt` could not be
recorded. The 2026-12-02 self-evolution gap report (G4) called this out: orchestration
decisions for four internal roles were invisible to the event stream, so the system
could observe outcomes for some roles but not all.

## Decision

1. Add `prd`, `ui`, `sc` and `txt` to `OBSERVABILITY_SUBAGENT_ROLES`, keeping existing
   role names and order intact (additive schema change).
2. Extend the role-keyed aggregation defaults and `fanout` command description so all
   internal roles are accounted for; dispatch events record the actual role passed by
   the dispatcher (no role is dropped silently).
3. Pin the full vocabulary, schema acceptance/rejection and event persistence in tests.

## Consequences

- All internal role dispatches are observable in the local event stream and can be
  aggregated without dropping PRD/UI/SC/TXT work.
- Existing events and records remain valid; unknown role values still fail schema
  validation.
