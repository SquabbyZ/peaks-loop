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
});
