// tests/unit/services/control/bulk-transform.test.ts
//
// Unit tests for the bulk-transform evidence validator: a pure boundary check
// that turns an unknown document into either a typed BulkTransformEvidence or
// the full list of shape errors. The module has no fs, clock, env or network
// boundary and prints nothing, so only the behavior dimension applies.
//
// Dimensions covered:
//   - behavior: every accepted record keeps its normalized values and every
//     malformed record yields its documented error code(s), in order
// Dimensions omitted:
//   - render: the returned value IS the behavior; there is no serialized output.
//   - integration: the module is pure — no boundary to mock.
//   - a11y: no human-visible text or exit code.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { validateBulkEvidence } from '~/src/services/control/bulk-transform.js';

declareDimensions(
  'tests/unit/services/control/bulk-transform.test.ts',
  ['behavior'],
  [
    { dim: 'render', reason: 'the returned value is the behavior; no separate output surface' },
    { dim: 'integration', reason: 'pure module: no fs/clock/env/network boundary to mock' },
    { dim: 'a11y', reason: 'no human-visible text or exit code' }
  ]
);

const SHA = 'a'.repeat(64);

/** A complete record that validates, with overridable fields. */
function aRecord(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    scriptPath: 'scripts/bulk.mjs',
    scriptSha256: SHA,
    detectorCmd: 'node scripts/detect.mjs',
    iterations: 2,
    misses: 0,
    changedFileCount: 12,
    closed: true,
    ...overrides
  };
}

/** The complete record with one key removed. */
function without(key: string): Record<string, unknown> {
  const record = aRecord();
  delete record[key];
  return record;
}

const NON_RECORD_ERRORS = [
  'MISSING_SCRIPT',
  'MISSING_SHA',
  'NO_DETECTOR',
  'INVALID_ITERATIONS',
  'INVALID_MISSES',
  'INVALID_CHANGED_COUNT'
];

describe('Scenario: behavior — accepted records', () => {
  it('when every field is well formed, should accept the record unchanged', () => {
    // given: a complete record with a valid sha256 and a closed loop
    // when: validateBulkEvidence is called
    // then: the record is accepted with every field intact
    expect(validateBulkEvidence(aRecord())).toEqual({
      ok: true,
      value: {
        scriptPath: 'scripts/bulk.mjs',
        scriptSha256: SHA,
        detectorCmd: 'node scripts/detect.mjs',
        iterations: 2,
        misses: 0,
        changedFileCount: 12,
        closed: true
      }
    });
  });

  it('when the bounds are at their minimum, should accept iterations 1 and zero counts', () => {
    // given: a closed record with iterations 1 and both counts at zero
    // when: validateBulkEvidence is called
    // then: the lower bounds are inclusive
    const verdict = validateBulkEvidence(
      aRecord({ iterations: 1, misses: 0, changedFileCount: 0 })
    );
    expect(verdict.ok).toBe(true);
  });

  it('when the path and detector carry surrounding whitespace, should return the trimmed values', () => {
    // given: a record whose script path and detector command are padded
    // when: validateBulkEvidence is called
    // then: the accepted value carries the trimmed strings
    expect(
      validateBulkEvidence(
        aRecord({ scriptPath: '  scripts/bulk.mjs  ', detectorCmd: '  node detect.mjs  ' })
      )
    ).toEqual({
      ok: true,
      value: {
        scriptPath: 'scripts/bulk.mjs',
        scriptSha256: SHA,
        detectorCmd: 'node detect.mjs',
        iterations: 2,
        misses: 0,
        changedFileCount: 12,
        closed: true
      }
    });
  });

  it('when a diffStat is a non-empty string, should keep it trimmed', () => {
    // given: a valid record carrying a padded diffStat
    // when: validateBulkEvidence is called
    // then: the accepted value carries the trimmed diffStat
    const verdict = validateBulkEvidence(aRecord({ diffStat: '  12 files changed  ' }));
    expect(verdict.ok ? verdict.value.diffStat : undefined).toBe('12 files changed');
  });

  it('when a diffStat is blank or not a string, should drop it', () => {
    // given: valid records whose diffStat is whitespace, a number and a non-empty string
    // when: validateBulkEvidence is called on each
    // then: only the real string survives as a key
    const blank = validateBulkEvidence(aRecord({ diffStat: '   ' }));
    const numeric = validateBulkEvidence(aRecord({ diffStat: 42 }));
    const text = validateBulkEvidence(aRecord({ diffStat: 'x' }));
    expect(blank.ok && Object.hasOwn(blank.value, 'diffStat')).toBe(false);
    expect(numeric.ok && Object.hasOwn(numeric.value, 'diffStat')).toBe(false);
    expect(text.ok && Object.hasOwn(text.value, 'diffStat')).toBe(true);
  });

  it('when the record carries unknown fields, should drop them', () => {
    // given: a valid record with an extra note field
    // when: validateBulkEvidence is called
    // then: the accepted value has exactly the documented shape
    const verdict = validateBulkEvidence(aRecord({ note: 'ignored' }));
    expect(verdict.ok ? Object.keys(verdict.value).sort() : []).toEqual([
      'changedFileCount',
      'closed',
      'detectorCmd',
      'iterations',
      'misses',
      'scriptPath',
      'scriptSha256'
    ]);
  });

  it('when an open record still reports misses, should accept the documented plateau', () => {
    // given: a record that is not closed and still reports three misses
    // when: validateBulkEvidence is called
    // then: a plateau is acceptable while the loop is open
    const verdict = validateBulkEvidence(aRecord({ closed: false, misses: 3 }));
    expect(verdict.ok ? verdict.value.misses : -1).toBe(3);
  });

  it('when closed is not a boolean, should treat it as open rather than closed', () => {
    // given: a record whose closed flag is the string "true" and still reports misses
    // when: validateBulkEvidence is called
    // then: only a real boolean true closes the record, so the plateau is accepted
    const verdict = validateBulkEvidence(aRecord({ closed: 'true', misses: 2 }));
    expect(verdict.ok ? verdict.value.closed : true).toBe(false);
  });
});

