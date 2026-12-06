# First-pass quality — feedforward before the LLM writes

The 1000-line function is not proof that the model is weak. It is proof that the
model optimized for "make it run" because no one gave it a constraint it had to
satisfy before writing. Lint then caught it; the tokens were already spent.

**100% elimination is unrealistic. The win is lowering the probability and the
cost of rework.**

## Why it happens

- The LLM is a local optimizer: it produces the next token that makes the
  current step work, not the token that satisfies a global boundary.
- A post-hoc sensor (lint, tests, review) sees the defect after the generation.
- Without a definition of done, the "shortest path to working" is a large
  function, duplicated logic, or a happy-path-only implementation.
- The rework is not free: tokens, latency, review attention, and a habit of
  "write bad, then fix".

## The feedforward contract

Before the first edit, write a short quality contract. It is not a design
document; it is the boundary the generator must respect.

```text
Scope:        one job for this function/module, and what is explicitly out
Inputs:       types, validation, error paths
Outputs:      success shape, error shape, side effects
Size budget:  e.g. no function over 40 lines; split by responsibility
State:        empty / loading / error / partial / disabled (UI) or not-found /
              conflict / retry (API)
Tests first:  the acceptance cases and the failure cases
Non-goals:    what this slice will not do
Naming:       domain terms, no generic helper names
```

Keep it short. A contract a person cannot read in a minute is already too long.

## How it connects to RD / Build

- **Before Build:** write the contract to
  `.peaks/_runtime/<sessionId>/rd/quality-contract-<rid>.md` with a
  `## Quality contract` section: scope, inputs, outputs, size budget, states,
  tests first, non-goals. Write it into the RD request too; the RD sub-agent
  treats it as a constraint, not a suggestion. It is a hard `rd:qa-handoff`
  prerequisite from v5.1.0; before that release a missing file is the named
  `QUALITY_CONTRACT_GRACE` warning.
- **During Build:** the first version must fit the boundary; if it cannot, stop
  and change the contract explicitly, not silently.
- **After Build:** evaluate with tests, lint, mutation, performance budget and a
  review. A missing run is an ERROR, never a pass.
- **After the slice:** record whether the contract prevented rework; feed the
  result back into the next contract.

## Token / quality / efficiency

The cheapest refactor is the one that never happens. A 20-line contract plus a
test-first acceptance case is usually cheaper than generating 1000 lines,
linting, splitting, re-testing and re-reviewing. The goal is not "no feedback";
it is "feedforward for the predictable, feedback for the unpredictable".

## Anti-patterns

- "We will refactor it later" as the default plan.
- Lint as the only quality gate (it is a post-hoc sensor).
- A contract so detailed it becomes a second implementation.
- Over-abstraction before the second use case exists.
- Treating a green test run as a pass when the risky path was never exercised.
