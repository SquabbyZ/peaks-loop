// tests/unit/services/quality/quality-design-config.test.ts
//
// Behaviour-focused coverage for quality-design-config.ts: defaults, every
// parser branch (undefined -> default, nullish/malformed -> QualityInputError,
// boundary values) and the fully-merged custom configuration.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  DEFAULT_DESIGN,
  parseDesign
} from '../../../../src/services/quality/quality-design-config.js';
import { QualityInputError } from '../../../../src/services/quality/quality-types.js';

declareDimensions('tests/unit/services/quality/quality-design-config.test.ts', [
  'render',
  'behavior',
  'integration',
  'a11y'
]);

function corrupt(fn: () => unknown): QualityInputError {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(QualityInputError);
    return error as QualityInputError;
  }
  throw new Error('expected QualityInputError to be thrown');
}

describe('(render) parseDesign defaults and merged shape', () => {
  it('when the design value is undefined, should return the shared default object', () => {
    // given: no design block at all
    // when: parseDesign is called
    // then: it returns the DEFAULT_DESIGN constant unchanged
    expect(parseDesign(undefined)).toBe(DEFAULT_DESIGN);
  });

  it('when the design value is an empty object, should fill every default', () => {
    // given: an empty design object
    // when: parseDesign fills each field
    // then: the result equals DEFAULT_DESIGN, including maxDiffPct null
    expect(parseDesign({})).toEqual(DEFAULT_DESIGN);
  });

  it('when every field is supplied, should merge and normalize the custom config', () => {
    // given: a full custom design configuration with padded device text
    // when: parseDesign merges the parts
    // then: all custom values are returned and device is trimmed
    expect(
      parseDesign({
        maxDiffPct: 2.5,
        pixelThreshold: 0.05,
        grid: { columns: 4, rows: 2 },
        fit: 'expected',
        viewport: { width: 1280, height: 720 },
        dpr: 2,
        device: '  phone  ',
        noiseTolerancePct: 1.2,
        noiseDecision: 'fail'
      })
    ).toEqual({
      maxDiffPct: 2.5,
      pixelThreshold: 0.05,
      grid: { columns: 4, rows: 2 },
      fit: 'expected',
      viewport: { width: 1280, height: 720 },
      dpr: 2,
      device: 'phone',
      noiseTolerancePct: 1.2,
      noiseDecision: 'fail'
    });
  });

  it('when the top-level value is null, an array or a primitive, should reject it', () => {
    // given: four invalid config.design shapes
    // when: parseDesign validates the root
    // then: each throws the config.design object error
    for (const value of [null, [], 'design', 42]) {
      const error = corrupt(() => parseDesign(value));
      expect(error.code).toBe('QUALITY_CONFIG_CORRUPT');
      expect(error.message).toBe('config.design must be an object');
    }
  });
});

