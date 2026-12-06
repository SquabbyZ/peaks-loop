import type { ArtifactPrerequisite } from './artifact-prerequisites.js';

/**
 * The pre-code feedforward quality contract (5.0.5).
 *
 * WHY A ROW AND NOT ADVICE. `skills/peaks-methodology/references/first-pass-quality.md`
 * asks RD to write a scope / inputs / outputs / size-budget / states /
 * tests-first / non-goals contract before the first edit, but nothing read it
 * back at handoff — a slice could deliver every other artifact to QA with no
 * contract on disk and the gate stayed green. This row makes the contract an
 * `rd:qa-handoff` artifact, so "the contract exists" is a measurable handoff
 * fact instead of a prose request.
 *
 * THE GRACE WINDOW IS DELIBERATE. The row ships in the 5.0.x line, and the rids
 * already in flight under that line were written before the artifact was
 * demanded. It is required from `v5.1.0`: below that release a missing file is
 * the named `QUALITY_CONTRACT_GRACE` warning, and at or above it the gate's own
 * hard branch refuses the handoff. `hardFailAfterWindow` is what turns the
 * closed window into that hard branch (see `missingPrerequisiteWarning`), so no
 * second grace mechanism is added.
 *
 * AN EMPTY FILE IS NEVER A PASS. The markers are body markers, so a present
 * file that carries only some of the sections is refused as a `body` violation
 * — the same shape every other row uses.
 */
export const QUALITY_CONTRACT: ArtifactPrerequisite = {
  relativePath: 'rd/quality-contract-<rid>.md',
  description:
    'Feedforward quality contract written before the first edit — scope, inputs, outputs, size budget, states, tests first, non-goals. Advisory wording, hard prerequisite: a missing file is the QUALITY_CONTRACT_GRACE warning before v5.1.0 and a hard rd:qa-handoff refusal from v5.1.0.',
  mustContain: [
    '## Quality contract',
    'scope',
    'inputs',
    'outputs',
    'size budget',
    'states',
    'tests first',
    'non-goals'
  ],
  // The section anchor must be a real markdown heading, not a prose mention.
  headingMustContain: ['Quality contract'],
  backCompat: true,
  backCompatUntil: 'v5.1.0',
  hardFailAfterWindow: true
};
