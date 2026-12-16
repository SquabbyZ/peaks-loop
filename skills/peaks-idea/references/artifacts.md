# Idea artifacts

All under `.peaks/_runtime/<sessionId>/idea/` (runtime, gitignored). Never commit them; the PRD
and design artifacts come later.

## brief-<rid>.md

```markdown
# Idea brief — <title>

- mode: toC | toB | toG
- mode evidence: <one line>
- confirmed by: <person, date>

## Fact list
- <fact> — said by <who>, source <where>   (mark unmentioned facts as "未提及")

## Doubts
- <inference> — basis: <why the LLM inferred it> — status: open | resolved

## Five-field table
| Field | Content |
|---|---|
| Who raised it | requester / business owner |
| Verbatim | "..." |
| Scenario | who, when, stuck where |
| Acceptance | one checkable condition |
| Not doing | what this version excludes |

## Readiness (six dimensions)
| Dimension | Status | Note |
|---|---|---|
| business goal | confirmed / to confirm / not applicable | ... |
| business scenario | confirmed / to confirm / not applicable | ... |
| business object | confirmed / to confirm / not applicable | ... |
| business rules | confirmed / to confirm / not applicable | ... |
| system collaboration | confirmed / to confirm / not applicable | ... |
| acceptance criteria | confirmed / to confirm / not applicable | ... |

## Value judgment
- evidence chain: who / scenario / frequency / workaround / loss / result metric
- layers: pain (confirmed / unverified / false) · result (perceptible / not yet) · stage (matches / conditional / not now)
- score (when used): seven dimensions with evidence, or "not used"
- verdict: do now / conditional / not now / to be verified — with the reason

## Handoff to peaks-prd
- one paragraph: the problem, the confirmed scope, the acceptance
- five-state page list: empty / loading / error / no permission / over-limit
- open doubts: each one, or "none"; a doubt may cross only with the person's explicit
  acceptance recorded here (accepted by: <person, date>) — never silently carried
```

## model-<rid>.md

```markdown
# Model — <title>

## Perspectives
- process: <the flow in one paragraph>
- data: <entities and relations>
- role: <who does what>

## Entities (≤15)
| Entity | Identity | States | Abnormal paths |
|---|---|---|---|
| ... | id | ... | cancelled / stuck / returned |

## Data-flow impact
| Change | Boxes touched | Small? |
|---|---|---|
| ... | ... | yes / no (re-estimate) |

## Rules
- validation: ...
- flow: ...
- business logic: ...
- exception: ...
```

## mvu-<rid>.md

```markdown
# Minimum value units — <title>

## Cut
| MVU | Independently shippable | Value experience | Smallest set |
|---|---|---|---|
| MVU 1 | ... | ... | ... |

## Priority
| Requirement / MVU | Business value | Compliance | Cost | Strategy | Score | Reason |
|---|---|---|---|---|---|---|
| ... | 0–3 | 0–3 | 0–3 | 0–3 | sum | ... |

## Roadmap
- first: <the dense line>
- then: ...
- never (this round): <the not-doing list>
```

## Handoff rules

- `peaks-prd` reads the handoff section of the brief; it does not re-read the whole model.
- `peaks-design` reads the five-state list; it turns states into screens, not the other way.
- If a doubt is still open at handoff, it is named in the handoff, never silently dropped.
