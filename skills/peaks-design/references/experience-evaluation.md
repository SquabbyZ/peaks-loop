# Experience evaluation gate (HEART, triangulation, visual principles)

Use this reference when a UI change needs evidence that it is usable, not merely
pretty, or when someone asks "好不好用", "设计评估", "体验指标" or "评审 UXD".
It complements `design-critique.md`: the critique scores a screenshot;
this protocol evaluates the experience against a task, a baseline and evidence.

## When to use

- Before building: validate the concept and the riskiest task with quick evidence.
- During a prototype: run a task-based usability check and record blockers.
- After release: track HEART metrics against a baseline and keep evaluating.
- When a page has a screenshot score but nobody knows whether users finish the task.

Do not use it for a code-only refactor, or when there is no task and no user
surface. Say so and stop.

## HEART in one table

| Dimension | Question | Example signal | Source |
| --- | --- | --- | --- |
| Happiness | Do users feel good about it? | satisfaction rating, complaint themes | survey, interview, feedback |
| Engagement | Do they interact deeply? | sessions per user, key-action count | product analytics |
| Adoption | Do new users start using it? | new-user activation rate, first-task completion | funnel events |
| Retention | Do they come back? | day-7 / day-30 return rate | cohort tracking |
| Task Success | Can they finish the task? | completion rate, time, error rate | task test, replay, logs |

Pick 2–4 dimensions that match the stage. Every number needs a source, a time
window and a baseline or an explicit "no baseline yet". If the project has no
real users yet, label the result **proxy evidence** and use heuristics, a task
walkthrough or a small internal test; never fabricate user numbers.

## Three evaluation stages

1. **Pre-concept evaluation** — before visual design: is the task, mental model
   and flow right? Use scenario walkthroughs, concept tests and expert review.
   Exit: the riskiest task has a clear path and one recorded assumption.
2. **Prototype usability evaluation** — during design or implementation: can a
   real person complete the task? Use task-based tests (5 users is enough for
   qualitative signals), heuristic review and error-path checks.
   Exit: blockers have owner, severity and evidence; no unlabelled guesses.
3. **Post-launch continuous evaluation** — after release: are the metrics moving
   and do users stay helped? Compare against baseline, segment by cohort and
   review complaint/qualitative themes on a fixed cadence.
   Exit: a pass/fail/iterate verdict with numbers, qualitative themes and limits.

## Layered measurement

Do not jump from principles straight to a single score. Keep four layers:

1. **Principles** — the 8 visual principles and interaction laws below.
2. **HEART health** — the selected dimensions with targets and baselines.
3. **Scale and grade** — a defined scale, baseline, grade and comparator.
4. **Task layer** — task success rate, time on task, abandonment, error count,
   SEQ (Single Ease Question) and SUS when a standard score is available, plus
   qualitative quotes/observations.

A grade without a task layer is decoration; a task number without the baseline
cannot tell improvement from noise.

## Triangulation rule

A conclusion needs at least two independent evidence kinds, and all three when
the decision is expensive:

- **Quantitative** — completion rate, time, abandonment, the HEART signal.
- **Qualitative** — observations, quotes, complaint themes, think-aloud notes.
- **Expert** — heuristic/usability review against the principles and state matrix.

If signals disagree, record both sides and mark the result **conflicting**. For
example, a high task-success rate with users saying the flow is tiring or
error-prone is still poor experience: do not average the conflict away. Report
the sample size, task script, date and environment; "users love it" is not data.

## Severity and decision

| Severity | Meaning | Default action |
| --- | --- | --- |
| 0 | no issue | keep |
| 1 | cosmetic, no task effect | backlog |
| 2 | friction, workaround exists | fix in current cycle if cheap |
| 3 | task blocker for some users | fix before release or record waiver |
| 4 | safety/privacy/data-loss blocker | stop and fix now |

A gate verdict is `pass`, `pass with findings`, `iterate` or `blocked`. A missing
measurement is `not measured` (never pass). A blocked evidence source is named
with the reason and the next step.

Example of a valid conclusion: "Task success 78% → 92%, SEQ 4.6 → 2.7; qualitative
notes show the old step order caused backtracks; expert review finds no severity
3–4 issue. Verdict: pass." Example to reject: "Looks much better after the
redesign" — no task, no sample, no baseline.

## Eight visual principles checklist

Use this lightweight checklist before or alongside the numeric evaluation. Each
line asks for a visible observation, not a preference:

- **Alignment** — edges and columns line up; no purposeful misalignment without reason.
- **Balance** — visual weight is distributed for the task; primary content does not tip the page.
- **Hierarchy** — the eye lands on the primary object first, then secondary, then tertiary.
- **Proximity** — related elements are close; unrelated groups are visibly separated.
- **Contrast** — key text, controls and states are distinguishable; contrast is measured.
- **Repetition** — tokens, components and interaction patterns repeat consistently.
- **Whitespace** — breathing room separates groups; density is chosen for the page type.
- **Color** — color has a role (state, emphasis, series); it is not decoration for every card.

These principles extend the eight critique dimensions; they do not replace the
measured inventory or the design gate.

