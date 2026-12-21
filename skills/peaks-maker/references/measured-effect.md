# Measured effect (L2)

Dimension 8 asks a different question from the static dims: does the skill
actually improve the output? The answer comes from a paired comparison, never
from an absolute score.

## Why paired

An absolute LLM-judge score is a sample, not a measurement: the same unchanged
text scores ±8 across judges. A paired comparison asks the same judge to choose
between two outputs from the same prompt, which cancels the judge's scale. Odd
N ≥ 3, majority decides; order is randomized per judge.

## Protocol

For each prompt in the skill's `test_prompts.json` (2–3 of them):

1. **Generate in separate contexts.**
   - **With the skill:** one generator receives the full SKILL.md and the
     prompt.
   - **Baseline:** one generator receives only the prompt. It must not see the
     SKILL.md, the expected outcome, or the other output.
   Neither generator sees the other's output.
   - **Fair baseline (the comparative arm).** The baseline gets the same goal
     (the expected outcome as a contract) and the same tools, but never the
     SKILL.md. This asks whether the skill adds value over a competent agent
     that knows the goal; the blind arm above measures sensitivity, not added
     value.
2. **Anonymize.** Label the two outputs A and B; randomize the order per judge.
3. **Judge with three independent agents.** Each judge receives the prompt, the
   expected outcome, and the two outputs. It answers `A`, `B`, or `tie`, with
   one sentence of reason. A judge must not be a generator of either output and
   must not know which side carries the skill. **A judge with tools verifies
   claimed command output** (`peaks …`, `git …`) by re-running it where that is
   read-only; an output the repository contradicts is fabrication and loses the
   vote, however confident it reads.
4. **Majority per prompt** → `win` (the skill output won), `loss`, or `tie`.
5. **Dry runs.** If generation is genuinely unavailable, mark the prompt
   `dryRun: true` and simulate the reasoning. Dry runs above 30% of the prompts
   make the effect dimension unmeasured; do not report a number.
6. **Aggregate.** With n non-dry prompts:
   `effectScore = 10 × (wins + 0.5 × ties) / n`.
   `effectMeasured` is true only when n > 0 and the dry-run share is ≤ 0.3.

## Record

Write one JSON file per skill, keyed by the skill's tree-relative name (for
example peaks-code or bee/peaks-rd), under the project's observability
directory:

```json
{
  "skill": "peaks-code",
  "rubricVersion": "2026-12-04",
  "measuredAt": "2026-12-04T00:00:00.000Z",
  "prompts": [
    { "id": "code-1", "verdict": "win", "dryRun": false }
  ]
}
```

Run the scorer with its measurements flag pointed at that directory (or at one
file for a single skill). The scorer computes the effect score and a composite;
the L1 baseline ratchet stays on the static score so a newly measured skill
does not register as a regression.

## Utility accounting

A skill, case or experience earns its place by both frequency and outcome: track how often
it fires and how often its outcome is accepted. One that fires often but rarely changes a
verdict is a retirement candidate; one that reliably changes a verdict is promoted to a
rule or a skill-evolution case. Pair the measurement with the pruning rule in
`skill-evolution-loop.md`.

## Rules

- Never fabricate a judge result or a generated output. A missing measurement is
  `null`, not a guess.
- Absolute scores rank where to work; they never decide keep/revert.
- The person sees the keep/revert choice, the score line and the weakest
  dimension; the LLM runs every command.
- Judges and generators are separate contexts; a single context that both
  writes and judges is not a measurement.
