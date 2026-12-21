# Requirement readiness checklist — six dimensions before development

Use before confirming that a requirement is clear enough to build (step 3 of the idea
flow, and the `full` route of the fast lane). It is not a document-completeness contest;
it is a quick check for omissions that change system behaviour.

## Why a complete document is not the same as a clear requirement

A written document, a drawn flow and a signed prototype prove that analysis produced
deliverables. They do not prove that the rules under different business conditions were
confirmed. "The system closes the exception ticket automatically" leaves open: what
counts as handled, whether a quality approval or an effectiveness check is needed, what
happens when verification fails, and whether a closed item can reopen. Without answers,
development fills the gaps with guesses.

## The six dimensions

| Dimension | Core question |
|---|---|
| Business goal | Is the problem to solve and the expected result clear? How do we know the goal was reached? |
| Business scenario | Are the normal, special and abnormal scenarios identified? |
| Business object | Are the core objects, their relations and their states clear? |
| Business rules | Are trigger conditions, decision logic, limits and rule conflicts clear? |
| System collaboration | Are system responsibilities, data ownership, exchanged information, failure handling and impact on existing behaviour clear? |
| Acceptance criteria | Is there a verifiable expected result for each key scenario? |

## Status per dimension — only three values

- **Confirmed** — an explicit conclusion, agreed with the owner.
- **To confirm** — the problem is found, the answer is not yet given.
- **Not applicable** — analysed and genuinely not involved in this requirement.

Never mark an unclear rule as confirmed to make the table look complete. When any row is
**to confirm**, decide whether it affects the current design or development: a key rule
blocks confirmation; a detail that does not affect current work may continue with a named
owner and a confirmation date.

## Depth matches complexity and risk

A page that only displays data does not need cross-system analysis. A requirement that
changes state, makes approval decisions, deducts stock or moves data across systems gets
the deeper pass. The judgement of when to go deep and when to stay simple is the point.

## Questions that usually expose a missing answer

- What counts as "done" for a state change, and who confirms it?
- Which fields change — display only, or the stored data and keys too?
- Do history records keep the old value?
- Who is allowed to do it, and is the permission the same for every role?
- What happens on failure, and can it be rolled back?
- Which system owns the data, who executes the rule, and what happens when a call fails or
  data is out of sync?

## Check the basis of a judgement (凭什么)

Separate what was observed from what was felt and what was guessed: a **fact** is what
happened, a **feeling** is a subjective reaction, a **guess** is an inference. Then name
what the judgement rests on — one of three bases:

- **Evidence (循证):** is the supporting evidence solid and traceable to its source?
- **Precedent (循例):** does a past example or rule match this situation, or is it being
  copied where the conditions differ?
- **Situation (循情):** do the current conditions allow the old rule or precedent to apply?

Any conclusion has a scope of application: an experience worth referencing is not a
binding rule for every case, and a rule worth respecting may still meet a real difference.
A judgement whose basis cannot be named stays **to confirm**, not confirmed.

## Decision layer and responsibility boundary

Before the form is closed, check what decision the requirement asks the team to own:

- **Three shifts** — problem: a one-sentence request → whose constraint is really
  blocked; responsibility: "finish it" → "do it / how much / when"; time horizon: this
  version → will it still be used in a year. A row that only describes a deliverable
  without the judgement behind it is still an execution request.
- **Three layers in parallel** — executor (clarify the interface and acceptance),
  architect (make the problem small, generalise the solution, deliver the domain model,
  capability map and reuse boundary), planner (choose where to spend capacity and deliver
  a roadmap, trade-off ledger and shared understanding; owning a wrong bet is part of the
  role). Do not silently do the planner's job in a task list.
- **Three self-check signals** — "guessing what they want", "finishing someone else's
  hand-off", "changing the details without changing the premise". Two signals mean the
  conversation should return to the decision layer instead of polishing the deliverable.
- **Evidence rule** — the basis for "should be done this way" and for "actually done
  this way" is different: use first-hand, traceable evidence; do not reuse a stale or
  third-hand statement. For a prototype/page, be able to say whose step it saves and what
  happens without it; otherwise review becomes taste. Ask which decision the person is
  actually making and what they would have to believe for it to be right.

Do not add a new requirement or scope by reading this checklist; use it to challenge the
premise and record the basis (or mark it to confirm) before moving to the PRD.

## How it connects to the rest of this skill

- The readiness table sits beside the five-field confirmation table in `brief-<rid>.md`:
  the five fields say what the requirement is; this table says whether the rules behind it
  are settled.
- An unresolved row becomes a **doubt** with its basis, never a silently filled fact.
- The acceptance row uses the calibration pairs in the requirement-examples reference beside this file.

## Sources

Distilled from the maintainer's collected articles (2026-12-16): 需求已经说清楚了吗？我会用这张检查表再确认一次,
口头需求 vs 书面需求.
Basis-of-judgement section added from 是什么→为什么→凭什么→要什么 (2026-12-17)
https://mp.weixin.qq.com/s/qMRG_3BuoeYDIvmaP0l0LQ.
Decision-layer section added from 《大厂产品经理成长指南（上）：从执行到决策的认知升级》 (2026-12-09)
https://mp.weixin.qq.com/s/Wm9TB6VRgVXx5WyOM25iOA.
