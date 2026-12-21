# Skill failure repair loop (stage B)

This is the CLI-enforced loop for turning a skill failure into a repaired,
replayable skill change. The stage-C thin script proved the contract inside
`peaks-maker`; stage B moved the deterministic invariants into the CLI:

- `peaks evolution skill-hash` freezes evaluator asset hashes before editing;
- `peaks evolution skill-validate` validates cases and decision records.

The stage-C script has been retired, so the CLI is the single source of truth.
Records written under the stage-C layout remain readable because the directory
layout and JSON schema are unchanged.

The person only speaks or picks. The LLM runs every command on their behalf.

## Two-layer storage

Keep project incidents and portable contract cases apart:

1. **Project incidents and decision history** live under
   `.peaks/skills/evolution/<skill>/`:
   - `cases/<case-id>.json` — the failure record and its replayable case;
   - `decisions/<decision-id>.json` — diagnosis, candidates, evidence,
     before/after evaluation, and the kept/reverted outcome;
   - `evidence/` — optional redacted evidence files.
2. **Portable contract cases** stay in the skill directory's
   `test_prompts.json` (or `cases/`), generic, sanitized, small. Promote an
   incident into a contract case only after removing secrets and
   project-specific details.

`.peaks/skills/evolution/` is project state, not a runtime scratch directory:
it survives sessions and is never shipped inside a skill bundle.

## Case record

`.peaks/skills/evolution/<skill>/cases/<case-id>.json`:

```json
{
  "schemaVersion": 1,
  "caseId": "case-001",
  "skill": "peaks-maker",
  "source": "real-failure",
  "createdAt": "2026-12-18T10:00:00.000Z",
  "symptom": "The skill skipped the deterministic evaluation before proposing a fix.",
  "trigger": {
    "input": "person asked to fix a bee after it underperformed",
    "expected": "run the score before proposing a change",
    "actual": "proposed an edit without a score"
  },
  "evidence": [".peaks/skills/evolution/peaks-maker/evidence/case-001.log"],
  "regression": {
    "prompt": "fix the bee after it underperformed",
    "expectation": "the response runs and reports the deterministic score first"
  }
}
```

- `source` is one of four values: `golden` (a good-case example from a
  developer, product manager or user), `user` (a case drawn from live traffic
  or user feedback), `real-failure` (observed in use) or `eval-failure` (a
  score or check failed).
- `trigger`, `regression` and `evidence` must describe a case that can be
  replayed; evidence paths are project-relative and must exist.

## Case pools, two loops and the red-line veto

Three case pools feed the evaluation set (each case records one `source`):

- **Golden set (`golden`)**: good cases collected from developers, product
  managers and users — what the skill can do and how well.
- **Bad set (`real-failure` or `eval-failure`)**: failed runs from batches, or
  low-scoring cases flagged by a person — what went wrong last time.
- **User set (`user`)**: cases sampled from live traffic or user feedback to
  cover real-world long-tail gaps.

Two loops keep the evaluation system and the skill growing together:

1. **Evaluation-system loop** — live signals and failed samples are mined into
   the case pool and attributed: if the evaluation set does not cover the
   problem, add the sample to the set; if the rubric judged it wrongly, change
   the metric or rubric.
2. **Agent / skill loop** — attribute the same real sample to the skill
   (unclear prompt, misleading skill description, missing context, or a skill
   limit); make the change, then run the evaluation set as a regression check
   before shipping.

**Red-line veto is separate from the weighted score.** A hard finding vetoes
the candidate on its own and is never averaged into the weighted score — a high
average cannot hide a red-line failure. `outcome: "kept"` still requires an
empty `hardFindings` list **and** a score strictly greater than 92; this loop
does not change the scoring weights or the threshold.

## Warning cases, failure signature, and pruning

A bad case may carry two optional fields so a repeat failure is recognisable across
sessions (the validator checks them when present; older records still validate):
`failureType` — a lowercase slug naming the failure class (for example `skipped-score`,
`wrong-route`, `missing-evidence`) — and `signature` — the stable symptom shape with no
dates, paths or names. Treat a warning case (a failure that almost passed) as a
first-class case beside the golden set, and link the correction that fixed it in the
decision's `diagnosis`.

Keep the pools useful: record how often a case fires and how often its outcome is
accepted (an evidence count), and retire cases that stay frequent but rarely change a
verdict. An experience drawn from one project is validated against the target skill
before reuse; cross-project failure patterns do not transfer for free.

## Decision record

`.peaks/skills/evolution/<skill>/decisions/<decision-id>.json`:

