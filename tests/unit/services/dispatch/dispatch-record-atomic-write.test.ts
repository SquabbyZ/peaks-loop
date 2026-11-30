// tests/unit/services/dispatch/dispatch-record-atomic-write.test.ts
//
// Direct contract suite for `writeAtomic`, the helper the rid-506 feature
// extracted out of `dispatch-record-writer.ts` so a dispatch record is written
// to a temporary sibling and renamed into place. The observable contract is
// the FILE: pretty-printed JSON with one trailing newline, its parent directory
// created on demand, no temporary sibling left behind.
//
// Dimensions covered: render, behavior, integration.
// Dimensions omitted:
//   - a11y: the helper returns void and prints nothing.

import { describe, expect, it } from 'vitest';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { writeAtomic } from '~/src/services/dispatch/dispatch-record-atomic-write.js';
import type { DispatchRecord } from '~/src/services/dispatch/dispatch-record-types.js';

declareDimensions(
  'tests/unit/services/dispatch/dispatch-record-atomic-write.test.ts',
  ['render', 'behavior', 'integration'],
  [{ dim: 'a11y', reason: 'the helper returns void and prints nothing' }]
);

// `writeAtomic` serialises whatever record it is handed, so the fixture only
// needs a stable, nested shape to prove the JSON formatting is preserved.
const record = {
  version: '4.1.0',
  requestId: 'rid-1',
  heartbeats: [{ at: '2026-11-29T00:00:00.000Z', status: 'running', progress: 10 }]
} as unknown as DispatchRecord;

describe('Scenario: render — the persisted file shape', () => {
  it('when a record is written, should serialise it as pretty JSON with one trailing newline', () => {
    // given: a record and a target path under a fresh temp root
    // when: writeAtomic persists it
    // then: the bytes are JSON.stringify(record, null, 2) plus exactly one newline
    const root = mkdtempSync(join(tmpdir(), 'peaks-atomic-'));
    const path = join(root, 'record.json');
    writeAtomic(path, record);
    expect(readFileSync(path, 'utf8')).toBe(`${JSON.stringify(record, null, 2)}\n`);
  });

  it('when a record is written twice, should leave the second record as the file contents', () => {
    // given: a target path already holding a first record
    // when: a second record is written over it
    // then: the file holds the second record, still with one trailing newline
    const root = mkdtempSync(join(tmpdir(), 'peaks-atomic-'));
    const path = join(root, 'record.json');
    writeAtomic(path, record);
    const second = { ...record, requestId: 'rid-2' } as DispatchRecord;
    writeAtomic(path, second);
    expect(readFileSync(path, 'utf8')).toBe(`${JSON.stringify(second, null, 2)}\n`);
  });
});

describe('Scenario: behavior — the temporary sibling is replaced, never left behind', () => {
  it('when the write completes, should leave only the target file in its directory', () => {
    // given: an empty fresh temp root
    // when: a record is written into it
    // then: the directory lists exactly the target file, no `.tmp-` sibling
    const root = mkdtempSync(join(tmpdir(), 'peaks-atomic-'));
    const path = join(root, 'record.json');
    writeAtomic(path, record);
    expect(readdirSync(root)).toEqual([basename(path)]);
  });
});

describe('Scenario: integration — the parent directory boundary', () => {
  it('when the parent directory does not exist, should create it and write the record', () => {
    // given: a nested target path whose intermediate directories are absent
    // when: writeAtomic runs
    // then: the directory chain exists and the record is readable
    const root = mkdtempSync(join(tmpdir(), 'peaks-atomic-'));
    const path = join(root, 'nested', 'deeper', 'record.json');
    writeAtomic(path, record);
    expect(readFileSync(path, 'utf8')).toBe(`${JSON.stringify(record, null, 2)}\n`);
  });

  it('when the parent directory already exists, should still rename the record into place', () => {
    // given: a fresh temp root that already holds the record directory
    // when: writeAtomic runs on a path inside it
    // then: the record exists with the committed content
    const root = mkdtempSync(join(tmpdir(), 'peaks-atomic-'));
    const path = join(root, 'record.json');
    writeAtomic(path, record);
    writeAtomic(path, record);
    expect(readFileSync(path, 'utf8')).toBe(`${JSON.stringify(record, null, 2)}\n`);
  });
});
