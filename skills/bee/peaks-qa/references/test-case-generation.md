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

**Test-case execution**: Run the project's test command and record results against each generated test case. If the project uses Jest, run `npx jest --coverage` and link the coverage report. If the project uses Vitest, run `npx vitest run --changed --coverage` by default; use the full suite `npx vitest run --coverage` only when the slice warrants a deeper regression check. Record the coverage percentage for changed files in the test report.