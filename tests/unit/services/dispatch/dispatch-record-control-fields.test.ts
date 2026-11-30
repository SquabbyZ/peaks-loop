// tests/unit/services/dispatch/dispatch-record-control-fields.test.ts
//
// S2 decision-chain ledger: a dispatch record carries the slice rid, the
// criteria-set hash that was in force, the dispatch decision reason and a
// context-snapshot pointer. The fields are optional and additive, so a record
// written without them keeps the legacy shape and still reads back. S5 adds the
// applied criterion ids, written by the system rather than inferred from prose.
//
// Dimensions covered: behavior, integration.
// Dimensions omitted:
//   - render: the writer returns a structured record, no text surface.
//   - a11y: no human-visible text or exit code.

import { describe, expect, it } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  readRecord,
  writeInitialDispatchRecord
} from '~/src/services/dispatch/dispatch-record-writer.js';
import { upgradeRecord } from '~/src/services/dispatch/dispatch-record-upgrade.js';
import { pickControlFields } from '~/src/services/dispatch/dispatch-record-control-fields.js';

declareDimensions(
  'tests/unit/services/dispatch/dispatch-record-control-fields.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'the writer returns a structured record, no text surface' },
    { dim: 'a11y', reason: 'no human-visible text or exit code' }
  ]
);

// `upgradeRecord` re-parses the persisted toolCall and requires `{ name, args }`,
// so the stub keeps that minimum shape.
const toolCall = { name: 'Task', args: { prompt: 'x' } } as never;

describe('Scenario: behavior — decision-chain field persistence', () => {
  it('when all four fields are supplied, should round-trip them through the record', () => {
    // given: a temp project root and a full decision-chain field set
    // when: the initial record is written and read back
    // then: every field equals the value that was written
    const root = mkdtempSync(join(tmpdir(), 'peaks-dispatch-'));
    const { path } = writeInitialDispatchRecord({
      projectRoot: root,
      sessionId: '2026-11-29-session-test',
      requestId: 'rid-1',
      role: 'rd',
      prompt: 'p',
      toolCall,
      batchId: 'b1',
      sliceRid: 'rid-1',
      criteriaSetHash: 'abcdef0123456789',
      decisionReason: 'slice has schema change',
      contextSnapshot: { ref: 'ctx/1', hash: 'h1' }
    });
    const record = readRecord(path);
    expect(record.sliceRid).toBe('rid-1');
    expect(record.criteriaSetHash).toBe('abcdef0123456789');
    expect(record.decisionReason).toBe('slice has schema change');
    expect(record.contextSnapshot).toEqual({ ref: 'ctx/1', hash: 'h1' });
  });

  it('when the fields are supplied, should keep them within the 2KB budget', () => {
    // given: a decision reason at a realistic size plus the other three fields
    // when: the record is written
    // then: the serialised four fields stay within 2048 bytes
    const root = mkdtempSync(join(tmpdir(), 'peaks-dispatch-'));
    const { record } = writeInitialDispatchRecord({
      projectRoot: root,
      sessionId: '2026-11-29-session-test',
      requestId: 'rid-3',
      role: 'rd',
      prompt: 'p',
      toolCall,
      batchId: 'b1',
      sliceRid: 'rid-3',
      criteriaSetHash: 'abcdef0123456789',
      decisionReason: 'r'.repeat(400),
      contextSnapshot: { ref: 'ctx/3', hash: 'h3' }
    });
    const bytes = Buffer.byteLength(
      JSON.stringify({
        sliceRid: record.sliceRid,
        criteriaSetHash: record.criteriaSetHash,
        decisionReason: record.decisionReason,
        contextSnapshot: record.contextSnapshot
      })
    );
    expect(bytes).toBeLessThanOrEqual(2048);
  });

  it('when applied criterion ids are supplied, should round-trip them through the record', () => {
    // given: a writer call carrying two applied criterion ids
    // when: the initial record is written and read back
    // then: the same ids come back in the same order
    const root = mkdtempSync(join(tmpdir(), 'peaks-dispatch-'));
    const { path } = writeInitialDispatchRecord({
      projectRoot: root,
      sessionId: '2026-11-29-session-test',
      requestId: 'rid-4',
      role: 'rd',
      prompt: 'p',
      toolCall,
      batchId: 'b1',
      appliedCriteria: ['c-1', 'c-2']
    });
    const record = readRecord(path);
    expect(record.appliedCriteria).toEqual(['c-1', 'c-2']);
  });
});