describe('Scenario: behavior — a non-record yields every applicable error', () => {
  it('when the input is not a plain record, should report every applicable error', () => {
    // given: null, undefined, an array, a string, a number and a boolean
    // when: validateBulkEvidence is called on each
    // then: every applicable error is returned without throwing
    const inputs: unknown[] = [null, undefined, [], 'scripts/bulk.mjs', 7, false];
    for (const input of inputs) {
      expect(validateBulkEvidence(input)).toEqual({ ok: false, errors: NON_RECORD_ERRORS });
    }
  });

  it('when an array or function carries record-like properties, should still report them all', () => {
    // given: an array and a function decorated with every record property
    // when: validateBulkEvidence is called on each
    // then: only plain objects are records
    const array = Object.assign([], aRecord());
    const callable = Object.assign(() => undefined, aRecord());
    expect(validateBulkEvidence(array)).toEqual({ ok: false, errors: NON_RECORD_ERRORS });
    expect(validateBulkEvidence(callable)).toEqual({ ok: false, errors: NON_RECORD_ERRORS });
  });

  it('when the input is an empty record, should report every applicable error', () => {
    // given: a plain object with no fields
    // when: validateBulkEvidence is called
    // then: every applicable error is returned in field order
    expect(validateBulkEvidence({})).toEqual({ ok: false, errors: NON_RECORD_ERRORS });
  });
});

describe('Scenario: behavior — script and detector text', () => {
  it('when the script path is missing, blank or not a string, should report MISSING_SCRIPT', () => {
    // given: records with no scriptPath, a whitespace scriptPath and a number
    // when: validateBulkEvidence is called on each
    // then: each reports MISSING_SCRIPT alone
    const inputs = [
      without('scriptPath'),
      aRecord({ scriptPath: '   ' }),
      aRecord({ scriptPath: 42 })
    ];
    for (const input of inputs) {
      expect(validateBulkEvidence(input)).toEqual({ ok: false, errors: ['MISSING_SCRIPT'] });
    }
  });

  it('when the detector is missing, blank or not a string, should report NO_DETECTOR', () => {
    // given: records with no detectorCmd, a whitespace detectorCmd and null
    // when: validateBulkEvidence is called on each
    // then: each reports NO_DETECTOR alone
    const inputs = [
      without('detectorCmd'),
      aRecord({ detectorCmd: '  ' }),
      aRecord({ detectorCmd: null })
    ];
    for (const input of inputs) {
      expect(validateBulkEvidence(input)).toEqual({ ok: false, errors: ['NO_DETECTOR'] });
    }
  });
});

