# Requirement examples — positive and negative pairs

Rules say what to check; pairs show where the line is. Every pair below is the same
requirement written a weak way and a strong way, followed by the delta and the rule it
calibrates. Use them to calibrate a judgement **only** — never copy the wording or the
numbers into a brief as if they were project facts. Domains vary on purpose so the shape
transfers, not the sentences.

How to read a pair:

- **Weak** — a reader cannot check it, test it or reject it.
- **Strong** — the same requirement with its boundary visible.
- **Delta** — the one thing that changed, named against the rule it exercises.

## 1. Pain point — is the pain real?

- **Weak:** "Lead distribution is messy."
- **Strong:** "A sales supervisor in the East region reports that leads arriving after
  16:00 on workdays are not claimed until about 10:00 the next day; on days the assistant
  is away nobody assigns them; over the last three months about 30% were not followed up
  within 24 hours, with roughly 10 dispute tickets a month."
- **Delta:** the weak line names a topic; the strong line gives role + scenario +
  recent/repeated occurrence + current workaround + loss. Missing any of the four leaves
  the point **unverified**, not confirmed.

Also: "Would auto-assignment help?" invites a polite yes. Ask instead: how is it handled
now (most recent time)? which step fails most? what happens if it stays as it is?

## 2. Outcome statement — can the result be perceived?

- **Weak:** "Improve sales response efficiency." / "Reduce communication cost." /
  "Make assignment more reasonable."
- **Strong:** "For market leads arriving on workdays, the median first follow-up time
  falls from about 26 hours to under 8 hours." / "Within 24 hours of assignment, the
  share of market leads with no follow-up record falls from about 31% to under 10%."
- **Delta:** the strong line has direction + measure + subject + context + baseline.
  "More reasonable" cannot be counted, and "faster" has no scope or baseline.

Shape: in `<context>`, `<object>` changes `<measure>` in `<direction>`. When no sentence
like this can be written, the verdict is "to be verified" — not "must do".

## 3. Acceptance condition — can someone else decide pass or fail?

- **Weak:** "The system can automatically close the exception ticket." / "The page
  responds quickly."
- **Strong:** "When the owner has completed handling, quality staff have approved, and
  the required effectiveness check has passed, the system allows the exception ticket to
  be closed." / "95% of filtered queries return within 2 seconds."
- **Delta:** the weak line names a capability; the strong line names the triggering
  conditions and the exact pass condition another person can run.

## 4. Not doing — what does this version exclude?

- **Weak:** an empty cell, or "Only a basic version for now."
- **Strong:** "This version does not send notifications automatically; that stays out of
  scope until separately authorised." / "Historical contracts and closed bills keep the
  old name; only new records use the new name."
- **Delta:** the weak line is a mood; the strong line is a checkable exclusion someone
  can cite when scope creeps.

## 5. Boundary of a vague verbal request — test cases

- **Weak test case:** "Verify that after an enterprise renames, related information
  syncs and updates." The executor guesses the scope.
- **Strong test cases:**
  - After rename: list page, detail page and new report rows show the new name (display
    changes).
  - After rename: historical contracts and closed bills keep the old name (history does
    not change).
  - After rename: downstream system X syncs within 5 minutes (data changes, with a time
    bound).
  - Rename fails and rolls back: every place returns to its previous state.
  - Boundaries: rename again immediately, duplicate name, special characters.
- **Delta:** every strong case points to a confirmed boundary. The weak case hides six
  questions: which fields, how fast, display or key, history, who may rename, rollback.

Pin a verbal request in three moves: replay it back in your own words on the spot; let
the requester draw "changes / does not change" and add your counter-examples; write the
three lines down and get a "yes" (a chat reply counts).

## 6. Test case that can cite its basis

- **Weak:** "Verify the export works."
- **Strong:** "With filter = open and three pages of results, the downloaded file
  contains only the filtered rows from all pages, no rows from another merchant, and no
  file is created for an empty result."
- **Delta:** the weak line names a feature; the strong line names the fixtures and the
  confirmed decisions: filter scope kept, pagination completed, merchant boundary
  protected, empty result replaces the old behaviour.

Every test case points to its confirmed acceptance or boundary. When it cannot, the
requirement is not settled yet.

## 7. Evidence: attitude is not behaviour

- **Weak:** "The customer said the idea is good and they would like to try it." (L3
  attitude)
- **Strong:** "The customer agreed to place one pilot device in the store for a one-month
  trial." / "The customer reports that the last breakdown took two days to notice, costing
  about two days of revenue." (L2 behaviour or a recorded event)
- **Delta:** the weak line reports an attitude; the strong line names an action or event
  someone can check. "Interested" is not "will buy".

## 8. Requirement template: weak vs strong

- **Weak:** "Add a remote monitoring feature; priority high."
- **Strong:** "Problem: in the unattended night shift an alarm was discovered two hours late,
  losing about four hours of output. Trace: backs stated need R1 (alarm response time).
  Criteria: the device pushes the anomaly to the duty phone within 10 minutes; acceptance
  by push delay ≤ 10 minutes. Boundary: this version does not include automatic shutdown."
- **Delta:** the weak line has no problem, no link to a need, no measurable criterion and no
  boundary. Each of the four fields lets a different reader act: record, trace, accept,
  limit.

## Rules of use

- One pair calibrates one judgement point; do not merge pairs.
- Examples are calibration, not templates: keep the person's own words and domain.
- A pair added later carries both sides and its Delta line.
- When a requirement has no matching rule, add the rule first, then the pair.
- The numbers are illustrative only and are never evidence for a real brief.

## Sources

Distilled from the maintainer's collected articles (2026-12-16): 需求价值三层判断・第一层/第二层,
需求已经说清楚了吗？我会用这张检查表再确认一次, 口头需求 vs 书面需求, 和 AI 改了五轮需求;
extended the same day with 需求与概念验证：别把感兴趣当成会买 and 需求模板怎么设计，才不沦为形式.