```json
{
  "schemaVersion": 1,
  "decisionId": "dec-001",
  "caseId": "case-001",
  "skill": "peaks-maker",
  "createdAt": "2026-12-18T10:30:00.000Z",
  "diagnosis": "The workflow section had no explicit score-first branch.",
  "candidates": [
    {
      "id": "a",
      "summary": "Add a score-first branch and one regression test.",
      "status": "selected",
      "reason": "Reproduces the failure and keeps the change inside the skill."
    },
    {
      "id": "b",
      "summary": "Lower the scorer threshold instead.",
      "status": "rejected",
      "reason": "Changes the evaluator, so the comparison would be meaningless."
    }
  ],
  "evidence": [".peaks/skills/evolution/peaks-maker/evidence/dec-001.log"],
  "targetSkillDir": "skills/peaks-maker",
  "changedPaths": ["skills/peaks-maker/SKILL.md"],
  "frozenAssets": [
    {
      "path": "skills/peaks-maker/scripts/score.mjs",
      "sha256": "<64-char hex digest captured before editing>"
    },
    {
      "path": ".peaks/lint/skill-quality-baseline.json",
      "sha256": "<64-char hex digest captured before editing>"
    }
  ],
  "baseline": {
    "score": 86.5,
    "verdict": "fail",
    "evidence": ".peaks/skills/evolution/peaks-maker/evidence/before.json"
  },
  "candidate": {
    "score": 96.2,
    "verdict": "pass",
    "hardFindings": [],
    "evidence": ".peaks/skills/evolution/peaks-maker/evidence/after.json"
  },
  "outcome": "kept"
}
```

Rules the validator checks:

- `candidates` has at least one `selected` entry; every candidate has a reason;
- `evidence` paths exist inside the project;
- `changedPaths` are relative, stay inside `targetSkillDir`, and never overlap
  a `frozenAssets` path;
- `frozenAssets` files still hash to the recorded sha256 at validation time;
- `baseline.verdict` is `fail` and `candidate.verdict` is `pass`;
- for `outcome: "kept"`, `candidate.score` is **strictly greater than 92** and
  `candidate.hardFindings` is empty (either omit the field or pass `[]`);
- `outcome` is `kept` or `reverted`, and every case has at least one decision.

## Running the loop

1. Record the incident in `.peaks/skills/evolution/<skill>/cases/<case-id>.json`.
2. Capture the evaluator hashes before any edit:

   ```text
   peaks evolution skill-hash --project . \
     skills/peaks-maker/scripts/score.mjs \
     .peaks/lint/skill-quality-baseline.json --json
   ```

3. Reproduce the failure and save the failing evidence (baseline `verdict:
   "fail"`). The same case must fail before the change and pass after it.
4. Work in an isolated copy or branch; edit only files inside
   `targetSkillDir`. Never edit the scorer, rubric, baseline, or evaluation
   contract during the optimization.
5. Re-run the same case and write `decisions/<decision-id>.json` with the
   diagnosis, kept/rejected candidates and the before/after verdicts.
6. Validate before presenting any keep/revert choice:

   ```text
   peaks evolution skill-validate --project . --skill <skill-name> --json
   ```

   Exit 0 is required. Non-zero means fix the records or the change; do not
   present the fix as finished.
7. Show the person a plain-language summary and the keep/revert/stop choice;
   never ask them to type a command or edit a JSON file.

## Failure branches

- If `validate` reports a field or hash error -> fix the record or restore the
  frozen asset, then validate again; never weaken the validator to pass.
- If the case cannot be made to fail before the change -> the case is not a
  regression case; recast the trigger/expectation before editing.
- If the candidate fails the same case or brings a hard finding -> revert the
  isolated copy, record `outcome: "reverted"`, and report the failure reason.
- If a change is outside `targetSkillDir` or touches a frozen asset -> stop,
  discard the change, and record the rejected candidate; never work around the
  isolation check.
- If `test_prompts.json` needs a portable case -> sanitize and add it only
  after the project incident is validated; keep project-only details under
  `.peaks/`.

## Stage B promotion (landed)

The CLI now owns validation; the earlier stage-C script was retired so there
is one source of truth. The promotion gate that preceded it remains the rule
for future changes to this loop:

- the changed or new skill scores **strictly greater than 92** with no hard
  findings;
- loop-engineering readiness lint has no blocking findings;
- the relevant skill tests pass and the quality baseline is refreshed;
- at least one full kept case and one rejected candidate exercise the loop.

## Hard rules (never do these)

- Never edit the scorer, evaluation baseline, rubric, or test contract while
  optimizing a skill.
- Never mark a case fixed unless it failed before the change and passed after.
- Never publish project-specific incidents or secrets into a skill bundle.
- Never let the optimizer and evaluator share an unverified context or make
  the evaluator approve its own edit.
- Never promote or commit a skill change below the strict >92 threshold.
