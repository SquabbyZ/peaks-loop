# Mandatory test-case generation (QA)

> Body of `## Mandatory test-case generation` + `## Test Case: <title>` template. QA must generate test cases, not merely inspect existing ones. Every QA invocation that validates code changes must produce a test-case artifact at `.peaks/_runtime/<sessionId>/qa/test-cases/<request-id>.md`.

**Canonical file shape (MANDATORY, F19).** The file MUST contain a top-level `## Test cases` heading and at least one `test(` or `it(` call in the case code. The `rd:qa-handoff` gate reads only those markers; a file with complete prose but neither idiom is refused.

**Minimum test-case categories:**

1. **Unit test cases** — verify that RD's unit tests cover: happy path, edge cases (null/undefined/empty), error states, boundary values, and async behavior for each changed function/component/hook
2. **Integration test cases** — API contract verification, data flow through changed components, mock alignment with real API shapes
3. **UI regression test cases** (frontend only) — page load, component render states (loading, empty, error, populated), modal open/close, form submit/validation, table sort/filter/pagination, navigation flow, keyboard accessibility

**Test-case format:**

```markdown
## Test Case: <title>
- **Category:** unit | integration | ui-regression
- **Priority:** P1 | P2 | P3
- **Target:** <file-or-route>
- **Acceptance:** A1, A2  (comma-separated IDs from PRD `## Acceptance criteria`; see "Acceptance linkage" below)
- **Preconditions:** <state-before>
- **Steps:** 1. ... 2. ...
- **Expected result:** <what-should-happen>
- **Status:** pass | fail | blocked | skipped
- **Evidence:** <link-or-observation>
```

**Five elements of a good case (all required):**

- **Preconditions:** the system state before step 1, so the executor knows where to start and does not rebuild it.
- **Steps:** numbered, one action each, in order — another person can reproduce the case without the author's context.
- **Expected result:** observable and judgeable after each key step; "the feature works" is not a result.
- **Priority:** P1 core flow, must test; P2 important, should test; P3 supplemental, test when time allows. The priority lets an executor cut safely under time pressure.
- **Related information:** the source requirement (the `**Acceptance:**` link), the module, and the environment or tools needed — so a failure traces back to the requirement.

**Acceptance linkage (MANDATORY)** — every test case MUST have an `**Acceptance:**` field that references one or more acceptance items from the PRD by their position-based IDs (A1 = first bullet, A2 = second, …). The `peaks scan acceptance-coverage --rid <rid> --project <repo>` command parses both the PRD and this file, builds the coverage map, and fails the QA `verdict-issued` gate if any acceptance item has zero linked test cases. Test cases that genuinely have no acceptance owner (e.g. defense-in-depth regressions) should still include `- **Acceptance:** —` and explain in the **Evidence** field; the coverage report flags these as `unlinkedTestCases` for review without auto-blocking.

**Boundary and negative cases (not just the happy path):**

- **Weak:** "Verify that after an enterprise renames, related information syncs and updates." The executor guesses the scope.
- **Strong:** list each confirmed boundary as its own case — new records change, history keeps the old name, the downstream system syncs within the confirmed time bound, a failed rename rolls back, and the edges (rename again immediately, duplicate name, special characters).
- **Weak:** "Verify the export works."
- **Strong:** "With filter = open and three pages of results, the downloaded file contains only the filtered rows from all pages, no rows from another merchant, and no file is created for an empty result."
- Every case points to its confirmed acceptance item or boundary; when it cannot, the requirement is not settled yet — record it as an open question instead of guessing the expected result.

**Risk-based test types and paired tests (beyond the happy path):**

- **Basic** — clear input, complete information: can the core task be done?
- **Equivalent rewrite** — same intent, different wording, order or colloquial phrasing: the result stays the same.
- **Key-condition change** — change one decisive fact (for example the date moves outside the policy window): the answer changes as expected.
- **Boundary and refusal** — missing permission, conflicting evidence, out-of-scope request: asks a clarifying question, refuses, or hands off.
- **Tool and recovery** — timeout, duplicate receipt, invalid argument, partial success: checks the authoritative state and recovers safely.

Paired testing changes only one important factor per comparison and writes the expected difference before running. When a rewrite is meant to preserve meaning, check that it really preserves it; do not treat every surface change as equivalent.

**State and side effects, not only the final reply:**

- Acceptance separates the final result from the execution trace. Record for each tool call: intent, arguments, time, caller, return value, retry reason and final state verification.
- Verify the authoritative state directly: a delete is confirmed by querying the object, a payment by the order result, a generated file by reading it back. "Said it was done" is not a pass.
- On write paths cover idempotency and permission boundaries (a duplicate retry must not create two effects; an unauthorized write must be blocked, and is never averaged into an overall score).

**Async ordering and race conditions (frontend / Node):**

- Control the completion order, not the business result: a scheduler such as fast-check's can resolve the same responses in any order — install the range the project pins and check its current API docs.
- Assert what the user finally sees (last selection wins): `Promise.all` keeps input order but does not prove callbacks ran in that order.
- Keep at least four paths: A then B with B returning first; A then B with A returning first; the same item refreshed twice; the new request fails while the old one succeeds later. The last path needs a product decision (which error to show, which old content stays, when loading ends) — the agent must not decide it just to make the test green.
- Fix with a generation or request-id guard, or the project's existing cancel / state machine; do not change the expectation to "either result counts". Write-side requests still need separate permission, idempotency and side-effect checks.

**Before attributing a failure, check the test's ground truth:**

- Ask whether the expected behaviour is actually required by the requirement (or issue). A failing test that demands behaviour the requirement never asked for is a test defect, not a product failure — fix the test or mark it for human review.
- Record the model and effort tier together with the verdict for review runs; a higher tier lowers the escape rate but is not a pass-the-review guarantee.
- Quality, risk and cost thresholds are separate gates; a hard threshold (for example any unauthorized write) is never averaged into an overall rate.

**Auditable test assets and roundtrip audit:**

- Treat a generated case set as an **auditable asset**, not a list of titles. Keep one
  canonical case model (case id, name, area, kind, flow type, test method, priority,
  preconditions, actions, assertions, data, `source_refs`) and let Excel/Markdown/
  JSON/XMind be renderings of the same model. Every conclusion points to its source
  material; a fact that is not in the requirement, screenshot or API schema is an open
  question, never an invented rule (for example a lockout threshold "from experience").
- Generation order: preserve the facts first, apply the test methods second, choose the
  delivery format last. Use the relevant family: functional (positive → scenario →
  exception, including empty/permission/state/dependency failure/recovery), API
  contract (method/path/request data/response assertions; legal, missing, wrong type/
  format/enum, length/numeric boundary, auth, response contract), UI (layout/interaction/
  loading/empty/error/disabled/responsive/accessibility; from a screenshot record only
  visible facts), performance (baseline/stage/peak/soak/spike/degrade/recover; require
  P50/P95/P99, throughput, error rate and resources; without an SLA do not invent a pass
  line), automation candidates (a flag marks candidates for review, not a mandate to
  write scripts).
- Audit in separate layers — structure, standard, coverage, security, and a roundtrip
  read-back. A warning needs an owner and a disposition; do not treat `valid=true` as
  system acceptance or full coverage. Roundtrip checks that every rendered file opens,
  the count matches, and ids/steps/data/expected results did not drift. Keep templates,
  rules and generation separate so editing one does not silently change another.
- Keep missing/ambiguous items as explicit pending questions; if the evidence is not
  available, mark the case `not-run`/blocked rather than filling it with a guess.

Sources: 《评估 Agent 时，别再只用“正确率”》 (2026-12-17) https://mp.weixin.qq.com/s/EQcZpKoF9jExHF0v-Nb8Xw ; 《AI 修好了异步页面，先把接口返回顺序倒过来》 (2026-12-20) https://mp.weixin.qq.com/s/LklAFmlpWx4BlGKS2kSr1Q ; 《AI审代码开高档少放错，32个补丁把结论推翻了》 (2026-12-16) https://mp.weixin.qq.com/s/DVLxBtcXMgImi_3fZ3LJNQ ; 《测试用例返工率降低 70%：lemon_testcase 如何把 PRD、截图、OpenAPI 统一成可审计的测试资产》 (2026-12-09) https://mp.weixin.qq.com/s/T8MxU7MiMl41GIUJbID8pQ ; 《35 岁测试人搭了个 AI 测试工作台：干掉 90% 重复活》 (2026-12-21) https://mp.weixin.qq.com/s/ZlrbBCo_fItuSkInCcstMw

**Test-case execution**: Run the project's test command and record results against each generated test case. If the project uses Jest, run `npx jest --coverage` and link the coverage report. If the project uses Vitest, run `npx vitest run --changed --coverage` by default; use the full suite `npx vitest run --coverage` only when the slice warrants a deeper regression check. Record the coverage percentage for changed files in the test report.