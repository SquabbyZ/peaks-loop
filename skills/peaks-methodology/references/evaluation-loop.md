# Evaluation loop — sensor, comparator, actuator, feedback

Evaluation is not "give the model a score". It is how a person makes a judgment
cheaper: it turns taste, experience and intuition into signals that can be
decomposed, compared, stopped and communicated.

## The loop

```text
target (rubric / 90-point anchors)
   -> sensor (tests, screenshots, users, metrics, SLOs)
   -> comparator (target vs actual -> gap)
   -> actuator (prioritized change)
   -> re-measure
```

A missing sensor is an open loop: you change things but cannot tell whether they
improved. A missing comparator is worse: you cannot tell what "better" means.
**A missing process is an ERROR, never a pass.**

## Judgment cost

| Cost | Without a rubric | With a rubric |
| --- | --- | --- |
| Search: where to look | scan by feel | a fixed set of dimensions |
| Compare: what good looks like | vague memory | 1–5 anchors + 2–3 reference products |
| Stop: when is it done | change until afraid | 90 = weighted ≥ 4.5 and no dimension < 3 |
| Communicate: convince others | "I think" vs "I think" | one shared scorecard |
| Verify: is the LLM right | cannot tell | evidence list + a re-scorable score |

## The 90-point scorecard

90 is not "every dimension is 90". It is "the dimensions that carry this artifact
have no fatal weakness". Use a page-type / artifact-type preset; state it.

**B2B workbench / dashboard**

| Dimension | Weight |
| --- | ---: |
| Hierarchy | 20 |
| Density | 15 |
| States | 15 |
| Spacing | 15 |
| Type | 10 |
| Color | 10 |
| Alignment | 10 |
| Accessibility | 5 |

**Marketing / display page**

| Dimension | Weight |
| --- | ---: |
| Hierarchy | 20 |
| Type | 20 |
| Color | 15 |
| Spacing | 15 |
| Alignment | 10 |
| Accessibility | 10 |
| Density | 5 |
| States | 5 |

Weighted score = `sum(score × weight) / 5`. 90+ requires weighted ≥ 4.5 and every
dimension ≥ 3. A 70 is a competent baseline; a 50 is a beginner/default page; a 30
is broken.

## Feedforward + feedback

Feedback corrects after the error; feedforward prevents it. Both are required.

- **Feedforward:** a quality contract before generation — boundaries, size
  budget, acceptance tests, error/empty/loading states, naming, non-goals.
- **Feedback:** tests, lint, mutation, screenshots, users, SLOs — after generation.
- The 1000-line function is a feedforward failure: lint is a post-hoc sensor, and
  the tokens are already spent. See `first-pass-quality.md`.

## Human-facing output is HTML

The machine copy is JSON (and Markdown where a skill needs it). The person reads a
**self-contained HTML report**: score table, top three findings, exactly three
directions, before/after. Inline CSS only; no external assets, remote fonts,
scripts or hosted pages. A local file is enough.

The generic CLI is
`peaks evaluate --project <path> --preset <preset> --input <review.json> [--out <path>] [--json]`
(the LLM runs it). It writes `design/evaluation-<yyyy-mm-dd>.md` and its
self-contained `.html` sibling; `--out` overrides the base. Six presets share the
same 1–5 anchors and a weights-sum-100 table:

- `product` — job_clarity, segment, wedge, pmf_evidence, positioning, feasibility
- `design` — hierarchy 20, density 15, states 15, spacing 15, type 10, color 10, alignment 10, accessibility 5
- `engineering` — boundaries, tests, security, performance, operability, maintainability
- `data` — model_integrity, access_patterns, migrations, tenancy_audit, backup_dr, data_contracts
- `ops` — slo, observability, deploy_rollback, incident, security_supply_chain, cost
- `business` — icp, positioning, pricing, gtm, unit_economics, retention

`peaks design critique` remains the screenshot-critique surface, writing
`design/critique-<rid>.md` plus `design/critique-<rid>.html`.

## Evidence rules

- Every score cites one visible observation or one measured fact.
- A pass-rate metric and a confidence signal are different numbers: a pass is not evidence without the original expectation, the action, the assertion and the same run's logs or screenshots; a model's score of its own work is not evidence. When evidence is insufficient, record uncertainty instead of forcing a verdict.
- For a multi-step generative pipeline, cite the node the observation came from (input, output, latency, tokens, cost); a comparator attached to the wrong node reports a misleading score. Tracing records what happened; evaluation judges whether a change improved it.
- A dimension that cannot be judged from the available evidence goes into
  `limitations`; it does not get an invented score.
- The person picks the direction; the LLM never picks for them.
- Exactly three directions on this surface: conservative / balanced / bold. Six
  style directions belong to the design direction matrix, not the critique.
- The score is advisory, not a gate. A deterministic gate still needs its own
  evidence.
