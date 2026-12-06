# The builder loop — seven stages, artifacts and gates

Roles are fusing, not disappearing. A builder is several disciplines' methods
recombined in one person. In the fusion phase the risk is not "cannot write
code"; it is **a handoff without a shared quality language**. Evaluation is that
language.

```text
Discover  -> Define -> Design -> Build -> Verify -> Operate -> Learn/Sell
```

## Stages

| Stage | Question | Artifacts | Gate |
| --- | --- | --- | --- |
| **Discover** | Who has what job, and what do they use today? | JTBD interview notes, opportunity solution tree, alternative map | The job and the alternative are named; the riskiest assumption is stated |
| **Define** | What exactly will we build, and what is success? | Lean Canvas, positioning, success metric, non-goals, acceptance criteria | A measurable outcome and a non-goal exist |
| **Design** | What should it feel like, and what must stay consistent? | Design critique scorecard, three directions, design tokens, state matrix | The person picks a direction; the before/after is explicit |
| **Build** | What are the boundaries and the quality contract? | DDD context map, API contract, data model, ADR, quality contract | The contract exists before the first edit; boundaries are testable |
| **Verify** | What evidence proves it works and does not regress? | Test strategy, risk matrix, contract/mutation tests, performance budget, security review | Risky surfaces have evidence; a missing run is an ERROR |
| **Operate** → `peaks-ops` | How do we know it is healthy, and how do we recover? | SLO catalogue, dashboards, runbook, progressive delivery, incident review | SLI/SLO + rollback exist before release |
| **Learn/Sell** → `peaks-sell` | Do users retain, pay and recommend? | Retention/PMF dashboard, pricing test, GTM plan, unit economics | A real user signal, not a demo |

## B2B hard gates

Add these to the relevant rubric: **multi-tenancy, RBAC/permissions, audit log,
SLA, integration/API, data migration, security review, procurement/trust.** They
are not optional polish; they are the entry ticket.

## A ModelBank-style diagnosis

When a product "works but has no market", ask six questions before adding a
feature:

1. Who has which specific job? What do they use today?
2. Why switch now? What is the wedge?
3. Where do the first 10 users come from?
4. Which three dimensions must be 10/10? Which can pass at 6?
5. Does one end-to-end vertical slice run (UI → API → DB → auth → tests →
   observability → deploy)?
6. What do five real users do after using it — retain, pay, recommend?

If 1–3 are weak, the product is pre-PMF; the next move is discovery, not more
code. If 4–5 are weak, the quality bar is undefined; use the scorecard. If 6 is
weak, the distribution or the job is wrong.

## The 90-point path

1. Pick the narrowest ICP and job.
2. Define the three dimensions that must be 10/10 for that job.
3. Use 2–3 reference products as anchors.
4. Audit the current state; fix the bottom two dimensions first.
5. Re-measure after each change; keep the before/after.
6. Stop when the target is met or the next change has diminishing returns.

The person only chooses the direction and accepts the risk; the LLM runs the
commands and writes the evidence.
