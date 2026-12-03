# Skill quality rubric (shipped copy)

This is the downstream copy of the rubric peaks-loop uses on its own skills.
The canonical maintainer law lives in the peaks-loop repository; this copy is
what the bundled scorer implements.

## Why a rubric

A skill is a document that drives an agent. Structure alone is not quality, but
structure is the part a deterministic check can measure without an LLM. The
rubric adapts the 9 dimensions of `darwin-skill` 2.1 (based on SkillLens,
arXiv 2605.23899, and SkillOpt, arXiv 2605.23904). Two findings from that work
are binding:

1. An absolute LLM-judge score is a sample, not a measurement: the same text
   scores ±8 across judges. Absolute scores are for triage only.
2. Keep/revert uses paired comparison by the same judge, odd N, majority vote.

## Score

Each dimension is scored 0–10 and weighted. Dimensions 1–7 and 9 are static
(L1). Dimension 8 needs measured runs and is deferred; the L1 score is
normalized over the available 77 points so it still reads 0–100:

`score100 = round( Σ(dim / 10 × weight) / 77 × 1000 ) / 10`

The report always states that the effect dimension was not measured.

| # | Dimension | Weight | What it checks |
|---|---|---|---|
| 1 | Frontmatter | 7 | name matches the directory; description non-empty and ≤1024 chars; says what it does; says when to use it / triggers; no empty tail such as "灵活应用"; metadata valid |
| 2 | Workflow clarity | 12 | ≥3 numbered steps or step headings; each step names an input, output, or artifact; order and cross-references explicit; a sequence or diagram exists |
| 3 | Failure modes | 12 | ≥1 explicit "if X fails → Y" branch; ≥1 named fallback; error/validation rules; no silent-drop language |
| 4 | Checkpoints | 6 | ≥2 explicit markers (a question to the person, STOP, a red flag, a gate); markers precede irreversible or outward actions; density proportionate |
| 5 | Actionable specificity | 18 | soft-phrase density ≤1 per 1000 chars; ≥3 concrete parameters, formats, or examples; no imperative "建议 / 可以考虑 / 视情况" |
| 6 | Resource integration | 4 | every backticked relative path resolves from the skill directory; every `/peaks-*` name exists |
| 7 | Architecture | 12 | ≥3 top-level sections; no duplicated paragraph; no AI-filler phrases; ≤600 lines; heading levels do not skip |
| 8 | Measured effect | 23 | later slice: 2–3 test prompts, paired same-judge comparison against a no-skill baseline; dry runs stay ≤30% |
| 9 | Counter-examples | 6 | a negative section (不要 / 禁止 / 反例 / Hard rules / Out of scope / NOT for); ≥3 concrete negative items; risk actions named |

The shared loop-hygiene block is stripped before scoring. It is one insert, not
a per-skill design.

## Hard findings

- A backticked relative path that does not resolve from the skill directory.
- A line that tells the **user** to type a `peaks` verb.
- A baseline entry is missing for a scored skill (on `--check`).

The loop-hygiene block is optional here: downstream skills may not have one.

## Baseline and ratchet

- The scorer is bundled with peaks-maker; run it on a skill directory, or on a
  whole skills tree.
- `--check` refuses a score below its baseline, or a hard finding absent from
  the baseline.
- `--update` rewrites the baseline; it refuses to lower a score or drop a hard
  finding without an explicit `--force`, and a forced write prints a warning.
- A skill added without a baseline entry fails `--check` until `--update` is
  run and reviewed.

## Sediment gate

Before a bee is retained or promoted, run the scorer on its body. Show the
person the score and the weakest dimension, and ask whether to keep, refine, or
stop. On retain, write the score into the release changelog
(`skill-quality <score> (rubric 2026-12-03)`) so it travels with the release;
it does not hard-block yet.

## Keep/revert (later slice)

A proposed edit is judged by paired comparison: the same judge sees the old and
new text with order randomized, odd N ≥ 3, majority decides. Absolute scores
rank where to work; they never decide keep/revert. The person sees only the
keep/revert choice.
