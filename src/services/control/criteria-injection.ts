/**
 * The criteria block spliced into a dispatch prompt before the decision runs.
 *
 * The selection is `selectCriteriaForDecision`'s and only its — this module
 * never re-implements the ordering, filtering or the cap. A suspect criterion
 * stays in the block carrying its warning, because hiding it would lose the
 * counterexample memory (R3-2). The applied ids are reported alongside the text
 * so a dispatch can record which criteria were in force (R2-6), rather than
 * inferring it from the prompt.
 *
 * Pure: no fs, no clock. With nothing to inject the block is empty, never a
 * header with no items.
 */

import type { Criterion } from './criterion.js';
import { selectCriteriaForDecision } from './criterion-retrieval.js';

export interface CriteriaInjectionResult {
  readonly block: string;
  readonly appliedIds: readonly string[];
}

const HEADER = '## Criteria in force (cite the id you relied on)';

function markerOf(status: Criterion['status']): string {
  return status === 'suspect' ? '[suspect — do not apply directly]' : '[active]';
}

/** Format an already-selected list into the prompt block; empty list → empty block. */
export function formatCriteriaInjection(criteria: readonly Criterion[]): string {
  if (criteria.length === 0) return '';
  const lines = criteria.map(
    (criterion) => `- ${criterion.id} ${markerOf(criterion.status)} ${criterion.statement}`
  );
  return [HEADER, '', ...lines].join('\n');
}

/** Select the criteria in force, format them, and report their ids in block order. */
export function resolveCriteriaInjection(criteria: readonly Criterion[]): CriteriaInjectionResult {
  const selected = selectCriteriaForDecision({ criteria });
  return {
    block: formatCriteriaInjection(selected),
    appliedIds: selected.map((criterion) => criterion.id)
  };
}
