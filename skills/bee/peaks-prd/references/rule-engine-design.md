# Rule engine design (when a requirement is decision-heavy)

Use this reference when a PRD turns business decisions into configurable rules (pricing,
routing, eligibility, approval, risk scoring, loan/order policy). The value is moving
the decision safely to the business side with versioning, rollback and traceability —
not "writing fewer if-else". Do not introduce a rule engine when the decisions are rare
and rarely change; a small typed function is cheaper and clearer.

## Four modules

1. **Rule model** — the smallest complete rule element: name, target object, fact data,
   condition (field + operator + threshold), action, priority, effective time, rule set
   and decision table. Define operators and types once; do not let each rule invent its
   own expression syntax.
2. **Configuration console** — business users pick fields/operators/thresholds through a
   dropdown or decision table; product-level rule sets are shown in business language.
   Permission, approval and audit are part of the console, not an afterthought.
3. **Execution engine** — evaluate against the declared fact object; define conflict
   resolution (priority/order), hit explanation (which rules matched and why), and the
   output action. Decide sync vs async, batch mode, idempotency and degraded behavior
   (what happens when a fact source times out) before implementation.
4. **Governance** — version, gray release, rollback, approval, permissions and an
   execution log are four separate capabilities (plus change history). A sensitive rule
   (money, credit, personal data) has its own approver; rollback restores the previous
   version, not just the previous YAML text.

## PRD six-step checklist

1. **Identify the decision point** and its boundary: what is a rule vs what is code
   (fixed computation), what is data vs what is policy.
2. **Abstract the rule elements** (the table above); collect the facts and their
   freshness. A rule cannot use a fact the system cannot supply reliably.
3. **Express in layers** — business dropdown (who/what), product decision table (the
   combinations), developer DSL (only where expression power is truly required).
4. **Design the execution path** — sync/async, batch, conflict policy, idempotency,
   fallback and the API/event contract; name the observable error for a failed rule.
5. **Design governance** — version, gray percentage/cohort, rollback, approval,
   permission and the audit log; include who can publish a sensitive rule.
6. **Monitor and retire** — hit rate, failure rate, latency, gray comparison, rule
   usage; low-use and expired rules enter a revisit/retire queue. Do not let stale rules
   accumulate silently.

## Explosion control and rollout

- **Avoid thousands of hand-written rules** — factor thresholds into parameters, use
  decision tables for enumerated combinations, group by domain and prune unreachable
  rows. A table with duplicate or overlapping rows is a defect, not flexibility.
- **Gray release** — start with 5–10% of traffic/orders, compare the business outcome
  (for example approval rate, manual review rate, 7-day overdue rate for a loan policy;
  fulfillment/misroute/complaints for logistics) against the control, then expand. A
  lower approval rate with a better overdue rate can be the intended trade-off; a
  single metric is not the decision.
- **Explain each hit** — every decision returns the matched rule ids, fact values,
  thresholds and timestamp; a black-box rejection cannot be supported or appealed.
  Store the explanation with the decision record under the project's retention rules.
- **Idempotency and replay** — publishing a rule version is idempotent; an old decision
  can be replayed with the rule version and facts recorded at that time. A rolling
  change without a version pin makes incident analysis impossible.
- **Not always an engine** — if decision frequency and change frequency are low, a typed
  code path plus a config value is better. Record why a rule engine was chosen (or
  rejected) in the PRD decision log, with the reversal trigger.

## Acceptance cases to write in the PRD

- Two rules both match → the declared priority/conflict order wins and both hit ids are
  explained.
- Missing/stale fact → the declared fallback/deny/manual-review path runs; no silent
  default-allow.
- Publish a new version on 10% traffic → the control path is unchanged; rollback restores
  the old version for all traffic.
- An unauthorized user cannot edit/publish a sensitive rule; the audit log records who,
  when, old value and new value.
- The same input/rule version produces the same decision (idempotent replay), including
  after a restart.
- A rule that becomes unreachable or has zero hits is flagged for review; deleting it
  leaves no broken references.

## Sources

- 《规则引擎从 0 到 1 设计指南：B 端产品经理建议收藏》 (2026-11-12) https://mp.weixin.qq.com/s/XUe0oVYliU2HSdAIYwM4iw
