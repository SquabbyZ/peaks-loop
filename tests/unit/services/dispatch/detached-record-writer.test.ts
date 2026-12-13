// tests/unit/services/dispatch/detached-record-writer.test.ts
//
// The detached runtime used to write a placeholder dispatch record
// (`{rid, mode, vendor, status, heartbeats, at}`) with no `version` /
// `requestId` / `createdAt`, so `readRecord` rejected it and the liveness probe
// skipped the file. A live detached child then read as "not running". This file
// drives the REAL writer and then reads and judges the record it wrote.
//
// Dimensions covered: behavior (record verdicts), integration (real writer + fs).
// Omitted: render (returns a path / structured data), a11y (no user-visible text).

import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { writeDispatchRecord } from '../../../../packages/peaks-loop-internal-runtime/src/dispatch.js';
import { readRecord } from '../../../../src/services/dispatch/dispatch-record-read.js';
import { judgeDispatchLiveness } from '../../../../src/services/dispatch/dispatch-liveness.js';

declareDimensions(
  'tests/unit/services/dispatch/detached-record-writer.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'returns a path and structured data, no text surface' },
    { dim: 'a11y', reason: 'no user-visible text or exit code' }
  ]
);

const roots: string[] = [];

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-detached-writer-'));
  roots.push(root);
  return root;
}

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function detachedInput(root: string) {
  const subAgentsDir = join(root, '.peaks', '_sub_agents', 's1');
  mkdirSync(subAgentsDir, { recursive: true });
  return {
    sid: 's1',
    rid: 'rid-detached-writer',
    role: 'rd' as const,
    vendor: 'claude' as const,
    userTask: 'do the thing',
    files: [],
    refs: [],
    runtimeDir: join(root, 'runtime'),
    subAgentsDir
  };
}

describe('Scenario: behavior — the detached writer emits a schema-valid record', () => {
  it('when a detached launch succeeds, should write a record the reader parses and the judge calls live', () => {
    // given: a temp sub-agents dir and no spawn error
    // when:  the real detached writer writes a record
    // then:  readRecord parses it and the judge sees a live detached record
    const root = makeRoot();
    const path = writeDispatchRecord(detachedInput(root), null);

    const record = readRecord(path);
    expect(record.version).toBe('4.1.0');
    expect(record.mode).toBe('detached');
    expect(record.vendor).toBe('claude');
    expect(record.requestId).toBe('rid-detached-writer');
    expect(record.sessionId).toBe('s1');
    expect(record.status).toBe('running');
    expect(judgeDispatchLiveness(record, new Date(), { detachedPid: process.pid }).state).toBe(
      'live'
    );
  });

  it('when a detached launch fails, should write a terminal failed record the reader parses', () => {
    // given: a temp sub-agents dir and an ENOENT spawn error
    // when:  the real detached writer writes a record
    // then:  the record is failed/terminal, never a running child that never spawned
    const root = makeRoot();
    const spawnError = Object.assign(new Error('missing vendor cli'), {
      code: 'ENOENT'
    }) as NodeJS.ErrnoException;
    const path = writeDispatchRecord(detachedInput(root), spawnError);

    const record = readRecord(path);
    expect(record.status).toBe('failed');
    expect(record.requestId).toBe('rid-detached-writer');
    expect(judgeDispatchLiveness(record, new Date()).state).toBe('terminal');
  });
});
