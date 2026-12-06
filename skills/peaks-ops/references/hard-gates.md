# Operate hard gates

The production gate is evidence-bound. It opens only when every row below is a measured run or
an existing file; an unrun check is `ERROR`, never a pass.

## Before a production deploy

- [ ] `ops/slo-<rid>.md` exists: the SLI formula, the SLO target and the error-budget policy.
- [ ] `ops/observability-<rid>.md` exists: every SLI has a log, metric or trace signal with an owner.
- [ ] `ops/deploy-<rid>.md` exists: the stages, the rollback trigger (a number) and the rollback owner (a name).
- [ ] The rollback path was rehearsed, and the rehearsal output is recorded.
- [ ] The person chose the deploy window at the gate; the choice is quoted, not paraphrased.
- [ ] No secret, token or customer record appears in a log, artifact or alert.

If any box is unchecked -> the gate stays closed and the missing row is reported by name. STOP:
the LLM does not deploy, publish or release on its own judgment.

## After an incident

- The severity is one of the ladder's levels, never "high" or "bad".
- The postmortem is blameless: it names the system and the missing guard, not a person.
- Every action has an owner and a date; an action without both is not an action.
- A retried run that failed twice is an `ERROR`; the fallback is a named owner, not a silent skip.

## The two surfaces that must never be invented

- **An SLO target** with no measured baseline is a guess; mark it `假设` and ask.
- **A cost figure** with no bill or dashboard behind it is a guess; mark it `not measured`.