describe('Scenario: behavior — the script sha256', () => {
  it('when the sha is absent, should report MISSING_SHA', () => {
    // given: a record with no scriptSha256 key
    // when: validateBulkEvidence is called
    // then: MISSING_SHA is reported alone
    expect(validateBulkEvidence(without('scriptSha256'))).toEqual({
      ok: false,
      errors: ['MISSING_SHA']
    });
  });

  it('when the sha is present but not 64 lowercase hex characters, should report INVALID_SHA', () => {
    // given: blank, short, uppercase, non-hex and non-string sha values
    // when: validateBulkEvidence is called on each
    // then: a present but malformed sha is never treated as missing
    const inputs = [
      aRecord({ scriptSha256: '   ' }),
      aRecord({ scriptSha256: 'a'.repeat(63) }),
      aRecord({ scriptSha256: 'A'.repeat(64) }),
      aRecord({ scriptSha256: `${'a'.repeat(63)}g` }),
      aRecord({ scriptSha256: 42 })
    ];
    for (const input of inputs) {
      expect(validateBulkEvidence(input)).toEqual({ ok: false, errors: ['INVALID_SHA'] });
    }
  });
});

describe('Scenario: behavior — integer counts', () => {
  it('when a count is outside its bound or not an integer, should report its own error', () => {
    // given: invalid iterations, misses and changed counts, including boundary and type cases
    // when: validateBulkEvidence is called on each
    // then: each case reports only the error for its own field
    const cases: Array<[Record<string, unknown>, string]> = [
      [aRecord({ iterations: 0 }), 'INVALID_ITERATIONS'],
      [aRecord({ iterations: -1 }), 'INVALID_ITERATIONS'],
      [aRecord({ iterations: 1.5 }), 'INVALID_ITERATIONS'],
      [aRecord({ iterations: '2' }), 'INVALID_ITERATIONS'],
      [aRecord({ iterations: Number.NaN }), 'INVALID_ITERATIONS'],
      [aRecord({ iterations: Number.POSITIVE_INFINITY }), 'INVALID_ITERATIONS'],
      [without('iterations'), 'INVALID_ITERATIONS'],
      [aRecord({ misses: -1 }), 'INVALID_MISSES'],
      [aRecord({ misses: 0.5 }), 'INVALID_MISSES'],
      [aRecord({ misses: '1' }), 'INVALID_MISSES'],
      [without('misses'), 'INVALID_MISSES'],
      [aRecord({ changedFileCount: -1 }), 'INVALID_CHANGED_COUNT'],
      [aRecord({ changedFileCount: 2.5 }), 'INVALID_CHANGED_COUNT'],
      [without('changedFileCount'), 'INVALID_CHANGED_COUNT']
    ];
    for (const [input, error] of cases) {
      expect(validateBulkEvidence(input)).toEqual({ ok: false, errors: [error] });
    }
  });
});

describe('Scenario: behavior — the closure rule', () => {
  it('when a closed record still reports misses, should report MISSES_AT_CLOSE', () => {
    // given: a record that is closed while still reporting one miss
    // when: validateBulkEvidence is called
    // then: a closed loop with misses is refused
    expect(validateBulkEvidence(aRecord({ closed: true, misses: 1 }))).toEqual({
      ok: false,
      errors: ['MISSES_AT_CLOSE']
    });
  });

  it('when the closure rule fires beside another error, should report both in field order', () => {
    // given: a closed record with two misses and zero iterations
    // when: validateBulkEvidence is called
    // then: INVALID_ITERATIONS precedes MISSES_AT_CLOSE
    expect(validateBulkEvidence(aRecord({ closed: true, misses: 2, iterations: 0 }))).toEqual({
      ok: false,
      errors: ['INVALID_ITERATIONS', 'MISSES_AT_CLOSE']
    });
  });

  it('when misses is invalid, should not also report MISSES_AT_CLOSE', () => {
    // given: a closed record whose misses is minus one
    // when: validateBulkEvidence is called
    // then: only the invalid count is reported, because there is no miss count to close over
    expect(validateBulkEvidence(aRecord({ closed: true, misses: -1 }))).toEqual({
      ok: false,
      errors: ['INVALID_MISSES']
    });
  });
});
