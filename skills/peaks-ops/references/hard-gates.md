# Operate hard gates

The production gate is evidence-bound. It opens only when every row below is a measured run or
an existing file; an unrun check is `ERROR`, never a pass.

## Before a production deploy

- [ ] `ops/slo-<rid>.md` exists: the SLI formula, the SLO target and the error-budget policy.
- [ ] `ops/observability-<rid>.md` exists: every SLI has a log, metric or trace signal with an owner.
- [ ] `ops/deploy-<rid>.md` exists: the stages, the rollback trigger (a number) and the rollback owner (a name).
- [ ] The rollback path was rehearsed, and the rehearsal output is recorded.
- [ ] Every rollout stage names its observation metrics and exit condition (for example: canary 5% for 1h with error rate < 0.1%, core success rate holding and latency within target, else roll back).
- [ ] The 30-minute post-release inspection checklist is written before deploy: core main flow, key API response time, data stored correctly, scheduled jobs fired.
- [ ] Key metrics are monitored with alert thresholds and a named notify owner (error rate, latency, core success / callback success, resource usage).
- [ ] Rollback, degrade switch and traffic-shift (canary cut-back) were rehearsed and the outputs are recorded.
- [ ] Incident roles are named: who stops the bleeding first, who localizes, who owns the blameless postmortem.
- [ ] The person chose the deploy window at the gate; the choice is quoted, not paraphrased.
- [ ] No secret, token or customer record appears in a log, artifact or alert.

If any box is unchecked -> the gate stays closed and the missing row is reported by name. STOP:
the LLM does not deploy, publish or release on its own judgment.

## After release and after an incident

- The first 30 minutes after release are checked against the pre-written inspection list; every row carries `- evidence:`, and an unrun row is `ERROR`, never a pass.
- A stage whose exit condition is not met triggers the rollback trigger, not "feels fine, continue".
- The severity is one of the ladder's levels, never "high" or "bad".
- On an incident: stop the bleeding first (rollback / degrade / traffic shift), then localize, then run a blameless postmortem that names the system and the missing guard, not a person.
- The postmortem asks why shift-left missed the risk and how shift-right could have caught it earlier; each action has an owner and a date — an action without both is not an action.
- A retried run that failed twice is an `ERROR`; the fallback is a named owner, not a silent skip.

## The two surfaces that must never be invented

- **An SLO target** with no measured baseline is a guess; mark it `假设` and ask.
- **A cost figure** with no bill or dashboard behind it is a guess; mark it `not measured`.