describe('Scenario: behavior — the projection carries only what the caller defined', () => {
  it('when the input defines none of the fields, should project an empty object', () => {
    // given: an input with none of the five optional decision-chain fields
    // when: pickControlFields projects it
    // then: no key is present, not even as undefined
    const picked = pickControlFields({
      projectRoot: '/tmp',
      sessionId: '2026-11-29-session-test',
      requestId: 'rid-6',
      role: 'rd',
      prompt: 'p',
      toolCall,
      batchId: 'b1'
    });
    expect(picked).toStrictEqual({});
    expect('sliceRid' in picked).toBe(false);
    expect('criteriaSetHash' in picked).toBe(false);
    expect('decisionReason' in picked).toBe(false);
    expect('contextSnapshot' in picked).toBe(false);
    expect('appliedCriteria' in picked).toBe(false);
  });
});

describe('Scenario: integration — legacy record read-back', () => {
  it('when a record is written without the fields, should read back undefined', () => {
    // given: a writer call that supplies none of the decision-chain fields
    // when: the record is written and read back
    // then: sliceRid and criteriaSetHash are undefined
    const root = mkdtempSync(join(tmpdir(), 'peaks-dispatch-'));
    const { path } = writeInitialDispatchRecord({
      projectRoot: root,
      sessionId: '2026-11-29-session-test',
      requestId: 'rid-2',
      role: 'rd',
      prompt: 'p',
      toolCall,
      batchId: 'b1'
    });
    const record = readRecord(path);
    expect(record.sliceRid).toBeUndefined();
    expect(record.criteriaSetHash).toBeUndefined();
  });

  it('when no decision-chain field is supplied, should leave every key out of the record', () => {
    // given: a writer call that supplies none of the five optional fields
    // when: the record is written and read back
    // then: none of the keys is present, not even as undefined
    const root = mkdtempSync(join(tmpdir(), 'peaks-dispatch-'));
    const { path } = writeInitialDispatchRecord({
      projectRoot: root,
      sessionId: '2026-11-29-session-test',
      requestId: 'rid-5',
      role: 'rd',
      prompt: 'p',
      toolCall,
      batchId: 'b1'
    });
    const record = readRecord(path);
    expect('sliceRid' in record).toBe(false);
    expect('criteriaSetHash' in record).toBe(false);
    expect('decisionReason' in record).toBe(false);
    expect('contextSnapshot' in record).toBe(false);
    expect('appliedCriteria' in record).toBe(false);
  });
});

// A minimal record object the upgrade path accepts: the seven core fields the
// reader requires, with every optional field absent unless a case adds it.
function legacyRecord(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    version: '4.1.0',
    role: 'rd',
    requestId: 'rid-1',
    sessionId: '2026-11-29-session-test',
    prompt: 'p',
    toolCall: { name: 'Task', args: {} },
    createdAt: '2026-11-29T00:00:00.000Z',
    ...overrides
  };
}

describe('Scenario: behavior — upgradeRecord accepts every recorded version', () => {
  it('when each accepted version is read, should upgrade it to the current version', () => {
    // given: one record per accepted version
    // when: each is upgraded
    // then: every one returns the current version with its role intact
    const versions = ['4.1.0', '4.0.0', '3.2', '3.1', 3, 2, 1];
    for (const version of versions) {
      expect(upgradeRecord(legacyRecord({ version }))).toMatchObject({
        version: '4.1.0',
        role: 'rd'
      });
    }
  });

  it('when the root is not an object, should refuse with the root error', () => {
    // given: a non-object root
    // when: upgradeRecord runs
    // then: it refuses rather than reading fields off a primitive
    expect(() => upgradeRecord('not a record')).toThrow('Dispatch record root must be an object');
  });

  it('when the version is unrecognised, should refuse with the version error and the migration rule', () => {
    // given: a record stamped with a version this build does not know
    // when: upgradeRecord runs
    // then: it refuses and names both the mismatch and the regeneration rule
    let message = '';
    try {
      upgradeRecord(legacyRecord({ version: '9' }));
    } catch (error: unknown) {
      message = (error as Error).message;
    }
    expect(message).toContain('version mismatch');
    expect(message).toContain('must be regenerated');
  });
});

