# Race-idea quick reference

## Compact table

| Field | One line |
|---|---|
| Who raised it | requester and business owner |
| Verbatim | the original sentence, unchanged |
| Scenario | who, when, stuck where |
| Acceptance | one condition someone else can check |
| Not doing | what this version excludes |

## True/false tests

Ask all four; a "no" to any is a reason, not a veto — say which one failed.

1. **Goal** — does it move a goal the person can name?
2. **Common need** — do others have the same problem, or is this one voice?
3. **Existing solution** — is there already a way to solve it (including "do nothing")?
4. **Willingness** — does the person actually want to solve it, or only to be heard?

## Evidence chain (before any verdict)

A request is not proof of value. It is **to be verified** until it has: who is affected and
in which scenario; how often (ideally the most recent time); the current workaround and why
it is not enough; the loss if unsolved; the result metric that must improve.

Evidence strength: L1 fact (order, payment) > L2 behaviour (trial, lead, pilot, an observed
past event) > L3 attitude ("interested") > L4 assumption. "Interested" is L3 attitude, not
validated demand. Keep raw signals separate from weights; a weight from interviews is an L3
hypothesis with its invalidation condition. Ask what happens today, which step costs most,
and what must happen at the promised date (demo, promise, or real delivery).

## Three-layer value judgment (compact)

Full rubric: `value-judgment.md`.

1. **Real pain** — role + scenario + recent/repeated occurrence + workaround + loss. Missing
   elements → unverified, not confirmed. Ask about the current state and the most recent
   event; avoid "would this help?".
2. **Perceptible result** — observable + subject + context + baseline. Shape: in `<context>`,
   `<object>` changes `<measure>` in `<direction>`. "More reasonable" is not a result.
3. **Input/output matches this stage** — one-time + rollout + ongoing cost against the return
   and its payback window; plus opportunity cost. Two of the three questions unclear → do
   not promise must-do.

Seven-dimension score when the request would be routed as "must do": market opportunity,
competition, feasibility, moat, total cost, profit and return, strategic fit (1–5 each, with
evidence). Any fatal line → not do (or verify only). No fatal line + at least two dimensions
≥ 4 + cost and profit ≥ 3 → worth doing. Otherwise conditional, with the evidence to gather
and a review date. Never average away a fatal line or "profit = 1".

Calibration pairs: `requirement-examples.md`.

## Pseudo-requirement disguises (compact)

Name the disguise, ask its falsifying question, decide by evidence; evidence supplied →
back to the three layers, otherwise "to be verified" (smallest check) or "not now".

- **Benchmark anxiety** — "a competitor has it": how do our users solve it today, and why
  is that not enough?
- **Leader preference** — "the boss said so": which observable result must improve, and
  will we stop if it does not?
- **Technology-driven** — "we can build it": without it, what loss? with it, which result?
- **Department power** — "our team needs its own tool": net effect on the company metric?
- **Advance planning** — "might need it later": definite loss now? verifiable use case
  within six months?
- **Verbal want** — "users said they want it": how did they act last time, what workaround,
  who pays?

Repeated same disguise → write it under "not this round" with the reason.

## Basis of a judgement (compact)

Separate fact / feeling / guess, then name the basis: evidence (is it solid and traceable),
precedent (does the past example match), situation (do current conditions allow it). A
judgement without a nameable basis stays to confirm.

## Value sentence

One sentence, two halves: what the user gets, and what the business gets. If either half is
empty, the requirement is not ready for the full lane.

## Route matrix

| Situation | Route |
|---|---|
| Worth discovery (modeling, MVU, priority needed) | `peaks-idea` |
| Clear enough to write; scope and acceptance confirmed | `peaks-prd` |
| Pseudo-requirement, fatal-line hit, missing evidence chain, or the cost outweighs the value | not now (or to be verified), with the condition that would change it |
| More than one requirement, or a portfolio decision | `peaks-idea` (it owns the list and the roadmap) |

## Mode in one line

- toC: who pays, who uses, which journey step breaks, which emotion. For a growth claim,
  name the specific goal, locate the abnormal stage (acquisition / activation / retention /
  activity / monetisation / referral), decompose by funnel, retention or cohort, and check the
  cause with feedback or behaviour data before accepting a fix — data says where, not why.
- toB: four roles, which workflow, which approval, what ROI.
- toG: which policy, which security class, who signs acceptance.

## Business architecture check (for business systems)

When a requirement changes how a business runs, check it against a quick business map before
modeling: name the value blocks and one concrete end-to-end transaction (order → plan/material
check → buy → make → ship/settle), then trace information, goods and money. Note the MECE core
domains and the shared master data. Reject a requirement that only lists menus or pages without
saying which business flow, role and document it moves; a local screen change that breaks a far
end (for example shipping without finance reconciliation) is not a small requirement.

For a B-side request, also check the role–permission–entry matrix (who may see and do what;
separate which rows from which commands), the normal and stuck states of the core entity, and
one authority per fact (no duplicate fields). When the request proposes new technology or
buy-vs-build (SaaS/PaaS/IaaS/IDaaS), ask what problem it solves, what it adds in total cost,
and whether the need is observed today — "not yet worth it" is a valid route with the
condition that would change it.

## Visual explanations (optional, reference only)

When a compact requirement note would be clearer with a diagram, pair plain words first
(`peaks-eli5`: outcome, audience, next decision) with one matching visual from
`visual-explanations.md`: a guided animated walkthrough (VisualLearning.Skill) for a process
over time, an interactive exploration for interacting objects, or a static diagram for one
structure. It lists the consent-gated `npx -y skills@latest use <owner>/<repo>@<skill>`
temporary form. Save assets under `.peaks/_runtime/<sessionId>/idea/visuals/<rid>/`, never in
the project root; a visual never replaces the note or its true/false tests and never turns an
unmentioned fact into a requirement. To explain a product concept in one short note, order it
scenario → conflict → definition (for whom, in what scenario, by what means, solving what
problem) → mechanism → evidence → boundary, and check that a listener can retell it in one
sentence.
