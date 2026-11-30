// tests/unit/services/observability/compliance-control-block.test.ts
//
// Unit tests for the optional control block attached to a compliance spec and
// the pure reader that exposes its evidence density.
//
// Dimensions covered:
//   - behavior: the declared density is returned; its absence reads as null
// Dimensions omitted:
//   - render: the reader returns a bare union value, not an output surface.
//   - integration: both calls are pure reads over in-memory literals; no file,
//     process, network or clock is touched.
//   - a11y: no human-visible text or exit code.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { specEvidenceDensity } from '~/src/services/observability/compliance-spec.js';
import { PEAKS_RD_SPEC } from '~/src/services/observability/compliance-specs/peaks-rd.spec.js';

declareDimensions(
  'tests/unit/services/observability/compliance-control-block.test.ts',
  ['behavior'],
  [
    { dim: 'render', reason: 'the reader returns a bare union value, not an output surface' },
    {
      dim: 'integration',
      reason:
        'both calls are pure reads over in-memory literals; no file, process, network or clock'
    },
    { dim: 'a11y', reason: 'no human-visible text or exit code' }
  ]
);

describe('Scenario: behavior — specEvidenceDensity', () => {
  it('when a spec carries a control block, should return its declared density', () => {
    // given: the pilot peaks-rd spec, whose control block declares needs-discovery
    // when: specEvidenceDensity is called on it
    // then: the derived pre-and-post density is returned
    expect(specEvidenceDensity(PEAKS_RD_SPEC)).toBe('pre-and-post');
  });

  it('when a spec carries no control block, should return null', () => {
    // given: a minimal spec with no control block
    // when: specEvidenceDensity is called on it
    // then: it returns null instead of throwing
    expect(specEvidenceDensity({ id: 'x', source: 's', owner: 'o', steps: [] })).toBeNull();
  });

  it('when the pilot spec declares its lane, should name its quantity, cost and derived density', () => {
    // given: the pilot peaks-rd spec, the first spec to declare a control block
    // when: its control block is read directly
    // then: it names correctness at discovery cost with the density that cost implies
    expect(PEAKS_RD_SPEC.control).toMatchObject({
      controlledQuantity: 'correctness',
      failureCost: 'needs-discovery',
      evidenceDensity: 'pre-and-post'
    });
  });
});
