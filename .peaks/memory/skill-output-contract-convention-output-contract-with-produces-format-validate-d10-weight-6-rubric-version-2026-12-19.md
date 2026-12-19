---
name: skill-output-contract-convention-output-contract-with-produces-format-validate-d10-weight-6-rubric-version-2026-12-19
description: skill output contract convention — ## Output contract with Produces/Format/Validate, d10 weight 6, rubric version 2026-12-19
metadata:
  type: convention
  sourceArtifact: .peaks/_runtime/2026-12-19-session-d2598d/txt/handoff.md
---

Every scored `skills/**/SKILL.md` in peaks-loop carries exactly one H2 `## Output contract` section with one line each `- Produces:`, `- Format:`, `- Validate:`; the single format specification lives at `skills/peaks-maker/references/skill-quality-rubric.md` (139 lines, ≤250 budget), and `skills/peaks-maker/SKILL.md` only references it. Deterministic pure-text parser `skills/peaks-maker/scripts/lib/output-contract.mjs` exports `checkOutputContract(text)` (no I/O, no LLM, no network) and emits `d10:` findings (skill key + element label + `(line N)` + fix hint) that enter `hardFindings`; missing section, duplicate section/label, empty, placeholder, or weak substance fails closed. `RUBRIC_VERSION` is `'2026-12-19'`; `DIMENSION_NAMES.d10 = 'output contract'`; `WEIGHTS` rebalanced inside the existing L1 total 77: `d5` 18→12 and `d10` = 6 (d8 = 23, composite still 100); `report.mjs` derives headers from `RUBRIC_VERSION` / `L1_TOTAL_WEIGHT` / `COMPOSITE_TOTAL_WEIGHT`. Baseline `.peaks/lint/skill-quality-baseline.json` records `rubricVersion: 2026-12-19`, 39 entries, all `hardFindings: []`.
