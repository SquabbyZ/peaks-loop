# Requirement / tech co-design window (peak-prd side)

> Body of `## Requirement / tech co-design window`. Opens when a product decision
> and a technical boundary are discovered together. The peaks-modelbank setpoint
> change ($10 → $5, single-operator, no default report threshold) is the measured
> case: PRD and RD each reworked a round because neither side had a place to put
> an unresolved question before freezing.

## Why a window, not a hand-off

A one-way PRD handoff → RD tech plan assumes the product requirement is already
stable. When a requirement change moves a technical boundary (a budget default, a
data source, an identity model), the assumption is false: RD discovers the
collision only after the handoff is sha256-locked, and the correction re-opens
product acceptance. The window makes that discovery an explicit artifact instead
of an informal message.

## The artifact: `spike-<rid>.md`

Both roles write the SAME file at
`.peaks/_runtime/<sessionId>/prd/spike-<rid>.md` (it is the shared co-design
record, not a role-private note). Minimum shape:

```markdown
---
rid: <rid>
session: <sessionId>
status: open            # open | converged
openedAt: <ISO-8601>
---
## Product questions
- [P1] <question> — owner: prd | rd — status: open | resolved | deferred

## Technical questions
- [T1] <question> — owner: prd | rd — status: open | resolved | deferred

## Decisions
- <decision> — evidence: <link or measured result>
```

A question is never deleted to make the file look converged; it becomes
`resolved` (with a decision) or `deferred` (with an owner and a trigger).

## Convergence check (BLOCKING before either side freezes)

Run the convergence-check before the PRD handoff is frozen and before RD locks
its spec:

1. every `[P*]` / `[T*]` entry is `resolved` or `deferred` — zero `open`;
2. every resolution names the artifact it changed (PRD acceptance criterion,
   contract field, migration, or UI state);
3. `status: converged` is written only after both roles read the same file;
4. a deferred item names the trigger that re-opens the window.

## Parallel explore, serial freeze

- **Parallel explore.** PRD may draft acceptance while RD drafts the technical
  shape; both write open questions into `spike-<rid>.md`. Neither side treats
  the other's draft as final.
- **Serial freeze.** Freezing is one-way and ordered: product acceptance freezes
  first (the immutable PRD handoff), then RD locks the technical spec. A window
  that is still `open` blocks the freeze; a `converged` window is the evidence
  that the two drafts agree.

## Parallel development after the freeze

Once both sides are frozen, the anti-corruption layer carries the parallel work:
a **shared contract** package is the single source of truth, the **generated
mock** is derived from that contract, and the **contract diff** gate runs in CI
so a mock or consumer that drifts from the contract fails before merge. The RD
side owns the five ACL rules — see
`../../peaks-rd/references/frontend-acl-mapper.md` §"Five ACL rules (shared contract)".

## Relationship to the immutable handoff

This window does NOT replace the immutable handoff; it is the pre-freeze space
that keeps the handoff honest. The handoff remains the post-freeze source of
truth, and `prd handoff init --version <n>` records a superseding version when a
converged decision changes confirmed acceptance.