## State coverage matrix

Every task surface must account for these states when they can occur:

| State | Required evidence |
| --- | --- |
| Empty / first use | designed empty state and first action |
| Loading | skeleton/spinner/label, no layout jump |
| Error / partial failure | what failed, what to do next, recovery path |
| Disabled / read-only | why unavailable and how to enable |
| Hover / focus / pressed / selected | visible feedback and keyboard focus |
| Permission / login wall | safe handoff without losing work |
| Offline / timeout / retry | bounded retry, duplicate-submit protection |
| Long content / narrow screen | wrapping, truncation, responsive rule |

A missing state that the task can reach is a finding; state it with severity.

## Workflow

1. **Pick the stage and task** — write the one task the evidence must cover and
   the stage (pre-concept, prototype, post-launch).
2. **Select 2–4 HEART dimensions** — name the metric, source, time window and
   baseline; mark unknown baselines as `no baseline yet`.
3. **Run the evidence** — task walkthrough, prototype test, analytics extract or
   expert review; keep the six-question evidence log per finding (what happened,
   evidence, cause hypothesis, next verification, fix scope, closure rule).
4. **Complete the checklists** — 8 visual principles and state coverage matrix;
   mark `not applicable` with a reason instead of silently skipping.
5. **Triangulate and grade** — combine quantitative, qualitative and expert
   evidence; record conflicts; compute severity 0–4.
6. **Write `design/experience-eval-<rid>.json`** — schemaVersion 1, surface,
   stage, task, proxyEvidence, highStakes, metrics (2–4 HEART dimensions with
   baseline/current/target/source), evidence kinds (quantitative/qualitative/
   expert), principles (all 8), states (all 8), findings (severity 0–4), conflicts,
   limitations and verdict — then validate it with the deterministic check:
   `peaks design experience-check --project . --input design/experience-eval-<rid>.json --json`.
   A non-zero result is a contract failure, not a pass; fix the listed errors.
7. **Bring the person one plain choice** — accept, iterate on the top finding, or
   stop and record the limitation. The LLM writes the artifact; the person picks.

The check enforces: 2–4 unique HEART dimensions; at least two evidence kinds
(three when `highStakes` is true); `proxyEvidence: true` when a baseline says
`no baseline yet`; all 8 principles and 8 states present; `pass` has no
findings/states/conflicts; `pass-with-findings` has only low findings and no
missing state/conflict; `iterate` needs a finding/missing state/conflict and no
severity-4; `blocked` requires severity-4. Evidence file paths, when present,
must exist inside the project root.

## Artifact outline

```json
{
  "schemaVersion": 1,
  "surface": "checkout",
  "stage": "prototype-usability",
  "task": "complete checkout with a saved card",
  "proxyEvidence": true,
  "highStakes": false,
  "metrics": [
    {
      "dimension": "task-success",
      "metric": "completion rate",
      "baseline": "no baseline yet",
      "current": 0.92,
      "target": ">= 0.90",
      "source": "task walkthrough, 5 participants"
    },
    {
      "dimension": "happiness",
      "metric": "SEQ",
      "baseline": "no baseline yet",
      "current": 2.7,
      "target": "<= 4",
      "source": "post-task question"
    }
  ],
  "evidence": [
    { "kind": "qualitative", "summary": "two users backtracked on the address step" },
    { "kind": "expert", "summary": "heuristic review: no severity 3-4 issues" }
  ],
  "principles": {
    "alignment": "ok",
    "balance": "ok",
    "hierarchy": "ok",
    "proximity": "ok",
    "contrast": "ok",
    "repetition": "ok",
    "whitespace": "ok",
    "color": "ok"
  },
  "states": {
    "empty": "not-applicable",
    "loading": "covered",
    "error": "covered",
    "disabled": "covered",
    "hover-focus": "covered",
    "permission": "not-applicable",
    "offline": "covered",
    "long-content": "covered"
  },
  "findings": [],
  "conflicts": [],
  "limitations": ["5 participants; proxy evidence only"],
  "verdict": "pass-with-findings"
}
```

## Failure branches

- If there is no real user or baseline -> label the result `proxy evidence` and
  never present it as a production metric; fall back to heuristic + task
  walkthrough.
- If quantitative and qualitative evidence conflict -> mark `conflicting`, keep
  both, and propose the next verification; never average them into a pass.
- If a source is unavailable -> mark `not measured`, name it and the next step;
  never treat missing data as a pass.
- If the page is only a static prototype with no task path -> use the concept
  stage and say the task layer is unmeasured.
- If the person asks for a verdict without evidence -> offer the smallest task
  check or expert review that would produce evidence; do not invent numbers.

## Hard rules

- Never fabricate HEART numbers, user quotes, sample sizes or baselines.
- Never let a screenshot critique score substitute for task-level evidence.
- Never collapse conflicting quantitative/qualitative signals into one average.
- Never make this advisory evidence override `peaks design check --gate`; the
  gate's deterministic verdict still decides.
- Never require the person to type a CLI command or hand-author a measurement
  file; the LLM reads/writes the evidence on their behalf.