describe('Scenario: behavior — the read-side parses each optional field', () => {
  it('when the applied ids are strings, should return them in order', () => {
    // given: a record carrying two string ids
    // when: it is upgraded
    // then: both ids come back in the supplied order
    const record = upgradeRecord(legacyRecord({ appliedCriteria: ['c-1', 'c-2'] }));
    expect(record.appliedCriteria).toEqual(['c-1', 'c-2']);
  });

  it('when the applied ids contain a non-string, should drop it', () => {
    // given: an id array that mixes a string and a number
    // when: it is upgraded
    // then: only the string survives
    const record = upgradeRecord(legacyRecord({ appliedCriteria: ['c-1', 7] }));
    expect(record.appliedCriteria).toEqual(['c-1']);
  });

  it('when the applied value is not an array, should read as absent', () => {
    // given: an appliedCriteria value that is not an array
    // when: it is upgraded
    // then: the record carries no appliedCriteria key
    const record = upgradeRecord(legacyRecord({ appliedCriteria: 'c-1' }));
    expect('appliedCriteria' in record).toBe(false);
  });

  it('when the four S2 fields are strings, should return them', () => {
    // given: a record carrying every pre-S5 decision-chain field
    // when: it is upgraded
    // then: all four are returned unchanged
    const record = upgradeRecord(
      legacyRecord({
        sliceRid: 'rid-1',
        criteriaSetHash: 'abcdef0123456789',
        decisionReason: 'slice has schema change',
        contextSnapshot: { ref: 'ctx/1', hash: 'h1' }
      })
    );
    expect(record.sliceRid).toBe('rid-1');
    expect(record.criteriaSetHash).toBe('abcdef0123456789');
    expect(record.decisionReason).toBe('slice has schema change');
    expect(record.contextSnapshot).toEqual({ ref: 'ctx/1', hash: 'h1' });
  });

  it('when the optional fields are absent, should leave every key out', () => {
    // given: a legacy record that predates every optional field
    // when: it is upgraded
    // then: none of the five keys is present, not even as undefined
    const record = upgradeRecord(legacyRecord());
    expect('sliceRid' in record).toBe(false);
    expect('criteriaSetHash' in record).toBe(false);
    expect('decisionReason' in record).toBe(false);
    expect('contextSnapshot' in record).toBe(false);
    expect('appliedCriteria' in record).toBe(false);
  });

  it('when a scalar field is present but not a string, should leave it out', () => {
    // given: non-string values for the three scalar decision-chain fields
    // when: the record is upgraded
    // then: none is copied onto the record
    const record = upgradeRecord(
      legacyRecord({ sliceRid: 7, criteriaSetHash: false, decisionReason: {} })
    );
    expect('sliceRid' in record).toBe(false);
    expect('criteriaSetHash' in record).toBe(false);
    expect('decisionReason' in record).toBe(false);
  });

  it('when the snapshot is malformed, should read as absent', () => {
    // given: a null snapshot, a numeric pair, and a pair with only one string field
    // when: each is upgraded
    // then: none is copied onto the record
    expect('contextSnapshot' in upgradeRecord(legacyRecord({ contextSnapshot: null }))).toBe(false);
    expect(
      'contextSnapshot' in upgradeRecord(legacyRecord({ contextSnapshot: { ref: 1, hash: 2 } }))
    ).toBe(false);
    expect(
      'contextSnapshot' in
        upgradeRecord(legacyRecord({ contextSnapshot: { ref: 'ctx/1', hash: 2 } }))
    ).toBe(false);
    expect(
      'contextSnapshot' in upgradeRecord(legacyRecord({ contextSnapshot: { ref: 1, hash: 'h1' } }))
    ).toBe(false);
  });

  it('when the vendor is an accepted value, should keep it', () => {
    // given: one record per accepted vendor
    // when: each is upgraded
    // then: the vendor comes back unchanged
    for (const vendor of ['claude', 'codex', 'copilot'] as const) {
      expect(upgradeRecord(legacyRecord({ vendor })).vendor).toBe(vendor);
    }
  });

  it('when the vendor is unknown, should read as null', () => {
    // given: a record carrying a vendor this build does not know
    // when: it is upgraded
    // then: the vendor reads as null
    expect(upgradeRecord(legacyRecord({ vendor: 'other' })).vendor).toBeNull();
  });
});
