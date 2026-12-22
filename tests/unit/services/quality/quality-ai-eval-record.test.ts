// tests/unit/services/quality/quality-ai-eval-record.test.ts
//
// Stored ai-eval record validation: version, count caps, status/latency ranges,
// hash shape and body byte bounds — every impossible record must read null.
//
// Dimensions covered:
//   - behavior: every field/rejection branch of the validator
//   - render:   the returned record/target/sample shape for valid inputs
//   - integration: omitted — pure in-memory validation, no fs/env/clock boundary
//   - a11y:     omitted — no user-facing surface; invalid input returns null

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  parseRecord,
  RECORD_VERSION
} from '../../../../src/services/quality/quality-ai-eval-record.js';
import type {
  AiEvalRawSample,
  AiEvalRecord,
  AiEvalRecordTarget
} from '../../../../src/services/quality/quality-ai-eval-types.js';

declareDimensions(
  'tests/unit/services/quality/quality-ai-eval-record.test.ts',
  ['behavior', 'render'],
  [
    {
      dim: 'integration',
      reason: 'pure in-memory record validation with no fs, env or clock boundary'
    },
    { dim: 'a11y', reason: 'no user-facing surface; invalid input returns null' }
  ]
);

const HASH = 'a'.repeat(64);

function sample(overrides: Partial<AiEvalRawSample> = {}): AiEvalRawSample {
  return { index: 0, status: 200, latencyMs: 50, body: 'ok', ...overrides };
}

function target(overrides: Partial<AiEvalRecordTarget> = {}): AiEvalRecordTarget {
  return {
    name: 'chat',
    urlEnv: 'CHAT_URL',
    method: 'POST',
    redactedUrl: 'https://api.example.test/chat',
    minPassRate: 0.8,
    rubricHash: HASH,
    samples: [sample()],
    ...overrides
  };
}

function record(overrides: Partial<AiEvalRecord> = {}): AiEvalRecord {
  return {
    version: RECORD_VERSION,
    releaseId: 'rel-1',
    recordedAt: '2026-12-22T00:00:00.000Z',
    targets: [target()],
    ...overrides
  };
}

function withTarget(value: unknown): unknown {
  return { ...record(), targets: [value] };
}

