---
requestId: "2026-12-08-plain-language-judgment"
sessionId: "2026-12-08-session-ec008e"
schemaVersion: 2
sha256: 7190d8802cc559993cd374eb57747157e25839cf6bc0a47a7b571d69f4ae5b8e
handoffHash: "7190d8802cc559993cd374eb57747157e25839cf6bc0a47a7b571d69f4ae5b8e"
writtenAt: "2026-12-08T03:19:21.219Z"
goals:
  - "G-1"
  - "G-2"
  - "G-3"
  - "G-4"
  - "G-5"
  - "G-6"
  - "G-7"
  - "G-8"
acceptanceCriteria:
  - "AC-1"
  - "AC-2"
  - "AC-3"
  - "AC-4"
  - "AC-5"
  - "AC-6"
  - "AC-7"
  - "AC-8"
  - "AC-9"
preservedBehavior:
  - "P-1"
  - "P-2"
  - "P-3"
  - "P-4"
  - "P-5"
  - "P-6"
handoffPath: ".peaks\\_runtime\\2026-12-08-session-ec008e\\prd\\handoff-2026-12-08-plain-language-judgment.md"
gateEvidence:
  projectScan: ".peaks\\project-scan\\project-scan.md"
  prdHandoff: ".peaks\\_runtime\\2026-12-08-session-ec008e\\prd\\handoff-2026-12-08-plain-language-judgment.md"
  codeReview: ".peaks\\_runtime\\2026-12-08-session-ec008e\\rd\\code-review-2026-12-08-plain-language-judgment.md"
  securityReview: ".peaks\\_runtime\\2026-12-08-session-ec008e\\audit\\security-2026-12-08-plain-language-judgment.md"
  perfBaseline: ".peaks\\_runtime\\2026-12-08-session-ec008e\\audit\\perf-2026-12-08-plain-language-judgment.md"
---
# PRD Request 2026-12-08-plain-language-judgment

- session: 2026-12-08-session-ec008e
- type: feature
- source: idea brief `.peaks/_runtime/2026-12-08-session-ec008e/idea/brief-plain-language-judgment.md`; product owner verbal request 2026-12-08, acceptance frozen with "按草稿冻结。"
- raw input (sanitized): The product owner asked that whenever the person must make a judgment, the question and its options must not use internal or professional vocabulary; if a term is unavoidable, explain it in one line first. The frozen scope adds the project-level rule to `AGENTS.md`, a new standard with a canonical term map and ELI5-derived audience guidance, a fourth readiness-lint check with a ratchet baseline, tests over all 33 scanned skills, fixes for the two highest-severity violations, and a vendored `peaks-eli5` skill.

## Goals

