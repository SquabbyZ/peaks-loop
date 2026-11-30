// tests/unit/services/control/criteria-injection-block.test.ts
//
// Ledger tests for the criteria block's exact rendered shape: the header/line
// join order, the blank separator, the absence of a trailing newline, the
// suspect marker standing apart from the active one, and the caller's array
// staying untouched when the block is resolved. The module has no fs, clock,
// env or network boundary and prints nothing, so only the behavior dimension
// applies.
//
// Dimensions covered:
//   - behavior: exact block layout, marker split, delegate exclusion and
//     input immutability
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
  'tests/unit/services/control/criteria-injection-block.test.ts',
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

describe('Scenario: behavior — rendered block shape', () => {
  it('when two active criteria arrive in reverse id order, should keep the supplied order without a trailing newline', () => {
    // given: two active criteria supplied as c-2 then c-1
    // when: formatCriteriaInjection runs
    // then: the already-selected order is kept verbatim under one header with no trailing newline
    const block = formatCriteriaInjection([criterion('c-2', 'active'), criterion('c-1', 'active')]);
    expect(block).toBe(`${HEADER}\n\n- c-2 [active] statement c-2\n- c-1 [active] statement c-1`);
    expect(block.endsWith('\n')).toBe(false);
  });

  it('when a suspect and an active criterion are mixed, should carry each marker on its own supplied line', () => {
    // given: an active criterion then a suspect criterion
    // when: formatCriteriaInjection runs
    // then: each line keeps its own status marker and only the suspect carries the warning
    const block = formatCriteriaInjection([
      criterion('c-1', 'active'),
      criterion('c-5', 'suspect')
    ]);
    const lines = block.split('\n').filter((line) => line.startsWith('- '));
    expect(lines[0]).toBe('- c-1 [active] statement c-1');
    expect(lines[1]).toBe(`- c-5 ${SUSPECT_MARKER} statement c-5`);
    expect(block.split(SUSPECT_MARKER)).toHaveLength(2);
  });

  it('when a multi-word statement is supplied, should keep the whole statement on the one line', () => {
    // given: one active criterion whose statement spans several words
    // when: formatCriteriaInjection runs
    // then: the statement stays on a single item line rather than wrapping
    const block = formatCriteriaInjection([
      criterion('c-1', 'active', 'keep the slice small and reversible')
    ]);
    const lines = block.split('\n').filter((line) => line.startsWith('- '));
    expect(lines).toEqual(['- c-1 [active] keep the slice small and reversible']);
  });
});

describe('Scenario: behavior — resolved injection leaves the caller alone', () => {
  it('when the caller passes an unsorted array, should leave that array unmutated after resolving', () => {
    // given: a caller-owned array in reverse id order
    // when: resolveCriteriaInjection runs
    // then: the caller's array keeps its original order and every element
    const input = [criterion('c-3', 'active'), criterion('c-1', 'active')];
    resolveCriteriaInjection(input);
    expect(input.map((item) => item.id)).toEqual(['c-3', 'c-1']);
  });

  it('when a retired criterion sits beside an active one, should omit it from the block and the applied ids', () => {
    // given: an active criterion and a retired criterion
    // when: resolveCriteriaInjection runs
    // then: the retired criterion reaches neither the text nor the applied set
    const result = resolveCriteriaInjection([
      criterion('c-1', 'active'),
      criterion('c-2', 'retired')
    ]);
    expect(result.appliedIds).toEqual(['c-1']);
    expect(result.block).not.toContain('c-2');
  });
});
