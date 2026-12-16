# AI-assisted API testing — methodology that survives review

Use when an AI agent generates or maintains API and scenario test cases. The value is in
the boundaries, the evidence and the data, not in the amount of code the model writes. No
external service or CLI verb is required.

## Five stages across the lifecycle

| Stage | Output | What makes it trustworthy |
|---|---|---|
| After requirement review | functional test cases and the list of scenarios the change must cover | the scenario scope is carried into later automation instead of being re-invented |
| Before handoff | unit tests plus property-based tests (PBT) | executable coverage of equivalence classes, boundaries, error paths and invariants |
| Single-API test | automated single-endpoint cases triggered by code changes | affected endpoints are detected from the diff; request/response diffs mark added vs changed APIs |
| Scenario test | multi-endpoint test code with call chain and assertions | interfaces are chained in business order; parameters come from upstream responses or real data |
| Pre-release regression | selected regression cases and a refreshed production probe set | selection is scored, not "run everything" or "run nothing" |

## Knowledge the generator must read

Before writing cases, ground the model in four sources instead of letting it guess: business
rules and past defects (vector or keyword knowledge base), the API dependency graph (which
call supplies which field), the code-level schema and enums (the most accurate interface
definition), and a data factory that creates real business data through APIs or the database.

When a parameter value is unknown, never ask the model to make one up: take it from the
upstream response, or call the real API that creates the entity (create the product to get
its id, list suppliers to get a real supplier id). Missing parameters are the most common
cause of generated cases that cannot execute.

## Assertion practice

| Avoid (bad) | Prefer (good) |
|---|---|
| Assert every response field — any tiny API change breaks the case | Assert the core business fields that decide the outcome |
| Assert a dynamic value literally (timestamps, generated ids) | Check its type or a regex / format |
| Re-implement complex checks in the case | Reuse the framework's assertion helpers |
| Only check status 200 and shape | Add business-logic and field-semantics assertions |
| Hand-write deep condition chains the model cannot verify | Add a business assertion strategy from the field-level contract |

## Split the roles

- **Assertion role:** receives the endpoint definition, the relevant source and the response
  samples; writes a layered assertion strategy (contract + business semantics + id/state
  consistency) and says what not to assert.
- **Case-writing role:** receives that strategy, the request/response schema and the data
  factory; writes executable cases, expands inputs (enums, boundaries, invalid values) and
  fills missing values from real data.

Separating "what to assert" from "how to write the case" keeps each output reviewable and
stops the writer from weakening the assertions to make the code run.

## Unit-level property-based testing

PBT checks properties with generated inputs and shrinks a failure to a minimal case. Good
properties for business code: idempotency, ordering or billing invariants, pagination
truncation, state-machine transitions, validation limits. Combine it with ordinary unit
tests; do not replace them.

## Scenario chain

Plan the business steps first, then map each step to an API and derive the parameter flow
(which response field is extracted into which next request). Only then write assertions and
code. A scenario that calls endpoints without a verified parameter chain is a demo, not a
test.

## Review checklist

- Every generated case is tied to an acceptance item or a named scenario scope.
- Dynamic data is validated by type or format; core business fields are asserted.
- No fabricated parameters: each missing value comes from a real upstream response or the
  data factory.
- Failure classification separates product defect, environment problem and bad test data.
- Skills tested manually once are recorded as future regression cases only with a score or a
  rule that explains why.

## Sources

Distilled from the maintainer's collected article (2026-12-16): 接口测试质效跃升：AI Native驱动接口测试全链路实践.
Also shaped by the good-test-case article 一份好测试用例长什么样？五个要素一次讲清.
