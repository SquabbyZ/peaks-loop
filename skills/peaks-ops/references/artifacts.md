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

```markdown
# Deploy and rollback — <service>

- artifact: <build hash or image>
- stages: canary 5% -> 25% -> 100% (or blue-green)
- rollback trigger: <number and window>
- rollback owner: <name>
- freeze window: <when>
- user gate: <the person's verbatim choice>

## Evidence checklist
- [ ] SLO exists: ops/slo-<rid>.md
- [ ] observability exists: ops/observability-<rid>.md
- [ ] rollback rehearsed: <run id or file>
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
