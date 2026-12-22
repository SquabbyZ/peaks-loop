// tests/unit/services/dispatch/borders-parse.test.ts
//
// Branch coverage for the additive `borders` read-side parsers. Every malformed
// shape must read as absent (null) instead of crashing or widening a cap, and
// every valid shape must round-trip with its optional fields preserved.
//
// Dimensions covered: behavior, integration, render, a11y (violation message
// and optional evidence strings are preserved verbatim for the report).

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  parseBorderViolationsField,
  parseBordersField,
  parseObservedStepsField
} from '../../../../src/services/dispatch/borders-parse.js';

declareDimensions('tests/unit/services/dispatch/borders-parse.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

function validBordersRecord(): Record<string, unknown> {
  return {
    version: 1,
    stepBudget: { maxSteps: 24 },
    costBudget: { maxCostUsd: 5 },
    toolFace: { role: 'rd', allowedTools: ['read', 'write'], source: 'default' },
    stopAssertion: { gate: 'prd:handed-off', ref: 'request:rid' },
    failureExit: {
      path: 'repair-loop-blocked-txt',
      maxRepairCycles: 3,
      blockCommand: 'peaks job block'
    }
  };
}

function validViolationRecord(): Record<string, unknown> {
  return {
    id: 'v-1',
    kind: 'step-budget',
    role: 'rd',
    limit: 24,
    observed: 25,
    message: 'step budget exceeded',
    at: '2026-12-22T00:00:00.000Z'
  };
}

describe('behavior — parseBordersField validates every border and fails closed', () => {
  it('when a complete v1 record is supplied, should return the parsed borders', () => {
    // given: a complete, valid borders record
    // when: the field parser reads it
    // then: every border comes back in canonical shape
    const input = validBordersRecord();
    const parsed = parseBordersField(input);
    expect(parsed).toEqual(input);
  });

  it('when the value is not a plain record, should return null', () => {
    // given: primitives, null, and an array rather than an object
    // when: each is parsed
    // then: every malformed shape reads as absent
    const inputs: unknown[] = [null, undefined, 0, 'borders', [], [validBordersRecord()]];
    const results = inputs.map((value) => parseBordersField(value));
    expect(results).toEqual([null, null, null, null, null, null]);
  });

  it('when the version is not exactly 1, should return null', () => {
    // given: records carrying wrong or missing version values
    // when: each record is parsed
    // then: all are rejected as absent
    const versions: unknown[] = [0, 2, '1', undefined];
    const results = versions.map((version) => {
      const record = validBordersRecord();
      if (version === undefined) delete record.version;
      else record.version = version;
      return parseBordersField(record);
    });
    expect(results).toEqual([null, null, null, null]);
  });

  it('when a step budget is not a positive integer, should reject the record', () => {
    // given: invalid maxSteps values and one valid boundary value
    // when: each record is parsed
    // then: every non-positive / non-integer budget is rejected while 1 passes
    const badSteps: unknown[] = [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '5', undefined];
    const bad = badSteps.map((maxSteps) => {
      const record = validBordersRecord();
      record.stepBudget = maxSteps === undefined ? undefined : { maxSteps };
      return parseBordersField(record);
    });
    const one = validBordersRecord();
    one.stepBudget = { maxSteps: 1 };
    const ok = parseBordersField(one);
    expect(bad).toEqual(badSteps.map(() => null));
    expect(ok?.stepBudget).toEqual({ maxSteps: 1 });
  });

  it('when a cost budget is negative or non-finite, should reject the record', () => {
    // given: invalid maxCostUsd values plus zero and a fraction
    // when: each record is parsed
    // then: invalid caps fail closed and zero is a valid cap
    const badCosts: unknown[] = [
      -0.01,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      '5',
      undefined,
      null,
      []
    ];
    const bad = badCosts.map((maxCostUsd) => {
      const record = validBordersRecord();
      record.costBudget = maxCostUsd === undefined ? undefined : { maxCostUsd };
      return parseBordersField(record);
    });
    const zero = validBordersRecord();
    zero.costBudget = { maxCostUsd: 0 };
    const fractional = validBordersRecord();
    fractional.costBudget = { maxCostUsd: 5.5 };
    const okZero = parseBordersField(zero);
    const okFractional = parseBordersField(fractional);
    expect(bad).toEqual(badCosts.map(() => null));
    expect(okZero?.costBudget).toEqual({ maxCostUsd: 0 });
    expect(okFractional?.costBudget).toEqual({ maxCostUsd: 5.5 });
  });

  it('when a tool face is malformed, should reject the record', () => {
    // given: bad role, non-array tools, non-string tool, bad source, and both sources
    // when: each record is parsed
    // then: malformed faces are absent while a role-registry face with no tools passes
    const badFaces: unknown[] = [
      null,
      { role: '', allowedTools: ['read'], source: 'default' },
      { role: 7, allowedTools: ['read'], source: 'default' },
      { role: 'rd', allowedTools: 'read', source: 'default' },
      { role: 'rd', allowedTools: ['read', 7], source: 'default' },
      { role: 'rd', allowedTools: ['read'], source: 'other' },
      { role: 'rd', allowedTools: ['read'] }
    ];
    const bad = badFaces.map((toolFace) => {
      const record = validBordersRecord();
      record.toolFace = toolFace;
      return parseBordersField(record);
    });
    const registry = validBordersRecord();
    registry.toolFace = { role: 'qa', allowedTools: [], source: 'role-registry' };
    const ok = parseBordersField(registry);
    expect(bad).toEqual(badFaces.map(() => null));
    expect(ok?.toolFace).toEqual({ role: 'qa', allowedTools: [], source: 'role-registry' });
  });

  it('when a stop assertion or failure exit is malformed, should reject the record', () => {
    // given: a non-record stop assertion, wrong gate/ref types, and a wrong failure exit
    // when: each record is parsed
    // then: every malformed border makes the whole declaration absent
    const badAssertions: unknown[] = [
      null,
      { gate: 1, ref: 'r' },
      { gate: 'g', ref: 2 },
      { gate: 'g' }
    ];
    const badAssertionResults = badAssertions.map((stopAssertion) => {
      const record = validBordersRecord();
      record.stopAssertion = stopAssertion;
      return parseBordersField(record);
    });
    const wrongFailureExits: unknown[] = [
      null,
      { path: 'other', maxRepairCycles: 3, blockCommand: 'peaks job block' },
      { path: 'repair-loop-blocked-txt', maxRepairCycles: 2, blockCommand: 'peaks job block' },
      { path: 'repair-loop-blocked-txt', maxRepairCycles: 3, blockCommand: 'other' }
    ];
    const badFailureResults = wrongFailureExits.map((failureExit) => {
      const record = validBordersRecord();
      record.failureExit = failureExit;
      return parseBordersField(record);
    });
    const results = [...badAssertionResults, ...badFailureResults];
    expect(results.every((result) => result === null)).toBe(true);
  });
});

describe('integration — JSON round-trip and observed steps boundary', () => {
  it('when a valid borders record crosses JSON, should parse identically', () => {
    // given: a borders object serialized the way a dispatch record stores it
    // when: the serialized value is parsed through the read path
    // then: the projection survives the boundary intact
    const original = validBordersRecord();
    const serialized = JSON.stringify(original);
    const parsed = parseBordersField(JSON.parse(serialized) as unknown);
    expect(parsed).toEqual(original);
  });

  it('when observed steps are finite non-negative integers, should return them and reject the rest', () => {
    // given: valid and invalid observed step values
    // when: each value is parsed
    // then: valid boundaries pass and malformed counts are absent
    const valid = [0, 1, 24, 1_000];
    const invalid: unknown[] = [
      -1,
      -0.5,
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      '3',
      null,
      undefined
    ];
    const ok = valid.map((value) => parseObservedStepsField(value));
    const bad = invalid.map((value) => parseObservedStepsField(value));
    expect(ok).toEqual(valid);
    expect(bad).toEqual(invalid.map(() => null));
  });
});

describe('render — violation list shape and optional fields', () => {
  it('when a violation list mixes valid and malformed entries, should keep only the valid ones', () => {
    // given: a non-array, an empty array, and a mixed list with every optional field
    // when: the mixed list is parsed
    // then: non-arrays are null, malformed entries are dropped, optionals survive only when strings
    const nonArray = [null, {}, 'x', 5].map((value) => parseBorderViolationsField(value));
    const empty = parseBorderViolationsField([]);
    const withOptionals: Record<string, unknown> = {
      ...validViolationRecord(),
      recordPath: 'dispatch/rec.json',
      evidence: 'trace.jsonl:4',
      failureExit: {
        path: 'repair-loop-blocked-txt',
        maxRepairCycles: 3,
        blockCommand: 'peaks job block'
      }
    };
    const nonStringOptionals: Record<string, unknown> = {
      ...validViolationRecord(),
      recordPath: 7,
      evidence: false
    };
    const mixed = [
      withOptionals,
      null,
      { ...validViolationRecord(), id: '' },
      { ...validViolationRecord(), kind: 'unknown' },
      { ...validViolationRecord(), limit: Number.POSITIVE_INFINITY },
      { ...validViolationRecord(), observed: {} },
      { ...validViolationRecord(), failureExit: { path: 'x' } },
      nonStringOptionals
    ];
    const parsed = parseBorderViolationsField(mixed);
    expect(nonArray).toEqual([null, null, null, null]);
    expect(empty).toEqual([]);
    expect(parsed).toHaveLength(2);
    expect(parsed?.[0]).toEqual(withOptionals);
    expect(parsed?.[1]).toEqual(validViolationRecord());
    expect(parsed?.[1]).not.toHaveProperty('recordPath');
    expect(parsed?.[1]).not.toHaveProperty('evidence');
    expect(parsed?.[1]).not.toHaveProperty('failureExit');
  });

  it('when a violation carries each limit and observation shape, should accept valid shapes only', () => {
    // given: every limit and observation variant
    // when: each shape is placed into a violation
    // then: only finite numbers, strings, string arrays and null pass validation
    const limits: unknown[] = [null, 24, 0.5, '5', ['a', 'b'], ['a', 1], {}, true, undefined];
    const observations: unknown[] = [null, 0, '25', false, {}, []];
    const validLimits = limits.slice(0, 5);
    const validObservations = observations.slice(0, 3);
    const parsedLimits = validLimits.map(
      (limit) => parseBorderViolationsField([{ ...validViolationRecord(), limit }])?.[0]?.limit
    );
    const rejectedLimits = limits
      .slice(5)
      .map(
        (limit) => parseBorderViolationsField([{ ...validViolationRecord(), limit }])?.length ?? -1
      );
    const rejectedObservations = observations
      .slice(3)
      .map(
        (observed) =>
          parseBorderViolationsField([{ ...validViolationRecord(), observed }])?.length ?? -1
      );
    const parsedObservations = validObservations.map(
      (observed) =>
        parseBorderViolationsField([{ ...validViolationRecord(), observed }])?.[0]?.observed
    );
    expect(parsedLimits).toEqual(validLimits);
    expect(rejectedLimits).toEqual([0, 0, 0, 0]);
    expect(parsedObservations).toEqual(validObservations);
    expect(rejectedObservations).toEqual([0, 0, 0]);
  });

  it('when a violation core field is missing or the wrong type, should drop the entry', () => {
    // given: one malformed variant per required core field
    // when: each is parsed
    // then: every bad core field drops its element
    const variants: Array<Record<string, unknown>> = [
      { ...validViolationRecord(), id: 1 },
      { ...validViolationRecord(), kind: 2 },
      { ...validViolationRecord(), role: '' },
      { ...validViolationRecord(), message: 3 },
      { ...validViolationRecord(), at: 4 },
      { ...validViolationRecord(), limit: undefined },
      { ...validViolationRecord(), observed: undefined }
    ];
    delete variants[5]?.limit;
    delete variants[6]?.observed;
    const lengths = variants.map((variant) => parseBorderViolationsField([variant])?.length ?? -1);
    expect(lengths).toEqual([0, 0, 0, 0, 0, 0, 0]);
  });
});

describe('a11y — human-readable message and evidence survive verbatim', () => {
  it('when a violation is valid, should preserve its message and evidence text unchanged', () => {
    // given: a violation whose message carries punctuation and its evidence path
    // when: the list is parsed
    // then: the operator sees the original message and evidence unchanged
    const record = {
      ...validViolationRecord(),
      message: 'Steps 25 exceeded cap 24 — stop now.',
      evidence: 'logs/step-25.log'
    };
    const parsed = parseBorderViolationsField([record]);
    expect(parsed?.[0]?.message).toBe('Steps 25 exceeded cap 24 — stop now.');
    expect(parsed?.[0]?.evidence).toBe('logs/step-25.log');
  });
});
