// tests/unit/services/design/paint-metric-inflate-refusal.test.ts
//
// The IDAT inflate refusal arm where zlib throws a value that is not an Error:
// the decoder must still turn it into a named refusal instead of crashing.
//
// Dimensions covered: render, behavior, integration, a11y.

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { measurePng } from '../../../../src/services/design/paint-metric.js';
import { rgbPng } from '../../design/_png-bytes.js';

declareDimensions('tests/unit/services/design/paint-metric-inflate-refusal.test.ts', [
  'render',
  'behavior',
  'integration',
  'a11y'
]);

const seam = vi.hoisted(() => ({
  thrown: undefined as { value: unknown } | undefined
}));

vi.mock('node:zlib', async () => {
  const actual = await vi.importActual<typeof import('node:zlib')>('node:zlib');
  return {
    ...actual,
    inflateSync: (data: Buffer, options?: { maxOutputLength?: number }) => {
      if (seam.thrown !== undefined) throw seam.thrown.value;
      return actual.inflateSync(data, options);
    }
  };
});

const VALID = rgbPng({ width: 2, height: 2, pixel: () => [10, 20, 30] });

describe('Scenario: paint-metric — inflate refusals', () => {
  beforeEach(() => {
    seam.thrown = undefined;
  });

  it('when inflate throws a non-Error value, should refuse with the stringified detail', () => {
    // given: a valid PNG whose inflate seam throws a plain string
    // when: measurePng decodes it
    // then: the refusal carries the stringified non-Error detail
    seam.thrown = { value: 'plain-inflate-failure' };
    const measured = measurePng(VALID);
    expect(measured).toEqual({
      ok: false,
      reason: 'an IDAT stream that did not inflate (plain-inflate-failure)'
    });
  });

  it('when inflate throws an Error, should refuse with its message', () => {
    // given: a valid PNG whose inflate seam throws an Error instance
    // when: measurePng decodes it
    // then: the refusal carries the Error message
    seam.thrown = { value: new Error('corrupt-deflate-stream') };
    const measured = measurePng(VALID);
    expect(measured).toEqual({
      ok: false,
      reason: 'an IDAT stream that did not inflate (corrupt-deflate-stream)'
    });
  });
});
