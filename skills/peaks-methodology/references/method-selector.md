# Method selector — ask five questions, recommend one stack

The selector is not a quiz. It is a way to stop the person from applying a mature
platform methodology to a 0→1 problem, or a growth method to a one-way-door data
migration.

## Five questions

Ask with `AskUserQuestion` (or let the person describe in their own words):

1. **Stage** — 0→1, PMF, scale, mature.
2. **Market** — B2B, B2C, internal tool.
3. **Risk** — reversible (two-way door) or irreversible (one-way door:
   data model, public API, pricing, brand).
4. **Constraint** — time, team size, compliance/security.
5. **Artifact** — page, API, data model, ops, business model, or LLM code pass.

Then name **one primary stack**, **two supporting methods**, and the **next three
artifacts**. Do not dump the whole map.

## Decision table

| Situation | Primary stack | Next three artifacts |
| --- | --- | --- |
| 0→1, unclear need | JTBD + Continuous Discovery (OST) + Lean Canvas | JTBD interview notes, opportunity solution tree, assumption map |
| Existing product, new requirement | Current-state audit + design critique + risk-based tests | Baseline score, three directions, risk matrix |
| Page feels ugly / beginner | Design critique (8 dimensions, 3 directions) | Scorecard, three directions, before/after checklist |
| API/backend change | DDD boundaries + API contract + contract tests | Context map, OpenAPI contract, ADR |
| Data model / migration | ERD + access-pattern matrix + expand-contract | ERD, migration/rollback plan, backup/retention policy |
| Ops/reliability | SRE (SLI/SLO/error budget) + observability + progressive delivery | SLO catalogue, runbook, dashboard |
| Business model / pricing | Lean Canvas + positioning + pricing test | Lean Canvas, positioning statement, willingness-to-pay test |
| LLM writes a bad first pass | Feedforward quality contract + acceptance tests + evaluation | Contract, tests, evaluation scorecard |

## Meta-rules

- **Cynefin:** clear → best practice; complicated → expert analysis; complex →
  probe-sense-respond; chaotic → act-sense-respond. Product work is mostly
  complex; architecture is mostly complicated; incidents can be chaotic.
- **Stage:** 0→1 uses Lean/JTBD/OST; after PMF, switch to retention, pricing and
  GTM; scaling justifies microservices/platform engineering; maturity justifies
  refactoring and optimisation.
- **Reversibility:** one-way doors get heavier methods and more evidence; two-way
  doors get cheap experiments.
- **Default to boring:** modular monolith, one database, synchronous calls, a
  simple stack; escalate only when organisation, scale or evidence forces it.
- **Context beats fashion:** a framework that worked elsewhere is a hypothesis,
  not a default.

## Output shape

```text
Stage / market / risk:
Primary stack:
Supporting methods:
Next 3 artifacts:
Evidence each artifact needs:
What we are deliberately not doing yet:
```

The last line is important: naming what not to do is part of the method.