describe('(behavior) numeric and enum field validation', () => {
  it('when maxDiffPct is undefined or null, should stay null; when zero or valid, should keep it', () => {
    // given: designs covering nullish, zero and positive maxDiffPct values
    // when: parseDesign parses maxDiffPct
    // then: nullish stays null and numeric values are preserved
    expect(parseDesign({ maxDiffPct: null }).maxDiffPct).toBeNull();
    expect(parseDesign({ maxDiffPct: 0 }).maxDiffPct).toBe(0);
    expect(parseDesign({ maxDiffPct: 1.5 }).maxDiffPct).toBe(1.5);
  });

  it('when maxDiffPct is negative, non-finite or not a number, should throw the non-negative error', () => {
    // given: three invalid maxDiffPct values
    // when: parseDesign validates maxDiffPct
    // then: each throws the named non-negative message
    for (const value of [-0.1, Number.NaN, '1']) {
      const error = corrupt(() => parseDesign({ maxDiffPct: value }));
      expect(error.message).toBe('design.maxDiffPct must be a non-negative number');
    }
  });

  it('when pixelThreshold is missing, zero or one, should accept it; above one is refused', () => {
    // given: default, zero, one and out-of-range pixelThreshold values
    // when: parseDesign parses pixelThreshold
    // then: valid values pass and 1.1 throws the 0..1 error
    expect(parseDesign({}).pixelThreshold).toBe(0.1);
    expect(parseDesign({ pixelThreshold: 0 }).pixelThreshold).toBe(0);
    expect(parseDesign({ pixelThreshold: 1 }).pixelThreshold).toBe(1);
    expect(corrupt(() => parseDesign({ pixelThreshold: 1.1 })).message).toBe(
      'design.pixelThreshold must be 0..1'
    );
  });

  it('when pixelThreshold is negative or non-numeric, should throw the non-negative error', () => {
    // given: negative, string and NaN pixelThreshold values
    // when: parseDesign validates pixelThreshold
    // then: each throws the named non-negative message
    for (const value of [-0.1, '0.1', Number.NaN]) {
      const error = corrupt(() => parseDesign({ pixelThreshold: value }));
      expect(error.message).toBe('design.pixelThreshold must be a non-negative number');
    }
  });

  it('when grid is missing or valid, should default or use supplied columns; invalid shapes are refused', () => {
    // given: a valid grid plus null, array and primitive grid values
    // when: parseDesign parses grid
    // then: valid values pass and invalid shapes throw the grid object error
    expect(parseDesign({}).grid).toEqual({ columns: 8, rows: 4 });
    expect(parseDesign({ grid: { columns: 3, rows: 9 } }).grid).toEqual({ columns: 3, rows: 9 });
    for (const value of [null, [], 'grid', 7]) {
      expect(corrupt(() => parseDesign({ grid: value })).message).toBe(
        'design.grid must be an object'
      );
    }
  });

  it('when grid columns or rows are missing or non-positive, should name the failing field', () => {
    // given: grids missing each dimension and grids with zero or NaN values
    // when: parseDesign validates the grid dimensions
    // then: the error names columns or rows as needed
    expect(corrupt(() => parseDesign({ grid: { rows: 4 } })).message).toBe(
      'design.grid.columns must be a positive number'
    );
    expect(corrupt(() => parseDesign({ grid: { columns: 8 } })).message).toBe(
      'design.grid.rows must be a positive number'
    );
    expect(corrupt(() => parseDesign({ grid: { columns: 0, rows: 4 } })).message).toBe(
      'design.grid.columns must be a positive number'
    );
    expect(corrupt(() => parseDesign({ grid: { columns: 8, rows: Number.NaN } })).message).toBe(
      'design.grid.rows must be a positive number'
    );
    expect(corrupt(() => parseDesign({ grid: { columns: '8', rows: 4 } })).message).toBe(
      'design.grid.columns must be a positive number'
    );
  });

  it('when fit is missing or one of the three allowed values, should pass; anything else fails', () => {
    // given: default, all three valid fit values and malformed values
    // when: parseDesign parses fit
    // then: valid values pass and invalid ones throw the fit message
    expect(parseDesign({}).fit).toBe('none');
    expect(parseDesign({ fit: 'none' }).fit).toBe('none');
    expect(parseDesign({ fit: 'expected' }).fit).toBe('expected');
    expect(parseDesign({ fit: 'actual' }).fit).toBe('actual');
    for (const value of ['other', null, 1]) {
      expect(corrupt(() => parseDesign({ fit: value })).message).toBe(
        'design.fit must be none, expected or actual'
      );
    }
  });

  it('when viewport is valid it should parse; invalid shapes and dimensions should fail', () => {
    // given: valid viewport, invalid shapes and viewport objects with bad widths/heights
    // when: parseDesign parses viewport
    // then: valid values pass and each failure names the offending field
    expect(parseDesign({}).viewport).toEqual({ width: 1440, height: 900 });
    expect(parseDesign({ viewport: { width: 800, height: 600 } }).viewport).toEqual({
      width: 800,
      height: 600
    });
    for (const value of [null, [], 'vp', 5]) {
      expect(corrupt(() => parseDesign({ viewport: value })).message).toBe(
        'design.viewport must be an object'
      );
    }
    expect(corrupt(() => parseDesign({ viewport: { height: 600 } })).message).toBe(
      'design.viewport.width must be a positive number'
    );
    expect(corrupt(() => parseDesign({ viewport: { width: 800 } })).message).toBe(
      'design.viewport.height must be a positive number'
    );
    expect(corrupt(() => parseDesign({ viewport: { width: 800, height: -1 } })).message).toBe(
      'design.viewport.height must be a positive number'
    );
  });

  it('when dpr is valid it should parse; missing, zero, NaN and non-number values follow defaults/errors', () => {
    // given: missing, valid, zero, NaN and string dpr values
    // when: parseDesign parses dpr
    // then: missing defaults to 1, valid passes and invalid values throw the positive error
    expect(parseDesign({}).dpr).toBe(1);
    expect(parseDesign({ dpr: 2 }).dpr).toBe(2);
    for (const value of [0, Number.NaN, '1']) {
      expect(corrupt(() => parseDesign({ dpr: value })).message).toBe(
        'design.dpr must be a positive number'
      );
    }
  });

  it('when device is text it should trim; blank or non-string values should default to desktop', () => {
    // given: padded, empty, whitespace and numeric device values
    // when: parseDesign parses device
    // then: non-empty strings are trimmed and all others fall back to desktop
    expect(parseDesign({ device: '  tablet  ' }).device).toBe('tablet');
    expect(parseDesign({ device: '' }).device).toBe('desktop');
    expect(parseDesign({ device: '   ' }).device).toBe('desktop');
    expect(parseDesign({ device: 42 }).device).toBe('desktop');
  });

  it('when noiseDecision is missing or nullish, should default; invalid values are refused', () => {
    // given: missing, null, both valid values and invalid values for noiseDecision
    // when: parseDesign parses noiseDecision
    // then: nullish defaults to not-run, valid values pass and others throw
    expect(parseDesign({}).noiseDecision).toBe('not-run');
    expect(parseDesign({ noiseDecision: null }).noiseDecision).toBe('not-run');
    expect(parseDesign({ noiseDecision: 'not-run' }).noiseDecision).toBe('not-run');
    expect(parseDesign({ noiseDecision: 'fail' }).noiseDecision).toBe('fail');
    for (const value of ['other', 5]) {
      expect(corrupt(() => parseDesign({ noiseDecision: value })).message).toBe(
        'design.noiseDecision must be not-run or fail'
      );
    }
  });

  it('when noiseTolerancePct is missing, zero or positive it should parse; bad values fail', () => {
    // given: missing, zero, positive, negative, null, string and NaN noiseTolerancePct values
    // when: parseDesign parses noiseTolerancePct
    // then: missing defaults to 0.5, valid non-negative numbers pass and bad values throw
    expect(parseDesign({}).noiseTolerancePct).toBe(0.5);
    expect(parseDesign({ noiseTolerancePct: 0 }).noiseTolerancePct).toBe(0);
    expect(parseDesign({ noiseTolerancePct: 3 }).noiseTolerancePct).toBe(3);
    for (const value of [-1, null, '0.5', Number.NaN]) {
      expect(corrupt(() => parseDesign({ noiseTolerancePct: value })).message).toBe(
        'design.noiseTolerancePct must be a non-negative number'
      );
    }
  });
});

describe('(integration) known and unknown keys combine without side effects', () => {
  it('when unknown keys sit beside known ones, should ignore them and keep defaults for missing fields', () => {
    // given: a design object with an unknown key and only fit set
    // when: parseDesign builds the configuration
    // then: the unknown key is ignored and every other field keeps its default
    const parsed = parseDesign({ extraKey: true, fit: 'actual' });

    expect(parsed).toEqual({
      ...DEFAULT_DESIGN,
      fit: 'actual'
    });
    expect(Object.keys(parsed)).not.toContain('extraKey');
  });
});

describe('(a11y) corrupt-config errors print field-specific sentences', () => {
  it('when a field is invalid, should expose the corrupted config code and a readable message', () => {
    // given: a design whose grid.columns is zero
    // when: parseDesign rejects it
    // then: the thrown error carries the corrupt code, a field-specific sentence and the class name
    const error = corrupt(() => parseDesign({ grid: { columns: 0, rows: 4 } }));

    expect(error.name).toBe('QualityInputError');
    expect(error.code).toBe('QUALITY_CONFIG_CORRUPT');
    expect(error.message).toContain('design.grid.columns must be a positive number');
  });
});
