// tests/unit/services/control/evidence-density.test.ts
//
// Unit tests for the control-contract evidence-density derivation: a pure,
// exhaustive switch that turns a FailureCost into an EvidenceDensity and a
// retro threshold. The module has no fs, clock, env or network boundary and
// prints nothing, so only the behavior dimension applies.
//
// Dimensions covered:
//   - behavior: each FailureCost maps to its documented density and threshold
// Dimensions omitted:
//   - render: the returned value IS the behavior; there is no separate
//     serialized output surface to assert.
//   - integration: the module is pure — no boundary to mock.
//   - a11y: no human-visible text or exit code.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import type { FailureCost } from '~/src/services/control/control-contract-types.js';
import {
  deriveEvidenceDensity,
  deriveRetroThreshold
} from '~/src/services/control/evidence-density.js';

declareDimensions(
  'tests/unit/services/control/evidence-density.test.ts',
  ['behavior'],
  [
    { dim: 'render', reason: 'the returned value is the behavior; no separate output surface' },
    { dim: 'integration', reason: 'pure module: no fs/clock/env/network boundary to mock' },
    { dim: 'a11y', reason: 'no human-visible text or exit code' }
  ]
);

describe('Scenario: behavior — deriveEvidenceDensity', () => {
  it('when the cost is reversible, should map to post-hoc sampling', () => {
    // given: the reversible failure-cost level
    // when: deriveEvidenceDensity is called
    // then: it returns post-hoc-sample
    expect(deriveEvidenceDensity('reversible')).toBe('post-hoc-sample');
  });

  it('when the cost is needs-discovery, should map to pre and post', () => {
    // given: the needs-discovery failure-cost level
    // when: deriveEvidenceDensity is called
    // then: it returns pre-and-post
    expect(deriveEvidenceDensity('needs-discovery')).toBe('pre-and-post');
  });

  it('when the cost is irreversible, should map to pre-independent-full', () => {
    // given: the irreversible failure-cost level
    // when: deriveEvidenceDensity is called
    // then: it returns pre-independent-full
    expect(deriveEvidenceDensity('irreversible')).toBe('pre-independent-full');
  });

  it('when the cost is outside the union at runtime, should pass it through instead of inventing a density', () => {
    // given: a failure cost that reached the module past the type boundary
    // when: deriveEvidenceDensity is called
    // then: the never-guard returns the value unchanged and never maps it onto a real density
    expect(deriveEvidenceDensity('unlisted' as FailureCost)).toBe('unlisted');
  });
});

describe('Scenario: behavior — deriveRetroThreshold', () => {
  it('when the cost is reversible, should demand the highest retro bar', () => {
    // given: the reversible failure-cost level
    // when: deriveRetroThreshold is called
    // then: it returns three escape slices and two human interventions
    expect(deriveRetroThreshold('reversible')).toEqual({
      minEscapeSlices: 3,
      minHumanInterventions: 2
    });
  });

  it('when the cost is needs-discovery or irreversible, should lower the bar', () => {
    // given: the two lower-cost failure-cost levels
    // when: deriveRetroThreshold is called for each
    // then: each returns its documented threshold
    expect(deriveRetroThreshold('needs-discovery')).toEqual({
      minEscapeSlices: 2,
      minHumanInterventions: 1
    });
    expect(deriveRetroThreshold('irreversible')).toEqual({
      minEscapeSlices: 1,
      minHumanInterventions: 0
    });
  });

  it('when the cost is outside the union at runtime, should pass it through instead of inventing a threshold', () => {
    // given: a failure cost that reached the module past the type boundary
    // when: deriveRetroThreshold is called
    // then: the never-guard returns the value unchanged and never maps it onto a real threshold
    expect(deriveRetroThreshold('unlisted' as FailureCost)).toBe('unlisted');
  });
});
