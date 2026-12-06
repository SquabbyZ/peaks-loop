// tests/unit/design/dom-measure.test.ts
//
// The pure half of the measured DOM facts: colour parsing, WCAG contrast,
// required ratios, the 4px ladder, type summarization and the unmeasured notes.
// Nothing here launches a browser; the adapter is injected separately.
//
// Dimensions covered:
//   - behavior:    contrast, required ratio, spacing and type summarization
//   - integration: the injected script compiles as real JavaScript
//   - render:      the measurement is plain serializable data
//   - a11y:        an unreadable value becomes a named note, never a zero
import { compileFunction } from 'node:vm';
import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import {
  DOM_MEASURE_SCRIPT,
  DOM_MEASURE_VIEWPORT,
  SPACING_LADDER_PX,
  contrastRatio,
  parseCssColor,
  requiredContrastRatio,
  summarizeDomMeasure,
  type RawDomMeasure
} from '../../../src/services/design/dom-measure.js';

declareDimensions('tests/unit/design/dom-measure.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const META = { url: 'http://localhost:3000/', viewport: DOM_MEASURE_VIEWPORT };

function rawText(
  overrides: Partial<RawDomMeasure['text'][number]> = {}
): RawDomMeasure['text'][number] {
  return {
    selector: 'p:nth-of-type(1)',
    text: 'Quarterly report',
    color: 'rgb(0, 0, 0)',
    background: 'rgb(255, 255, 255)',
    fontSize: 16,
    fontWeight: 400,
    lineHeight: 24,
    ...overrides
  };
}

function rawMeasure(overrides: Partial<RawDomMeasure> = {}): RawDomMeasure {
  return {
    text: [rawText()],
    spacing: [{ value: 16, count: 2 }],
    leftEdges: [0, 0, 8],
    elements: 12,
    ...overrides
  };
}

describe('Scenario: behavior — contrast facts are computed, not guessed', () => {
  it('when black text sits on white, should measure the maximum 21:1 ratio', () => {
    // given: two opaque CSS colours
    // when: their WCAG contrast is computed
    // then: the ratio is 21:1
    const black = parseCssColor('rgb(0, 0, 0)');
    const white = parseCssColor('rgb(255, 255, 255)');
    expect(black).not.toBeNull();
    expect(white).not.toBeNull();
    if (black === null || white === null) return;
    expect(contrastRatio(black, white)).toBe(21);
  });

  it('when the text is large or large and bold, should require 3:1 instead of 4.5:1', () => {
    // given: four size/weight combinations around the WCAG large-text line
    // when: the required ratio is computed
    // then: only the two large combinations require 3:1
    expect(requiredContrastRatio(24, 400)).toBe(3);
    expect(requiredContrastRatio(18.66, 700)).toBe(3);
    expect(requiredContrastRatio(18.66, 400)).toBe(4.5);
    expect(requiredContrastRatio(23.9, 400)).toBe(4.5);
  });

  it('when a mid-grey pair is below AA normal, should count it as a failure', () => {
    // given: rgb(128,128,128) text on white at 16px
    // when: the measurement is summarized
    // then: the pair is measured, fails, and is sampled with its ratio
    const measurement = summarizeDomMeasure(
      rawMeasure({ text: [rawText({ color: 'rgb(128, 128, 128)' })] }),
      META
    );
    expect(measurement.contrast.pairs).toBe(1);
    expect(measurement.contrast.failures).toBe(1);
    expect(measurement.contrast.normalPairs).toBe(1);
    expect(measurement.contrast.samples[0]?.required).toBe(4.5);
    expect(measurement.contrast.samples[0]?.passes).toBe(false);
  });

  it('when the same grey is 24px, should pass at the large-text threshold', () => {
    // given: the same grey pair at 24px
    // when: the measurement is summarized
    // then: it is counted as a large pair and passes
    const measurement = summarizeDomMeasure(
      rawMeasure({ text: [rawText({ color: 'rgb(128, 128, 128)', fontSize: 24 })] }),
      META
    );
    expect(measurement.contrast.largePairs).toBe(1);
    expect(measurement.contrast.failures).toBe(0);
  });
});

describe('Scenario: behavior — spacing and type facts summarize the raw sample', () => {
  it('when spacing values are off the 4px ladder, should count the values and their sites', () => {
    // given: 16px three times, 14px twice and 6px once
    // when: spacing is summarized
    // then: 14 and 6 are off scale, over three sites
    const measurement = summarizeDomMeasure(
      rawMeasure({
        spacing: [
          { value: 16, count: 3 },
          { value: 14, count: 2 },
          { value: 6, count: 1 }
        ]
      }),
      META
    );
    expect(SPACING_LADDER_PX).toBe(4);
    expect(measurement.spacing.values).toEqual([6, 14, 16]);
    expect(measurement.spacing.offScale).toEqual([6, 14]);
    expect(measurement.spacing.offScaleSites).toBe(3);
  });

  it('when several sizes repeat, should report the most common size as body text', () => {
    // given: sizes 16, 16, 20 and 32 with mixed weights and line heights
    // when: type is summarized
    // then: the body size is 16 and the minimum is 16
    const measurement = summarizeDomMeasure(
      rawMeasure({
        text: [
          rawText({ fontSize: 16 }),
          rawText({ fontSize: 16, lineHeight: 24 }),
          rawText({ fontSize: 20, fontWeight: 700, lineHeight: 28 }),
          rawText({ fontSize: 32, lineHeight: 40 })
        ]
      }),
      META
    );
    expect(measurement.type.sizes).toEqual([16, 20, 32]);
    expect(measurement.type.weights).toEqual([400, 700]);
    expect(measurement.type.lineHeights).toEqual([24, 28, 40]);
    expect(measurement.type.bodySize).toBe(16);
    expect(measurement.type.minSize).toBe(16);
  });

  it('when section edges repeat, should report the distinct left edges', () => {
    // given: left edges 0, 0 and 8
    // when: alignment is summarized
    // then: two distinct edges are reported
    const measurement = summarizeDomMeasure(rawMeasure({ leftEdges: [0, 0, 8] }), META);
    expect(measurement.alignment.measured).toBe(true);
    expect(measurement.alignment.distinctLeftEdges).toBe(2);
    expect(measurement.alignment.leftEdges).toEqual([0, 8]);
  });
});

describe('Scenario: integration — colours and the injected script are real', () => {
  it('when a colour is spelled rgb, rgba or hex, should parse all three forms', () => {
    // given: the three spellings a computed style can produce
    // when: each is parsed
    // then: they resolve to the same channels
    expect(parseCssColor('rgb(10, 20, 30)')).toEqual({ r: 10, g: 20, b: 30, a: 1 });
    expect(parseCssColor('rgba(10, 20, 30, 0.5)')).toEqual({ r: 10, g: 20, b: 30, a: 0.5 });
    expect(parseCssColor('#0a141e')).toEqual({ r: 10, g: 20, b: 30, a: 1 });
  });

  it('when the measurement script is compiled, should be valid JavaScript', () => {
    // given: the exact string the adapter evaluates in the page
    // when: it is compiled without running
    // then: the compiler accepts it
    expect(() => compileFunction(DOM_MEASURE_SCRIPT)).not.toThrow();
  });
});

describe('Scenario: render — the measurement is plain serializable data', () => {
  it('when a full sample is summarized, should survive a JSON round trip unchanged', () => {
    // given: a raw sample with text, spacing and edges
    // when: the measurement is serialized and parsed back
    // then: the value is identical plain data
    const measurement = summarizeDomMeasure(rawMeasure(), META);
    expect(JSON.parse(JSON.stringify(measurement))).toEqual(measurement);
    expect(measurement.viewport).toEqual({ width: 1280, height: 800 });
    expect(measurement.elements).toBe(12);
    expect(measurement.url).toBe('http://localhost:3000/');
  });
});

describe('Scenario: a11y — absent facts are named, never reported as zero', () => {
  it('when no text is visible, should name the unmeasured facts', () => {
    // given: an empty raw sample
    // when: the measurement is summarized
    // then: no contrast pair is invented and the notes name what is missing
    const measurement = summarizeDomMeasure(
      rawMeasure({ text: [], spacing: [], leftEdges: null }),
      META
    );
    expect(measurement.contrast.pairs).toBe(0);
    expect(measurement.contrast.failures).toBe(0);
    expect(measurement.type.bodySize).toBeNull();
    expect(measurement.alignment.measured).toBe(false);
    expect(measurement.unmeasured).toContain('No visible text elements were sampled.');
    expect(measurement.unmeasured).toContain(
      'Alignment was not measured: no card/section-level elements were found.'
    );
  });

  it('when a text colour cannot be parsed, should count it as unmeasurable not failing', () => {
    // given: a colour the parser does not understand
    // when: the measurement is summarized
    // then: it is unmeasurable, scored zero pairs, and named in the notes
    const measurement = summarizeDomMeasure(
      rawMeasure({ text: [rawText({ color: 'color-mix(in srgb, red, blue)' })] }),
      META
    );
    expect(measurement.contrast.unmeasurable).toBe(1);
    expect(measurement.contrast.pairs).toBe(0);
    expect(measurement.contrast.failures).toBe(0);
    expect(measurement.unmeasured.join(' ')).toContain('unreadable colour');
  });
});
