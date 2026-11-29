// tests/unit/services/control/criteria-injection.test.ts
//
// Unit tests for the criteria block spliced into a dispatch prompt: the
// selection is exactly `selectCriteriaForDecision`'s (never re-implemented
// here), a suspect criterion stays in the block carrying its warning (R3-2), a
// candidate never reaches the block, and the applied ids are reported in block
// order (R2-6). The module has no fs, clock, env or network boundary and prints
// nothing, so only the behavior dimension applies.
//
// Dimensions covered:
//   - behavior: empty/candidate exclusion, header+id+statement, suspect marker,
//     cap of three and applied-id order
// Dimensions omitted:
//   - render: the returned string IS the behavior; there is no separate
//     serialized output surface to assert.
//   - integration: pure module — no boundary to mock.
//   - a11y: no human-visible text or exit code.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import type { Criterion, CriterionStatus } from '~/src/services/control/criterion.js';
import {
  formatCriteriaInjection,
  resolveCriteriaInjection
} from '~/src/services/control/criteria-injection.js';

declareDimensions(
  'tests/unit/services/control/criteria-injection.test.ts',
  ['behavior'],
  [
    { dim: 'render', reason: 'the returned string is the behavior; no separate output surface' },
    { dim: 'integration', reason: 'pure module: no fs/clock/env/network boundary to mock' },
    { dim: 'a11y', reason: 'no human-visible text or exit code' }
  ]
);

const HEADER = '## Criteria in force (cite the id you relied on)';
const SUSPECT_MARKER = '[suspect — do not apply directly]';

function criterion(id: string, status: CriterionStatus, statement = `statement ${id}`): Criterion {
  return {
    id,
    statement,
    layer: 'method',
    status,
    predicate: { kind: 'gate-fail-at-least', gateId: 'verify-pipeline', count: 2 },
    supportingTickets: ['rid-1', 'rid-2'],
    promotedAt: null,
    signature: null
  };
}

function itemLines(block: string): string[] {
  return block.split('\n').filter((line) => line.startsWith('- '));
}

describe('Scenario: behavior — formatCriteriaInjection', () => {
  it('when no criterion is supplied, should return an empty block with no header', () => {
    // given: an empty criterion list
    // when: formatCriteriaInjection runs
    // then: the block is the empty string, not a header with no items
    expect(formatCriteriaInjection([])).toBe('');
  });

  it('when one active criterion is supplied, should emit the header, its id and its statement', () => {
    // given: a single active criterion
    // when: formatCriteriaInjection runs
    // then: the block is exactly the header, a blank line and one active line
    const block = formatCriteriaInjection([criterion('c-1', 'active', 'keep the slice small')]);
    expect(block).toBe(`${HEADER}\n\n- c-1 [active] keep the slice small`);
  });

  it('when a suspect criterion is supplied, should keep its line marked as do-not-apply', () => {
    // given: one suspect criterion
    // when: formatCriteriaInjection runs
    // then: its line carries the warning marker rather than [active]
    const block = formatCriteriaInjection([criterion('c-2', 'suspect')]);
    expect(block).toContain(`- c-2 ${SUSPECT_MARKER} statement c-2`);
    expect(block).not.toContain('- c-2 [active]');
  });
});

describe('Scenario: behavior — resolveCriteriaInjection', () => {
  it('when a candidate is the only input, should return no block and no applied ids', () => {
    // given: a single candidate criterion
    // when: resolveCriteriaInjection runs
    // then: nothing is injected because a candidate was never approved
    expect(resolveCriteriaInjection([criterion('c-1', 'candidate')])).toEqual({
      block: '',
      appliedIds: []
    });
  });

  it('when five eligible criteria are supplied, should inject exactly three in block order', () => {
    // given: four active criteria and a suspect one with a higher id
    // when: resolveCriteriaInjection runs
    // then: selection serves the suspect first, caps at three, and appliedIds matches block order
    const criteria = [
      criterion('c-1', 'active'),
      criterion('c-2', 'active'),
      criterion('c-3', 'active'),
      criterion('c-4', 'active'),
      criterion('c-9', 'suspect')
    ];
    const result = resolveCriteriaInjection(criteria);
    const lines = itemLines(result.block);
    expect(lines).toHaveLength(3);
    expect(result.appliedIds).toEqual(['c-9', 'c-1', 'c-2']);
    expect(lines.map((line) => line.split(' ')[1])).toEqual([...result.appliedIds]);
  });
});
