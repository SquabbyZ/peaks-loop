---
name: 2026-12-03-sediment-repair-and-skill-quality
description: Decision — repair the sediment surface first, then add the deterministic skill-quality scorer and record it at the sediment gate; do not vendor darwin-skill.
metadata:
  type: project
  createdAt: 2026-12-03
---

# Sediment repair + skill quality (2026-12-03)

The person asked to fuse `darwin-skill` into peaks-loop to give the 30 SKILL.md
files a quality standard, then corrected the scope: the capability **is for
downstream users**, and the real pain is that the sediment capability decayed
("之前有但是效果不行，好像随着迭代是断掉的").

## What the smoke test found (temp `PEAKS_HOME`, source CLI)

- `skill sediment add-bee demo --segment s1` fails at commander:
  `unknown option '--segment'`. With a `--` separator it reaches the pool, and
  the whole chain works: add → list → retain (`--scratch`) → releases → export.
- The bee name must match `bee-*` or `peaks-*`.
- `skill sediment --help` lists none of the 18 verbs.
- `add-bee` writes only `manifest.json`; there is no file/script ingestion, and
  `dispose retain` needs a manually prepared `--scratch` directory.
- The pool has one unit test (`pool-read-semantics`); the flag regression was
  never caught.
- `skill sediment export` is deprecated in favor of `peaks bee export/import`
  (`peaks.bundle/1`); `peaks bee import` lands as **candidate**, and promotion
  requires an `evolution_evaluation` row (AC-25/26).
- The root program declares a global `-v, --version`; Commander consumes it
  anywhere on the line, so the sediment release verbs lost their `--version`
  value. The repair resolves a version-shaped positional as a fallback; do not
  "fix" it by enabling positional options on the root (an existing test pins
  inherited global flags after a subcommand).

## Decisions

1. **P0 first: repair the sediment surface.** Make the 18 verbs callable
   without `--`, list them in help, let `add-bee`/`refine-bee` ingest a body
   directory (`--from`), default `dispose retain` to the bee directory, and add
   an end-to-end test. This is the prerequisite for any sedimented quality
   capability.
2. **P1: deterministic skill-quality scorer (L1).** Absorb the darwin-skill
   2.1 rubric natively; do not vendor its code. Scope is downstream.
   Static dimensions only; dimension 8 (measured effect) is a later slice.
3. **Scoring authority:** absolute score is triage; keep/revert uses paired
   same-judge comparison (darwin 2.1's own finding: ±8 absolute noise).
4. **Sediment gate strength:** record the score and require the person's
   confirmation; do not hard-block promotion yet.
5. **Distribution:** bundled scorer + skill surface first; packaging the
   evaluator itself as a bee is a later dogfood (P2).

## Anchors

- Rubric: `.peaks/standards/skills/skill-quality.md`.
- 2026-10-26 self-evolution spec said "do not integrate the external
  darwin-skill"; this decision supersedes that for a **native, downstream**
  capability, not for vendoring the external code.
- [[peaks-self-evolution-loop-decision]] — measured path; absolute scores are
  not a gate.
- [[two-forms-only-rule]] and [[human-nl-choice-only-tenet]] — the person only
  speaks or picks; the LLM runs every command.

## Status 2026-12-04

- P0 shipped (`f5f9c5ed`): the sediment verbs are callable without `--`,
  `--from` carries the body, retain defaults to the bee directory,
  export/import round-trips, and symlinks are refused.
- P1a shipped (`7ede9406`, `f2aabd88`): a deterministic L1 scorer under
  peaks-maker, 20 tests, a 30-skill baseline (mean 83.5, 7 pre-existing hard
  findings), a readiness parity test, and the non-regression check in the unit
  suite.
- Record step: retain writes the score into `bee_release.changelog`.
- L2 shipped (`571079de`, `98a4b05f`, `50aea228`, `9d681c93`): prompts for all
  30 skills, paired judges with contract + truthfulness, dimension 8 in the
  scorer, and a measurement store. 11 skills measured: ten execution-arm wins
  (an enablement ceiling) and one fair-baseline loss for peaks-design. Code was
  contested on a missing-precondition contract gap; idea/maker plan-level
  results were invalid and are not stored.
- Findings: the execution arm measures enablement; the fair baseline (same
  goal and tools, no SKILL.md) measures added value and discriminates; contract
  text, not judge instructions, decides whether an honest pause beats a
  fabricated completion.
- Remaining: fix the missing-precondition clauses, re-judge the affected
  prompts, and run the fair-baseline campaign on the other 19 skills.
- Deferred: paired keep/revert on proposed edits.