- G-1 Rule in the constitution: `AGENTS.md` carries a project-level rule stating that at every human-judgment moment (`AskUserQuestion`, a confirmation gate, a keep/revert choice) the question and every option label use everyday language; an internal term may appear only after a one-line plain explanation; the person never has to learn a term to answer. `AGENTS.md` also carries a read-before-editing pointer to the new standard.
- G-2 Single source of truth: `.peaks/standards/common/plain-language.md` holds (i) the rule, (ii) the canonical term map with columns internal term -> plain phrase -> one-sentence explanation, (iii) ELI5-derived audience calibration (MIT, attributed; default audience = 0-basis adult), (iv) bad and good examples, and (v) the exception workflow.
- G-3 Definition of forbidden jargon (resolves the audit's correctness blocker): the forbidden set is exactly the terms listed in the canonical term map; the check does not guess at general language. A term is a finding only when it appears in a judgment-question line or an option-label line of a covered judgment moment and no gloss appears in the same string. A gloss is a parenthetical plain phrase or a one-sentence explanation adjoining the term. Matching is case-insensitive and word-bounded, so a term cannot match inside a longer word.
- G-4 Executable check: `src/services/standards/loop-engineering-readiness-lint.ts` exports a fourth check `checkPlainLanguageAtJudgment` and runs it from `lintSkillLoopEngineeringReadiness`, alongside the existing three checks. It reports each finding with the file, the line, the matched term and the judgment moment.
- G-5 Ratchet: `.peaks/lint/plain-language-baseline.json` freezes the remaining existing debt. Of the 19 scanned findings (10 direct, 9 borderline), the two named in G-7 are fixed in this slice and the other 17 enter the baseline; only a finding absent from the baseline, or an increase on a named row, fails the check.
- G-6 Tests under `tests/unit/standards/`: a true-positive fixture (bare term produces a finding), a glossed negative fixture (same term with a gloss produces no finding), and a whole-tree run over every tracked `skills/**/SKILL.md` (33 at scan time) against the baseline. The new test file itself satisfies the BDD Test Style Contract with no baseline entry.
- G-7 Live fixes: `skills/peaks-maker/SKILL.md:210-212` replaces the raw enum labels `create_new_loop | update_existing_loop | trace_only` with plain outcome labels for the same three retention choices; `skills/peaks-final-review/SKILL.md:286-288` replaces the `allPass` / `needsAttention` acceptance gate with plain-language choices while preserving the same verdict semantics and the same set of outcomes.
- G-8 ELI5, both forms: the audience calibration ships in the standard (G-2), and `skills/peaks-eli5/SKILL.md` ships as a vendored user-invocable explanation skill adapted from https://github.com/DreambigOu/ELI5 (MIT, attributed), carrying the byte-identical loop-hygiene block, a reference to `.peaks/standards/loop-engineering-guidelines.md`, a `skill-quality-baseline.json` row, and the census updates the new skill count requires.

## Non-goals

- N-1 No new CLI verb.
- N-2 No rewrite of historical runtime artifacts.
- N-3 No change to the person's preference files.
- N-4 No translation of internal documentation; only user-facing judgment prompts change.
- N-5 Directly rendered CLI strings are out of scope for this version; the scan and the check cover `skills/**/SKILL.md`.
- N-6 The other 17 scanned findings are not rewritten in this slice; they stay as ratcheted baseline debt.
- N-7 No change to the full ELI5 skill beyond the vendored adaptation the brief names.

## Preserved behavior

- P-1 The existing three readiness checks (guideline reference, CLI-verb bypass, JSON hand-authoring), their findings and their tests are unchanged.
- P-2 Every SKILL.md keeps the byte-identical loop-hygiene block; adding the 34th skill updates the count in all copies together, as the existing whole-tree test requires.
- P-3 The two fixed gates keep their option/outcome count and their gate semantics; only wording changes.
- P-4 Existing `.peaks/lint/*-baseline.json` files are untouched; only the new plain-language baseline is added, and its counts may only go down.
- P-5 `AGENTS.md` keeps its existing rules; the new rule extends Human-NL-Choice-Only and does not alter it.
- P-6 Public CLI verbs and their output contracts are unchanged.

## 业务场景 (block 1: target user, flow, scale, relation, forbidden zone)

- Target user: a 0-basis operator inside a Peaks-Loop workflow (mode toB). They answer judgment points by picking an option or speaking naturally; they never type a CLI verb or hand-author data.
- Business flow: the workflow reaches a judgment point; the LLM phrases the question and option labels in everyday words; if a term is unavoidable it explains it in one line; the person answers; the LLM maps the answer back to the internal term and continues.
- Performance and scale: no runtime performance surface. The workload is a static check over the tracked `skills/**/SKILL.md` population (33 files at scan time, 34 once `peaks-eli5` is vendored) plus one baseline file.
- Relation to the existing system: extends the Human-NL-Choice-Only rule in `AGENTS.md` and the three existing readiness checks; it does not replace or reorder them.
- 业务禁区 / non-goals: no new CLI verb; no rewrite of historical runtime artifacts; no change to the person's preference files; no translation of internal documentation; directly rendered CLI strings are out of scope in this version.

## 边界 case (block 2: the abnormal paths the check and the flow must survive)

- A listed term appears inside a longer word or a path: word-bounded matching keeps it invisible.
- A listed term is glossed in the same string: accepted as the exception, not a finding.
- A product-owned term cannot be removed: one-line gloss plus a recorded term-map exception.
- A fix moves lines in `peaks-maker` or `peaks-final-review`: the baseline identity must survive a pure line shift, or the fix reports itself as a new finding.
- A new skill file is added: the whole-tree hygiene marker and skill-quality count move together.
- The person cannot answer because the question is still opaque: the flow rewrites and re-asks, never proceeds.
- A baseline row goes stale because a finding was fixed: the ratchet requires removing the row, not keeping it.

## UI 装配意图 (block 3: page mode, key interaction, information density)

- This is not a UI feature: there is no page, route, component, form, table or modal to build.
- The only human-facing surface is the wording of a judgment prompt: one question plus two to four short option labels, each stating the outcome the person can judge.
- Information density: at most one new internal term per choice, explained in one sentence before the person answers; no term is required to answer.
- Consistency: the option labels follow the canonical term map, so the same choice reads the same way in every skill and every workflow.

## Acceptance criteria

- AC-1 (frozen a): `AGENTS.md` carries the rule in plain words and the read-before-editing pointer. Pass: a reader can point to the rule text and the pointer; fail: either is absent.
- AC-2 (frozen b): `.peaks/standards/common/plain-language.md` exists and carries the rule, the canonical term map (internal term -> plain phrase -> one-sentence explanation), the ELI5-derived calibration naming MIT and the source URL, the default audience (0-basis adult), bad/good examples, and the exception workflow. Pass: every element is present; fail: any is missing.
- AC-3 (frozen c): the fourth check flags a bare internal term in a judgment question and in an option label. Pass: a synthetic question and a synthetic option each containing a listed bare term produce a finding naming file, line and term; fail: either passes silently.
- AC-4 (frozen d): a whole-tree test runs the check over all 33 scanned `skills/**/SKILL.md` files against the baseline. Pass: green on the unchanged tree and red with the file and term named when one synthetic bare term is introduced; fail: a new finding is accepted or a baseline row grows.
- AC-5 (frozen e): a positive fixture proves the check can fail and a glossed negative fixture proves it can pass. Pass: the two fixtures disagree as stated and the glossed exception is accepted; fail: both produce the same verdict.
- AC-6: the term map seeds every internal term named by the 19 frozen scan findings (10 direct, 9 borderline). Pass: each finding's term resolves to a map row; fail: a scanned term has no row.
- AC-7: the two fixes hold. Pass: `skills/peaks-maker/SKILL.md:210-212` offers the same three retention choices in plain outcome words, and `skills/peaks-final-review/SKILL.md:286-288` offers the same accept/override outcomes in plain words, both readable by a 0-basis person; fail: a raw enum or internal term remains un-glossed, or an outcome is lost.
- AC-8: `skills/peaks-eli5/SKILL.md` exists with the MIT attribution and source URL, the byte-identical hygiene block, the guidelines reference, and its `skill-quality-baseline.json` row; the whole-tree hygiene and skill-quality tests pass at the new count.
- AC-9: the repository gates stay green: `pnpm test:unit` passes, `pnpm lint` exits 0, and no gate ceiling rises (file-size and eslint rows unchanged or lower).

## Risks and open questions

- R-1 Baseline key stability: the 17 remaining findings are recorded at specific file and line positions, and the two fixes shift lines in `peaks-maker` and `peaks-final-review`. If the baseline keys on file plus line, the fixes themselves can surface "new" findings in the same files. RD should key by file plus a durable finding identity (term plus moment, or term plus excerpt) so a pure line shift is not a finding, and prove that with the ratchet test. Not a blocker; the frozen acceptance does not fix the schema.
- R-2 Over-broad matching: a term map that includes ordinary words will push authors toward vague wording. Keep the map to internal terms only, and use the two fixtures plus the whole-tree clean run as the control.
- R-3 Ratchet can institutionalize jargon: the baseline must be shrink-only; the two named fixes prove the direction (19 down to 17), and a later slice removes the rest.
- R-4 ELI5 simplification can remove decision-critical nuance: the calibration is for the one-sentence gloss, never for the acceptance substance; the audit goal's technical-accuracy constraint applies to the standard's examples.
- R-5 File-size cap: the lint module is 296 raw lines against the repository's 300-line cap, so the fourth check must land in a sibling module if the file would cross the cap; the gate's `fileSizeOverCap` ceiling may not rise.
- R-6 Skill count: vendoring the 34th skill changes the hygiene marker in every SKILL.md and the skill-quality baseline count; both whole-tree tests must move together, or unrelated tests go red.
- Q-1 Non-blocking: does the first version's check need to parse `AskUserQuestion` blocks structurally, or is line-level detection inside judgment blocks enough? The frozen acceptance only needs a bare term in a question or option label to flag, and the false-positive control to hold; RD chooses the mechanism.
- Q-2 Non-blocking: the term map is the forbidden set, so coverage is decided when the map is seeded. The brief fixes the seed (the 19 findings); whether the map also includes terms from the two fixed prompts is a judgment call, and AC-6 requires the 19 at minimum.

## Handoff

- to peaks-rd: `.peaks/_runtime/2026-12-08-session-ec008e/rd/requests/2026-12-08-plain-language-judgment.md`
- to peaks-qa: `.peaks/_runtime/2026-12-08-session-ec008e/qa/requests/2026-12-08-plain-language-judgment.md`
- Read first: the frozen idea brief, `model-plain-language-judgment.md`, `mvu-plain-language-judgment.md`, and the audit goal in `audit-goal/2026-12-08-plain-language-judgment.json`.
- Implementation surface (from the brief, no additions): `AGENTS.md`; `.peaks/standards/common/plain-language.md`; `src/services/standards/loop-engineering-readiness-lint.ts`; `tests/unit/standards/`; `.peaks/lint/plain-language-baseline.json`; `skills/peaks-maker/SKILL.md`; `skills/peaks-final-review/SKILL.md`; `skills/peaks-eli5/SKILL.md` plus its census and baseline rows.
- QA focus: AC-3, AC-4 and AC-5 are the executable evidence; AC-7 is the live-gate evidence; AC-8 covers the vendored skill's invariants.

## Status

- created: 2026-12-08T03:10:48.820Z
- last update: 2026-12-08T03:19:14.605Z
- state: handed-off
- user confirmation: frozen 2026-12-08T03:07:19Z; acceptedChoice "按草稿冻结。" (verbatim, idea brief)
