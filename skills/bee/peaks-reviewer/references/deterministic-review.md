# Deterministic review units, rule templates and comment verification

Use this reference before a third-party review pass when the change spans
multiple files or when a previous review missed a cross-file defect. It keeps
the reviewer's output grounded, auditable and precise; it adds a review method,
not a new model or command.

## Required files first

Build the review scope from the in-flight slice only:

- Every changed file in the working-tree diff (excluding generated output,
  lockfiles, vendored code and binaries — list each exclusion with a reason).
- Direct callers and callees of changed exported symbols when the diff changes
  an API, signature or control flow.
- The tests that exercise the changed path, plus config/schema/migration files
  that change runtime behavior.
- For docs/skill changes: the entry document and every reference it links.

Record the manifest as `rd/reviewer-manifest-<rid>.json` and include it with the
review evidence. A required file that cannot be read is an error, not a silent
skip.

Build it deterministically from the working tree before dispatching reviewers:

```text
peaks reviewer units --project . --rid <rid> --write --json
```

The command reads `git status --porcelain`, excludes generated/paperwork paths
with reasons, reports `reviewableCount`, groups cohesive files into bounded
units, assigns file-feature templates and writes the manifest. Use
`--max-files 8 --max-lines 400` to tune the bounds; a single file over the line
cap stays visible with `overCap: true`. It never calls a model and never treats
an empty or unreadable tree as reviewed.

## Review units (grouped, not per-file)

Split the manifest into cohesive units instead of reviewing every file alone:

- One unit is one change surface: typically one feature, one command, or one
  module cluster. Keep a unit to at most 8 files and 400 changed lines; split a
  larger unit by directory or symbol boundary.
- Each unit names its entry points, dependencies and files. Dispatch one
  independent reviewer per unit; units run in parallel and share only interface
  summaries.
- Merge the unit findings, dedupe by `(file, line, symbol, root cause)` and keep
  the highest severity. Do not let duplicate comments from two units inflate the
  count.
- The reviewer is parallel to karpathy-reviewer and the 5-way RD fan-out: keep
  karpathy's four guidelines and the existing specialist reviewers intact; use
  units for coverage and cross-file grounding, not to run the same scope twice.

## Rule templates by file feature

Select the template from the path/feature before reading the diff; a unit may
use more than one template.

| File feature | Review template (minimum checks) |
| --- | --- |
| TypeScript / JS logic | null/undefined boundaries, error handling, async races, resource cleanup, input validation at trust boundary |
| CLI command | flag parsing and defaults, JSON envelope shape, exit codes, stdout/stderr separation, `--json` parity |
| Test file | asserts behavior not implementation details, isolated temp state, deterministic time/seed, no weakened assertions |
| Config / schema / migration | back-compat, idempotency, validation, rollback path, secret hygiene |
| Docs / skill / reference | trigger vs non-trigger, stale path/name, dead links, cross-skill independence, no hand-authoring instruction |
| Security-sensitive path | path traversal, injection, authz boundaries, secret handling, least privilege |
| Concurrency / IO | ordering, shared mutable state, cancellation/timeout, backpressure, partial-write recovery |

If no template fits, state that and use the generic correctness template.

## Comment anchoring and reflection

- Every finding must carry `path:line`, the symbol name, a quote or exact code
  fragment, severity (`BLOCKER` / `HIGH` / `MED` / `LOW`), and a concrete failure
  scenario. A finding without a reproducible scenario is not a blocker.
- Verify the anchor against the current file before emitting: line numbers
  drift; if the symbol is not at that line, relocate or discard it and say so.
- Reflection pass: re-read each finding against the diff, its callers and the
  existing tests. Drop stale, speculative or already-covered findings, and note
  the reason in the skipped list.
- Separate `findings` from `uncertain` (needs a test or human check); never move
  an uncertain item silently out of the report.

## Precision versus recall

Precision-first keeps noise low, but recall must be stated:

- Report the coverage manifest (reviewed, excluded, unreadable) and the skipped
  low-confidence items so a low-precision trade is visible.
- Do not claim the review eliminates bugs; tests, existing specialist reviewers
  and the person's acceptance remain the recall backstop.
- If a required file or unit was not reviewed, mark the envelope incomplete
  rather than passing it.
- When the reviewer provider returns a skip/error envelope, preserve
  `passed: false` and `gateAction: 'warn'`; never convert it to a pass.

## Workflow

1. **Build the manifest** — changed files + callers/callees + tests + configs;
   write `rd/reviewer-manifest-<rid>.json` with exclusions and reasons.
2. **Split into units** — cohesive change surfaces (≤8 files, ≤400 changed lines);
   record each unit's entry points and template.
3. **Dispatch and collect** — one independent reviewer per unit; require
   `path:line` + symbol + scenario + severity; collect into the unit envelopes.
4. **Verify and reflect** — re-anchor every comment to the current file, re-read
   against diff/callers/tests, drop stale findings with a reason.
5. **Merge and report** — dedupe by root cause, keep the manifest, skipped items
   and uncertain list alongside `rd/third-party-review-<rid>.json/.md`; hand the
   person the keep/block decision in plain language.
6. **Close** — a blocked comment needs a fix or a recorded waiver; a skipped
   unit stays visible and never reads as covered.

## Evidence shape

```json
{
  "schemaVersion": 1,
  "rid": "<rid>",
  "manifest": ["src/cli/commands/evolution-commands.ts", "tests/unit/evolution/evolution-skill-validation.test.ts"],
  "excluded": [{ "path": "package-lock.json", "reason": "lockfile" }],
  "units": [
    {
      "id": "unit-1",
      "files": ["src/cli/commands/evolution-commands.ts"],
      "template": "cli-command",
      "reviewed": true
    }
  ],
  "findings": [
    {
      "path": "src/cli/commands/evolution-commands.ts",
      "line": 42,
      "symbol": "registerEvolutionCommands",
      "severity": "HIGH",
      "scenario": "when the command is registered twice ...",
      "status": "verified"
    }
  ],
  "uncertain": [],
  "skipped": [{ "path": "src/cli/commands/evolution-commands.ts", "reason": "low confidence" }]
}
```

## Failure branches

- If the diff is empty -> return an empty-scope warning and do not pass a
  fabricated review.
- If a required file is unreadable or missing -> mark the unit incomplete and
  report the path; never guess its content.
- If a unit exceeds the cap -> split it at a directory or symbol boundary and
  keep the original unit id in its children.
- If all configured providers fail -> return the skip envelope (`passed: false`,
  `gateAction: 'warn'`) with the failure reason.
- If a finding's anchor no longer matches the current file -> discard it, record
  the stale item in `skipped`, and re-run reflection on the remaining findings.

## Hard rules

- Never drop a required file or unit silently; exclusions and skipped items stay
  visible in the manifest.
- Never emit a comment without a verified `path:line`, symbol and failure
  scenario; never fabricate evidence.
- Never edit the reviewer schema or the five existing envelope parsers to fit a
  finding; use the existing additive schema.
- Never duplicate karpathy-reviewer's guidelines or the 5-way fan-out as a
  second authority; this method adds independent coverage and grounding.
- Never let a missing reviewer run or failed provider become a pass.
