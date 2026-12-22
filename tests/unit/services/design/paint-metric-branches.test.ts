// tests/unit/services/design/paint-metric-branches.test.ts
//
// Remaining reachable branches in the dependency-free PNG paint metric:
// the Paeth up-left predictor arm, unknown ancillary chunks, a missing IHDR,
// measurePng refusal propagation and short pixel buffers.
//
// Dimensions covered: render, behavior, integration, a11y.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  decodePng,
  isNearUniform,
  measurePng,
  paintMetric,
  type PaintMetric
} from '../../../../src/services/design/paint-metric.js';
import { rgbPng, withChunk, withoutChunk } from '../../design/_png-bytes.js';

declareDimensions('tests/unit/services/design/paint-metric-branches.test.ts', [
  'render',
  'behavior',
  'integration',
  'a11y'
]);

const VALID = rgbPng({ width: 4, height: 4, pixel: () => [1, 2, 3] });

describe('Scenario: behavior — Paeth predictor and metric arithmetic', () => {
  it('when the Paeth predictor selects the upper-left neighbour, should decode exactly', () => {
    // given: a 2×2 pattern whose second-row second pixel makes upLeft the closest predictor
    // when: the same pixels are encoded with filter 0 and filter 4 (Paeth)
    // then: both decodes produce the identical pixel bytes
    const pixel = (x: number, y: number): readonly [number, number, number] => {
      if (y === 0) return x === 0 ? [10, 10, 10] : [25, 25, 25];
      return [0, 0, 0];
    };
    const baseline = decodePng(rgbPng({ width: 2, height: 2, pixel, filter: 0 }));
    const paeth = decodePng(rgbPng({ width: 2, height: 2, pixel, filter: 4 }));
    if (!baseline.ok || !paeth.ok) throw new Error('expected both decodes to succeed');
    expect(Array.from(paeth.pixels)).toEqual(Array.from(baseline.pixels));
    expect(Array.from(baseline.pixels)).toEqual([10, 10, 10, 25, 25, 25, 0, 0, 0, 0, 0, 0]);
  });

  it('when a pixel buffer is shorter than the declared canvas, should treat channels as zero', () => {
    // given: an empty byte buffer declared as a 1×1 RGB canvas
    // when: paintMetric reads red, green and blue for that pixel
    // then: all three missing channels fall back to zero and one black colour is counted
    expect(paintMetric(Buffer.alloc(0), 1, 1, 3)).toEqual({
      nonModalPct: 0,
      quantisedColours: 1,
      luminanceStd: 0
    });
  });

  it('when the flatness clause sits above the primary threshold, should apply both clauses', () => {
    // given: metrics where only the corroborating colour/std clause blocks
    // when: isNearUniform evaluates each metric
    // then: one of either clause is enough to classify the frame as near-uniform
    const flat: PaintMetric = { nonModalPct: 1.5, quantisedColours: 8, luminanceStd: 1.99 };
    expect(isNearUniform(flat)).toBe(true);
    expect(isNearUniform({ ...flat, luminanceStd: 2 })).toBe(false);
    expect(isNearUniform({ ...flat, quantisedColours: 9, luminanceStd: 0 })).toBe(false);
    expect(isNearUniform({ ...flat, nonModalPct: 0.99, quantisedColours: 100 })).toBe(true);
  });
});

describe('Scenario: integration — PNG chunk stream boundaries', () => {
  it('when an unknown ancillary chunk precedes IDAT, should ignore and decode it', () => {
    // given: a valid PNG with an unknown tEXt chunk inserted before IDAT
    // when: it is decoded and measured
    // then: the unknown chunk is skipped and the metric matches the plain PNG
    const withText = withChunk(VALID, 'tEXt', Buffer.from([1, 2, 3]));
    const plain = measurePng(VALID);
    const measured = measurePng(withText);
    if (!plain.ok || !measured.ok) throw new Error('expected both measures to succeed');
    expect(measured.metric).toEqual(plain.metric);
  });

  it('when no IHDR chunk is present, should refuse with a no-IHDR reason', () => {
    // given: a PNG stream with its IHDR chunk removed and one holding only the signature
    // when: each is decoded
    // then: both are refused as having no IHDR chunk
    const missingHeader = decodePng(withoutChunk(VALID, 'IHDR'));
    const signatureOnly = decodePng(VALID.subarray(0, 8));
    if (missingHeader.ok || signatureOnly.ok) throw new Error('expected refusals');
    expect(missingHeader.reason).toBe('no IHDR chunk');
    expect(signatureOnly.reason).toBe('no IHDR chunk');
  });

  it('when a chunk length exceeds the remaining bytes, should name the truncated chunk type', () => {
    // given: a PNG cut off in the middle of its IHDR chunk
    // when: decodePng runs
    // then: the refusal names the truncated chunk type
    const refused = decodePng(VALID.subarray(0, 20));
    if (refused.ok) throw new Error('expected a refusal');
    expect(refused.reason).toBe('a truncated IHDR chunk');
  });
});

describe('Scenario: render — measurePng returns the metric on success and a value on refusal', () => {
  it('when a valid PNG is measured, should return the metric shape', () => {
    // given: a valid 4×4 RGB PNG
    // when: measurePng decodes and measures it
    // then: the result is ok and carries the three metric fields
    const measured = measurePng(VALID);
    expect(measured.ok).toBe(true);
    if (!measured.ok) throw new Error(measured.reason);
    expect(Object.keys(measured.metric).sort()).toEqual([
      'luminanceStd',
      'nonModalPct',
      'quantisedColours'
    ]);
  });

  it('when measurePng receives non-PNG bytes, should return the refusal instead of throwing', () => {
    // given: short non-PNG bytes and a valid PNG truncated to four bytes
    // when: measurePng runs on each
    // then: each returns ok:false with the decoder reason
    const wrongMagic = measurePng(Buffer.from('not a png at all', 'ascii'));
    const truncated = measurePng(VALID.subarray(0, 4));
    expect(wrongMagic).toEqual({ ok: false, reason: 'a missing PNG signature' });
    expect(truncated).toEqual({ ok: false, reason: 'a truncated PNG signature' });
  });
});

describe('Scenario: a11y — refusal reasons are specific and actionable', () => {
  it('when a PNG shape is unsupported, should explain the exact refusal', () => {
    // given: a PNG with no IDAT chunk
    // when: decodePng runs
    // then: the reason states which chunk is missing
    const refused = decodePng(withoutChunk(VALID, 'IDAT'));
    if (refused.ok) throw new Error('expected a refusal');
    expect(refused.reason).toBe('no IDAT chunk');
  });
});
