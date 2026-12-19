# Operate artifacts

All under `.peaks/_runtime/<sessionId>/ops/` (runtime, gitignored). Every file carries a
`- evidence:` line per row; a row with no run and no file is `ERROR`, never a pass.

## ops/slo-<rid>.md

```markdown
# SLO — <service>

- owner: <person or team>
- window: 28 days
- error-budget policy: <what freezes when the budget is spent>

| SLI | Formula | Target | Error budget | Burn-rate alert |
|---|---|---|---|---|
| availability | successful requests / total requests | 99.9% | 0.1% | 2% in 1h |
| latency | requests under 300ms / total | 99% | 1% | ... |
```

## ops/observability-<rid>.md

```markdown
# Observability — <service>

| Signal | Type | What it measures (SLI) | Owner | Dashboard |
|---|---|---|---|---|
| request duration | metric | latency SLI | <owner> | <link or file> |
| error log | log | availability SLI | <owner> | <path> |
| traced request | trace | latency, dependency | <owner> | <path> |
```

## ops/deploy-<rid>.md

The post-release ("shift right") checklist lives in this file (or in a sibling
`ops/post-release-<rid>.md`); every row still carries its own `- evidence:` line.

```markdown
# Deploy and rollback — <service>

- artifact: <build hash or image>
- stages: canary 5% -> 25% -> 100% (or blue-green)
- rollback trigger: <number and window>
- rollback owner: <name>
- freeze window: <when>
- user gate: <the person's verbatim choice>

## Rollout stages (shift right)
| Stage | Traffic | Observation metrics | Exit condition (else roll back) | evidence |
|---|---|---|---|---|
| canary | 5% | error rate < 0.1%, core success rate not dropping, p95 latency within target | 1h window meets every threshold -> allow 25% | - evidence: <dashboard link or run id> |
| canary | 25% | same metrics | 2h window meets threshold -> allow 100% | - evidence: <dashboard link or run id> |

## Alert thresholds and notify owner
| Metric | Threshold | Window | Notifies | evidence |
|---|---|---|---|---|
| error rate | > <number> | <window> | <person or pager> | - evidence: <alert rule path> |
| p95 latency | > <number> | <window> | <person or pager> | - evidence: <alert rule path> |
| core success rate / callback success | drop > <number> | <window> | <person or pager> | - evidence: <alert rule path> |

## Post-release inspection (first 30 minutes)
- [ ] core main flow works end to end — evidence: <run id or log>
- [ ] key API response time is normal — evidence: <dashboard snapshot>
- [ ] data stored correctly, no loss — evidence: <query or check output>
- [ ] scheduled jobs fired on time — evidence: <job run id>
- [ ] a row with no run and no file is ERROR, never a pass

## Incident response
- first responder / stop the bleeding: <name>
- localization owner: <name>
- postmortem owner: <name>; first stop the bleeding, then locate, then blameless review

## Rollback / degrade / traffic-shift rehearsal
- rollback rehearsed: <run id or file> — evidence: <log path>
- degrade switch rehearsed: <flag name + run id> — evidence: <log path>
- traffic-shift (canary cut-back) rehearsed: <run id or file> — evidence: <log path>

## Evidence checklist
- [ ] SLO exists: ops/slo-<rid>.md
- [ ] observability exists: ops/observability-<rid>.md
- [ ] rollback rehearsed: <run id or file>
- [ ] alert rules and notify owner recorded — evidence: <path>
- [ ] post-release 30-minute inspection checklist pre-written — evidence: <path>
```

## ops/runbook-<rid>.md

```markdown
# Runbook — <service>

## Severity
| Level | Impact | Page | Response |
|---|---|---|---|
| SEV1 | all users down | <pager> | 5 min |
| SEV2 | partial outage | <pager> | 30 min |

## Steps
1. Check <dashboard signal>.
2. If <symptom> -> run <command> and record the output.
3. Escalate to <owner> when <condition>.

## Postmortem
- timeline, impact, root cause, one action with an owner and a date
- blameless: names the system, never a person
```

## ops/cost-<rid>.md

```markdown
# Cost — <service>

- unit: per request / per tenant / per job
- unit cost: <amount> (source: <bill or dashboard>)
- top drivers: <three>
- reductions: <three, each with a measured estimate and its risk>
```