describe('behavior — root and target validation', () => {
  it('when the root is not an object or has the wrong version, should return null', () => {
    // given: null, array, string and version-mismatched roots
    // when: parseRecord validates each
    // then: every non-record root is rejected
    expect(parseRecord(null)).toBeNull();
    expect(parseRecord([])).toBeNull();
    expect(parseRecord('record')).toBeNull();
    expect(parseRecord({ ...record(), version: 2 })).toBeNull();
    expect(parseRecord({ ...record(), version: '1' })).toBeNull();
  });

  it('when targets is absent, not an array or over the cap, should return null', () => {
    // given: a record with missing targets, object targets and 21 targets
    // when: parseRecord checks the targets array
    // then: each violates the array/count bound
    expect(parseRecord({ ...record(), targets: undefined })).toBeNull();
    expect(parseRecord({ ...record(), targets: {} })).toBeNull();
    const tooMany = Array.from({ length: 21 }, () => target());
    expect(parseRecord({ ...record(), targets: tooMany })).toBeNull();
  });

  it('when targets is at the cap of 20 or empty, should accept the record', () => {
    // given: twenty valid targets and an empty target list
    // when: parseRecord validates each
    // then: both records are accepted
    const twenty = Array.from({ length: 20 }, () => target());
    expect(parseRecord({ ...record(), targets: twenty })?.targets).toHaveLength(20);
    expect(parseRecord({ ...record(), targets: [] })?.targets).toEqual([]);
  });

  it('when releaseId and recordedAt are missing or non-string, should default to empty', () => {
    // given: a record omitting both metadata strings and one with numeric values
    // when: parseRecord fills the record
    // then: absent metadata becomes an empty string
    expect(parseRecord({ version: RECORD_VERSION, targets: [] })).toEqual({
      version: RECORD_VERSION,
      releaseId: '',
      recordedAt: '',
      targets: []
    });
    expect(parseRecord({ ...record(), releaseId: 7, recordedAt: '' })).toMatchObject({
      releaseId: '',
      recordedAt: ''
    });
  });

  it('when a target field is missing or invalid, should reject the record', () => {
    // given: targets with each contract field broken in turn
    // when: parseRecord validates them
    // then: every broken target rejects the whole record
    const base = target();
    const broken: unknown[] = [
      null,
      [],
      'not-a-target',
      { ...base, name: '' },
      { ...base, name: 5 },
      { ...base, urlEnv: '' },
      { ...base, method: '' },
      { ...base, redactedUrl: '' },
      { ...base, minPassRate: '0.8' },
      { ...base, minPassRate: -0.1 },
      { ...base, minPassRate: 1.1 },
      { ...base, minPassRate: Number.NaN },
      { ...base, minPassRate: Number.POSITIVE_INFINITY },
      { ...base, rubricHash: 7 },
      { ...base, rubricHash: 'A'.repeat(64) },
      { ...base, rubricHash: 'a'.repeat(63) },
      { ...base, rubricHash: `${'a'.repeat(63)}g` },
      { ...base, samples: null }
    ];
    for (const entry of broken) {
      expect(parseRecord(withTarget(entry))).toBeNull();
    }
  });

  it('when minPassRate sits on the 0 and 1 boundaries, should accept both', () => {
    // given: two targets with the minimum and maximum pass rate
    // when: parseRecord validates them
    // then: both boundary values are in range
    expect(parseRecord(withTarget({ ...target(), minPassRate: 0 }))).not.toBeNull();
    expect(parseRecord(withTarget({ ...target(), minPassRate: 1 }))).not.toBeNull();
  });

  it('when samples exceeds 50 entries, should reject the target', () => {
    // given: a target carrying 50 samples and one carrying 51
    // when: parseRecord checks the sample cap
    // then: 50 is accepted and 51 is rejected
    const fifty = Array.from({ length: 50 }, () => sample());
    const fiftyOne = Array.from({ length: 51 }, () => sample());
    expect(parseRecord(withTarget({ ...target(), samples: fifty }))).not.toBeNull();
    expect(parseRecord(withTarget({ ...target(), samples: fiftyOne }))).toBeNull();
    expect(parseRecord(withTarget({ ...target(), samples: {} }))).toBeNull();
  });

  it('when one sample breaks its type or range rules, should reject the record', () => {
    // given: a sample broken on each index, status, latency or body rule
    // when: parseRecord validates the sample
    // then: each violation returns null
    const broken: unknown[] = [
      null,
      [],
      { ...sample(), index: -1 },
      { ...sample(), index: 50 },
      { ...sample(), index: 1.5 },
      { ...sample(), index: '0' },
      { ...sample(), status: 99 },
      { ...sample(), status: 600 },
      { ...sample(), status: 200.5 },
      { ...sample(), latencyMs: -1 },
      { ...sample(), latencyMs: 120001 },
      { ...sample(), latencyMs: Number.NaN },
      { ...sample(), latencyMs: Number.POSITIVE_INFINITY },
      { ...sample(), latencyMs: '50' },
      { ...sample(), body: 123 },
      { ...sample(), body: '中'.repeat(2731) }
    ];
    for (const entry of broken) {
      expect(parseRecord(withTarget({ ...target(), samples: [entry] }))).toBeNull();
    }
  });
});

describe('render — valid shape and boundary acceptance', () => {
  it('when the record is fully valid, should return the normalized record', () => {
    // given: a complete record with one target and sample
    // when: parseRecord validates it
    // then: the record, target and sample fields are preserved
    const parsed = parseRecord(record());
    expect(parsed).toEqual(record());
    expect(parsed?.targets[0]?.rubricHash).toBe(HASH);
  });

  it('when sample fields sit on their inclusive bounds, should accept the sample', () => {
    // given: boundary index 49, statuses 100/599, latency 0/120000 and an 8192-byte body
    // when: parseRecord validates the target
    // then: all inclusive bounds are accepted
    const boundary: AiEvalRawSample = {
      index: 49,
      status: 599,
      latencyMs: 120000,
      body: 'a'.repeat(8192)
    };
    const low: AiEvalRawSample = { index: 0, status: 100, latencyMs: 0, body: '' };
    const parsed = parseRecord(withTarget({ ...target(), samples: [boundary, low] }));
    expect(parsed?.targets[0]?.samples).toEqual([boundary, low]);
  });
});
