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

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync
} from 'node:fs';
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

function existingRecordPath(
  root: string,
  rid: string
): { input: ReturnType<typeof detachedInput>; path: string } {
  const input = detachedInput(root);
  return { input, path: join(input.subAgentsDir, `dispatch-${rid}.json`) };
}

describe('Scenario: behavior — terminal and unreadable existing records are protected', () => {
  it('when an existing record carries any terminal status, should leave it byte-identical', () => {
    // given: six pre-existing records covering the full terminal status set
    // when:  writeDispatchRecord is called with a fresh running payload for each
    // then:  every existing record keeps its exact bytes
    const statuses = [
      'cancelled',
      'done',
      'failed',
      'no-execution',
      'never-started',
      'unreadable'
    ] as const;
    for (const status of statuses) {
      const root = makeRoot();
      const { input, path } = existingRecordPath(root, `rid-terminal-${status}`);
      const body = JSON.stringify({ status, sentinel: `keep-${status}` }, null, 2);
      writeFileSync(path, body, 'utf8');
      const result = writeDispatchRecord(input, null, path);
      expect(result).toBe(path);
      expect(readFileSync(path, 'utf8')).toBe(body);
    }
  });

  it('when an existing record is an array or invalid JSON, should refuse to overwrite it', () => {
    // given: one existing array payload and one unparseable record
    // when:  writeDispatchRecord runs against each
    // then:  both files keep their exact contents
    const root = makeRoot();
    const arrayCase = existingRecordPath(root, 'rid-array');
    writeFileSync(arrayCase.path, '[]', 'utf8');
    const brokenCase = existingRecordPath(root, 'rid-broken');
    writeFileSync(brokenCase.path, '{broken', 'utf8');
    writeDispatchRecord(arrayCase.input, null, arrayCase.path);
    writeDispatchRecord(brokenCase.input, null, brokenCase.path);
    expect(readFileSync(arrayCase.path, 'utf8')).toBe('[]');
    expect(readFileSync(brokenCase.path, 'utf8')).toBe('{broken');
  });

  it('when an existing non-terminal record is rewritten with a spawn error, should keep the old behavior', () => {
    // given: a running record written by a first successful call
    // when:  a second call writes the same path with an ENOENT spawn error
    // then:  the record is replaced with the failed terminal payload
    const root = makeRoot();
    const { input, path } = existingRecordPath(root, 'rid-rewrite');
    writeDispatchRecord(input, null, path);
    const spawnError = Object.assign(new Error('missing vendor cli'), {
      code: 'ENOENT'
    }) as NodeJS.ErrnoException;
    writeDispatchRecord(input, spawnError, path);
    const record = readRecord(path);
    const raw = JSON.parse(readFileSync(path, 'utf8')) as {
      status: string;
      spawnError?: { code?: string };
    };
    expect(record.status).toBe('failed');
    expect(raw.spawnError?.code).toBe('ENOENT');
  });
});

describe('Scenario: integration — writer participates in the shared record lock', () => {
  it('when a stale lock file sits beside the target, should reap it and write the record', () => {
    // given: a fresh record path and a 60-second-old sidecar lock file
    // when:  writeDispatchRecord runs with a bounded lock wait
    // then:  the stale lock is reaped and the record is written
    const root = makeRoot();
    const { input, path } = existingRecordPath(root, 'rid-stale-lock');
    const lockPath = `${path}.lock`;
    writeFileSync(lockPath, '', 'utf8');
    const old = new Date(Date.now() - 60_000);
    utimesSync(lockPath, old, old);
    writeDispatchRecord(input, null, path, { lockMaxWaitMs: 100 });
    expect(existsSync(lockPath)).toBe(false);
    expect(existsSync(path)).toBe(true);
    expect(readRecord(path).status).toBe('running');
  });

  it('when a fresh lock is held and an existing record sits beside it, should not overwrite it', () => {
    // given: a non-terminal existing record and a fresh sidecar lock held by another party
    // when:  writeDispatchRecord runs with a short lock wait
    // then:  it returns the path without throwing and the existing bytes stay unchanged
    const root = makeRoot();
    const { input, path } = existingRecordPath(root, 'rid-held-lock-existing');
    const body = JSON.stringify({ status: 'queued', sentinel: 'keep-queued' }, null, 2);
    writeFileSync(path, body, 'utf8');
    writeFileSync(`${path}.lock`, '', 'utf8');
    const result = writeDispatchRecord(input, null, path, { lockMaxWaitMs: 30 });
    expect(result).toBe(path);
    expect(readFileSync(path, 'utf8')).toBe(body);
  });

  it('when a spawn error cannot be written because the lock stays held, should throw a typed error', () => {
    // given: a non-terminal existing record, a held fresh lock and an ENOENT spawn error
    // when:  writeDispatchRecord runs with a short lock wait
    // then:  it throws SPAWN_ERROR_RECORD_UNWRITTEN and leaves the record untouched
    const root = makeRoot();
    const { input, path } = existingRecordPath(root, 'rid-held-lock-spawn-error');
    const body = JSON.stringify({ status: 'running', sentinel: 'keep-running' }, null, 2);
    writeFileSync(path, body, 'utf8');
    writeFileSync(`${path}.lock`, '', 'utf8');
    const spawnError = Object.assign(new Error('missing vendor cli'), {
      code: 'ENOENT'
    }) as NodeJS.ErrnoException;
    let code: string | undefined;
    try {
      writeDispatchRecord(input, spawnError, path, { lockMaxWaitMs: 30 });
    } catch (error) {
      code = (error as { code?: string }).code;
    }
    expect(code).toBe('SPAWN_ERROR_RECORD_UNWRITTEN');
    expect(readFileSync(path, 'utf8')).toBe(body);
  });

  it('when a fresh lock is held and no record exists, should fail with a diagnostic LOCK_TIMEOUT', () => {
    // given: an absent record path and a fresh sidecar lock held by another party
    // when:  writeDispatchRecord runs with a short lock wait
    // then:  it throws LOCK_TIMEOUT and writes no record
    const root = makeRoot();
    const { input, path } = existingRecordPath(root, 'rid-held-lock-absent');
    writeFileSync(`${path}.lock`, '', 'utf8');
    expect(() => writeDispatchRecord(input, null, path, { lockMaxWaitMs: 30 })).toThrow(
      /LOCK_TIMEOUT/
    );
    expect(existsSync(path)).toBe(false);
  });
});
