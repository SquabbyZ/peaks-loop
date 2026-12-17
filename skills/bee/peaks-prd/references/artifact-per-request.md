# PRD per-request artifact contract

Every PRD invocation must leave one durable artifact under the workflow-local workspace so the work is traceable later. Treat the artifact as the canonical record; the chat transcript is not.

## Required path

```
.peaks/_runtime/<session-id>/prd/requests/<request-id>.md
```

`<request-id>` is `YYYY-MM-DD-<kebab-slug>` when the user does not name it explicitly. Use a stable id so QA/RD/SC handoffs can reference it.

## Required content

```markdown
# PRD Request <request-id>

- type: feature | bug | refactor | clarification
- source: <ticket, message URL, or "verbal" with a short sanitized quote>
- raw input (sanitized): <one-paragraph restatement of what the user actually asked for>

## Goals

- ...

## Non-goals

- ...

## Preserved behavior

- ...

## Acceptance criteria

- ... (browser-verifiable when frontend is in scope)

## Frontend delta (only when target is frontend)

- pages / routes / components / states / permissions / data deps / edge cases
- 待联调态: ...
- API contracts pending: ...

## Risks and open questions

- ...

## Handoff

- to peaks-rd: <link to RD request artifact path>
- to peaks-qa: <link to QA request artifact path>
- to peaks-ui: <link to UI request artifact path, if UI involved>

## Status

- created: <ISO timestamp>
- last update: <ISO timestamp>
- state: draft | confirmed-by-user | handed-off | blocked
```

## Rules

- Acceptance criteria are pass/fail conditions another person can run. Weak: "the system can
  automatically close the exception ticket." Strong: "when the owner has completed handling,
  quality staff have approved, and the required effectiveness check has passed, the system
  allows the ticket to be closed." Name the triggering conditions, not the capability.
- Non-goals are checkable exclusions, not moods. Weak: "only a basic version for now."
  Strong: "this version does not send notifications automatically; that stays out of scope
  until separately authorised."
- When the request arrived verbally or is vague, replay it back, let the requester draw
  "changes / does not change", add counter-examples, and write the three lines down (what
  changes, what does not, when it takes effect) before freezing the criteria. Acceptance
  criteria and non-goals that contradict a confirmed boundary are not ready.
- Each requirement item carries four fields: **problem** (scenario and cost), **trace**
  (which stated need it backs; number needs R1… and technical items T1…, with each T pointing
  to its R), **criteria** (how a pass is judged), **boundary** (when it holds and what this
  version excludes). A field nobody has acted on is cut.
- Three acceptance lines before development: **completeness** (no empty field; a to-confirm
  value names an owner and a closing date), **consistency** (product, development and test
  describe the same thing), **traceability** (every T links to an R and every R has at least
  one T backing it).
- Do not skip the artifact even for "small" or "obvious" requests. The trace is the value.
- Sanitize before writing: no login URLs, cookies, tokens, headers, storage state, browser traces, or screenshots/logs containing PII or SSO/MFA material.
- Do not commit the artifact unless the user or active profile explicitly authorizes durable retention.
- One artifact per request id. Updates append a new dated section or append-only block; do not silently rewrite earlier confirmed content.
- Handoff is blocked if the artifact is missing or its state is `draft`.
- Lead with a plain-language summary (outcome, listener, next decision; one idea per sentence,
  no unexplained jargon — the `peaks-eli5` style) so a non-specialist can judge the request and
  spot gaps. When a process or interaction is easier to see, add one matching visual from the
  local `visual-explanations.md` (guided walkthrough for a sequence, interactive exploration
  for interacting parts, static diagram for a structure). The visual is a communication aid:
  the text, acceptance criteria and evidence stay authoritative. Never send private data to an
  external service without the person's consent.

## Bug-specific notes

For bug input, the PRD artifact must still capture:

- expected vs actual behavior;
- reproduction steps in user-visible terms;
- regression boundary (what should NOT change);
- acceptance criteria for "fixed" in the user's words.

Bugs are valid PRD input — do not skip the PRD artifact and route directly to RD.
