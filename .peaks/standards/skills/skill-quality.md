# Skill quality rubric (peaks-loop and downstream)

> Effective 2026-12-03. The rubric is shared with downstream users through the
> skill-quality capability (a bundled deterministic scorer, later a sedimented
> bee). It is **not** a new top-level `peaks` CLI verb; the LLM runs the scorer
> on the user's behalf. The maintainer law below is the canonical definition;
> the shipped scorer carries the same checks.

## Why

The repo has 30 `skills/**/SKILL.md` files and no quality standard for the
documents themselves. The Darwin ratchet (`peaks evolution`) measures behavior
through observed metrics; it does not score a SKILL.md. This law adds the
missing ruler for maintainers.

It adapts the 9-dimension rubric of `darwin-skill` 2.1 (alchaincyf), which is
itself based on SkillLens (arXiv 2605.23899) and SkillOpt (arXiv 2605.23904).
Two findings from that work are binding here:

1. **An absolute LLM-judge score is a sample, not a measurement.** The same
   unchanged text scores ±8 across judges. Absolute scores are for triage only.
2. **Keep/revert uses paired comparison by the same judge, odd N, majority
   vote.** Never an absolute delta.

L1 (this law) is deterministic: no LLM, no judge. L2 (effect) is a later slice.

## Scoring

Each dimension is scored 0–10, then weighted. Dimensions 1–7 and 9 are L1
(static). Dimension 8 is measured and is excluded from the L1 score; the L1
score is normalized over the available 77 points so it still reads 0–100.

`l1Score = round( Σ(dim / 10 × weight) / 77 × 1000 ) / 10`

When a valid measurement exists, dimension 8 activates and the **composite**
uses all 100 points. The L1 ratchet keeps comparing `l1Score` only, so a newly
measured skill does not register as a regression.

| # | Dimension | Weight | Static checks (each item's points sum to 10) |
|---|---|---|---|
| 1 | Frontmatter | 7 | name == directory (2); description non-empty and ≤1024 chars (2); states what it does (2); states triggers / 触发 / quoted phrases (2); no empty tail ("灵活应用", "根据情况判断", "视情况而定") (1); metadata/visibility valid (1) |
| 2 | Workflow clarity | 12 | ≥3 numbered steps or step headings (4); each step names an input, output, or artifact (3); order and cross-references explicit (2); a sequence/diagram exists (1) |
| 3 | Failure modes | 12 | ≥1 explicit "if X fails → Y" branch (4); ≥1 named fallback (3); error/validation rules (2); no silent-drop language (1) |
| 4 | Checkpoints | 6 | ≥2 explicit markers (AskUserQuestion / STOP / 🔴 / 确认 / gate) (5); markers precede irreversible or outward actions (3); density proportionate (2) |
| 5 | Actionable specificity | 18 | soft-phrase density ≤1 per 1000 chars (4); ≥3 concrete parameters, formats, or examples (3); no imperative "建议 / 可以考虑 / 视情况" (3) |
| 6 | Resource integration | 4 | every backticked relative path resolves (6); every `/peaks-*` name exists (4) |
| 7 | Architecture | 12 | ≥3 top-level sections (2); no duplicated paragraph ≥2 lines (2); no AI-filler phrases (2); ≤600 lines (2); heading levels do not skip (2) |
| 8 | Measured effect | 23 | 2–3 test prompts; one generation with the skill and one without, in separate contexts; 3 independent judges per prompt choose blind with randomized order; majority per prompt → win/loss/tie. `effectScore = 10 × (wins + 0.5 × ties) / n`; dry runs ≤30% or the dimension is unmeasured. The comparative arm is the **fair baseline**: the baseline gets the same goal/contract and the same tools, but not the SKILL.md. Judges must verify any claimed command output (a judge with tools re-runs it); a claimed result the repository contradicts is fabrication and loses the vote |
| 9 | Counter-examples | 6 | a negative section (不要 / 禁止 / 反例 / Hard rules / Out of scope / NOT for) (4); ≥3 concrete negative items (4); risk actions named (2) |

The shared `peaks:loop-hygiene` block is blanked before scoring. It is one
insert, not 30 documents; scoring it would reward copying rather than skill
design.

## Hard findings (gate failures, independent of score)

- A backticked relative path that does not resolve from the skill directory.
- A line that tells the **user** to type a `peaks` verb (zero-basis rule). Reuse
  the existing `loop-engineering-readiness` lint rather than reimplementing it;
  if a reimplementation is unavoidable, add a parity test against the original.
- A `skills/*/SKILL.md` with no baseline entry.

The shared `peaks:loop-hygiene` block is **optional in the general scorer**:
downstream skills may not have one. In this repository its presence and
byte-identity are enforced separately by the loop-hygiene-block test, not by
the scorer; the scorer strips the block when present so its text never changes
a score.

Hard findings are recorded in the baseline as a set. The gate fails when a
finding appears that the baseline did not already record; removing findings is
always allowed. This is the same ratchet shape as the gate baseline: existing
debt is snapshotted, new debt is refused.

## Baseline and gate

- Scorer: bundled with the skill-quality capability. In this repository the
  implementation lives under the peaks-maker skill, with its unit tests beside
  the other skill tests.
- Baseline: a skill-quality-baseline.json file under `.peaks/lint/` for this
  repository's 30 skills. A downstream project gets its own baseline on first
  run.
- `--check` refuses when any skill's normalized score is below its baseline, or
  when it has a hard finding absent from the baseline.
- `--update` rewrites the baseline; it is a deliberate action, reviewed in the
  diff like any other ceiling.
- The maintainer gate runs `--check` when a staged change touches `skills/**`,
  and in the repo-wide pre-push pass. A skill added without a baseline entry
  fails until `--update` is run and reviewed.
- At the sediment gate the score is **recorded, not blocking**: peaks-maker
  runs the scorer before retain/promote and writes the score into the release
  changelog (`skill-quality <score> (rubric 2026-12-03)`). Hard blocking waits
  until paired evaluation is stable.

## Keep/revert and measured effect (L2)

A proposed SKILL.md edit is evaluated by paired comparison: the same judge sees
the old and new text (order randomized), odd N ≥ 3, and the majority decides.
Absolute scores rank which skill to work on; they never decide keep/revert.
The person sees only the keep/revert choice.

The measurement record is one JSON per skill, keyed by its tree-relative name,
stored under the project's observability directory:

```json
{
  "skill": "peaks-code",
  "rubricVersion": "2026-12-04",
  "measuredAt": "<ISO>",
  "prompts": [{ "id": "code-1", "verdict": "win", "dryRun": false }]
}
```

The scorer's measurements flag reads that record and reports `effectScore`
(0–10 or null), `effectMeasured`, and `composite` (0–100 or null). The baseline
stores `effect` and `composite` beside the L1 score for visibility; the ratchet
still gates on L1.

## Not in scope

- No vendored darwin-skill code, scripts, or SKILL.md.
- No new `peaks` command, no new `skills/**` entry, no downstream template.
- No LLM-judge score as a gate. L1 is deterministic by construction.
