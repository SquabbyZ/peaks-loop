// tests/unit/services/slice/slice-archive-service.test.ts
//
// Sub-agent dispatch record archival and lazy 30-day garbage collection.
// Covers archive/in-flight path resolution, record validation and routing,
// rename counts, nested archive recursion, retention deletion and error text.
//
// Dimensions covered: behavior, integration, a11y.
// Omitted: render (returns structured counts and paths, no rendered output).

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  utimesSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  ARCHIVE_RETENTION_MS,
  archiveDir,
  archiveSubAgentRecords,
  inFlightArchiveDir
} from '../../../../src/services/slice/slice-archive-service.js';
import { getSessionDir } from '../../../../src/services/session/getSessionDir.js';

declareDimensions(
  'tests/unit/services/slice/slice-archive-service.test.ts',
  ['behavior', 'integration', 'a11y'],
  [{ dim: 'render', reason: 'returns archive counts and paths, no rendered output' }]
);

const SID = 'sess-archive';
const SLICE = 'slice-1';
const roots: string[] = [];

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-slice-archive-'));
  roots.push(root);
  return root;
}

function sourceDir(root: string): string {
  return join(root, '.peaks', '_sub_agents', SID);
}

function record(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { outcome: 'success', status: 'done', disposed: true, ...overrides };
}

function writeSourceFile(root: string, name: string, content: string): void {
  const dir = sourceDir(root);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), content, 'utf8');
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('a11y — canonical path resolution', () => {
  it('when archive paths are resolved, should nest under the canonical session runtime dir', () => {
    // given: a temp project root, session id and slice id
    // when: archiveDir and inFlightArchiveDir are called
    // then: both paths route through the canonical session runtime directory
    const root = tempRoot();
    const expectedArchive = join(getSessionDir(root, SID), '_archive', '_sub_agents', SLICE);

    expect(archiveDir(root, SID, SLICE)).toBe(expectedArchive);
    expect(inFlightArchiveDir(root, SID, SLICE)).toBe(join(expectedArchive, 'in-flight'));
  });

  it('when the session id traverses outside the runtime root, should throw a readable error', () => {
    // given: a traversal-shaped session id
    // when: archiveDir and inFlightArchiveDir are invoked
    // then: both refuse with the single-path-segment message
    const root = tempRoot();

    expect(() => archiveDir(root, '../escape', SLICE)).toThrow(
      'Invalid session id: ../escape (must be a single path segment)'
    );
    expect(() => inFlightArchiveDir(root, '../escape', SLICE)).toThrow(
      'Invalid session id: ../escape (must be a single path segment)'
    );
  });
});

describe('behavior — record classification and validation', () => {
  it('when no sub-agent source directory exists, should create archive dirs and report zeros', () => {
    // given: an empty temp root without a .peaks/_sub_agents tree
    // when: archiveSubAgentRecords runs with a fixed clock
    // then: both archive directories exist and every counter is zero
    const root = tempRoot();
    const now = new Date();

    const result = archiveSubAgentRecords(root, {
      sessionId: SID,
      sliceId: SLICE,
      now: () => now
    });

    expect(result).toEqual({ archivedCompleted: 0, archivedInFlight: 0, gcDeleted: 0 });
    expect(existsSync(archiveDir(root, SID, SLICE))).toBe(true);
    expect(existsSync(inFlightArchiveDir(root, SID, SLICE))).toBe(true);
  });

  it('when dispatch records mix disposed, outcomes and malformed files, should archive only valid ones', () => {
    // given: valid completed/in-flight records plus non-matching and malformed sources
    // when: archiveSubAgentRecords runs with the current clock
    // then: completed outcomes move to the archive root, the rest to in-flight, and malformed files stay put
    const root = tempRoot();
    const now = new Date();
    writeSourceFile(root, 'dispatch-success.json', JSON.stringify(record()));
    writeSourceFile(root, 'dispatch-failed.json', JSON.stringify(record({ outcome: 'failed' })));
    writeSourceFile(root, 'dispatch-timeout.json', JSON.stringify(record({ outcome: 'timeout' })));
    writeSourceFile(
      root,
      'dispatch-cancelled.json',
      JSON.stringify(record({ outcome: 'cancelled', status: 'cancelled' }))
    );
    writeSourceFile(
      root,
      'dispatch-noexec.json',
      JSON.stringify(record({ outcome: 'no-execution', status: 'no-execution' }))
    );
    writeSourceFile(root, 'dispatch-pending.json', JSON.stringify(record({ disposed: false })));
    writeSourceFile(root, 'notes.txt', 'not a dispatch record');
    writeSourceFile(root, 'dispatch-ignore.txt', 'wrong suffix');
    writeSourceFile(root, 'dispatch-broken.json', '{not-json');
    writeSourceFile(root, 'dispatch-string.json', '"just a string"');
    writeSourceFile(root, 'dispatch-null.json', 'null');
    writeSourceFile(
      root,
      'dispatch-bad-outcome.json',
      JSON.stringify(record({ outcome: 'weird' }))
    );
    writeSourceFile(root, 'dispatch-bad-status.json', JSON.stringify(record({ status: 'weird' })));
    writeSourceFile(
      root,
      'dispatch-bad-disposed.json',
      JSON.stringify(record({ disposed: 'yes' }))
    );

    const result = archiveSubAgentRecords(root, {
      sessionId: SID,
      sliceId: SLICE,
      now: () => now
    });

    expect(result).toEqual({ archivedCompleted: 4, archivedInFlight: 2, gcDeleted: 0 });
    expect(readdirSync(archiveDir(root, SID, SLICE)).sort()).toEqual([
      'dispatch-cancelled.json',
      'dispatch-failed.json',
      'dispatch-success.json',
      'dispatch-timeout.json',
      'in-flight'
    ]);
    expect(readdirSync(inFlightArchiveDir(root, SID, SLICE)).sort()).toEqual([
      'dispatch-noexec.json',
      'dispatch-pending.json'
    ]);
    expect(readdirSync(sourceDir(root)).sort()).toEqual([
      'dispatch-bad-disposed.json',
      'dispatch-bad-outcome.json',
      'dispatch-bad-status.json',
      'dispatch-broken.json',
      'dispatch-ignore.txt',
      'dispatch-null.json',
      'dispatch-string.json',
      'notes.txt'
    ]);
  });

  it('when no clock callback is supplied, should use the current time and retain fresh archives', () => {
    // given: one fresh dispatched record in the source tree
    // when: archiveSubAgentRecords runs without an injected clock
    // then: the record is archived as completed and survives garbage collection
    const root = tempRoot();
    writeSourceFile(root, 'dispatch-fresh.json', JSON.stringify(record()));

    const result = archiveSubAgentRecords(root, { sessionId: SID, sliceId: SLICE });

    expect(result.archivedCompleted).toBe(1);
    expect(result.archivedInFlight).toBe(0);
    expect(result.gcDeleted).toBe(0);
    expect(existsSync(join(archiveDir(root, SID, SLICE), 'dispatch-fresh.json'))).toBe(true);
  });
});

describe('integration — lazy retention garbage collection', () => {
  it('when archived files exceed the retention window, should delete old nested files only', () => {
    // given: old and fresh files in the archive root and its in-flight subdirectory
    // when: archiveSubAgentRecords runs with a clock 31 days after the old mtime
    // then: the two old files are removed while the fresh files and directories remain
    const root = tempRoot();
    const now = new Date('2026-12-22T00:00:00.000Z');
    const oldTime = new Date(now.getTime() - ARCHIVE_RETENTION_MS - 60_000);
    const freshTime = new Date(now.getTime() - 60_000);
    const completedDir = archiveDir(root, SID, SLICE);
    const inFlightDir = inFlightArchiveDir(root, SID, SLICE);
    mkdirSync(completedDir, { recursive: true });
    mkdirSync(inFlightDir, { recursive: true });

    const oldCompleted = join(completedDir, 'old-completed.json');
    const freshCompleted = join(completedDir, 'fresh-completed.json');
    const oldInFlight = join(inFlightDir, 'old-in-flight.json');
    const freshInFlight = join(inFlightDir, 'fresh-in-flight.json');
    writeFileSync(oldCompleted, '{}', 'utf8');
    writeFileSync(freshCompleted, '{}', 'utf8');
    writeFileSync(oldInFlight, '{}', 'utf8');
    writeFileSync(freshInFlight, '{}', 'utf8');
    utimesSync(oldCompleted, oldTime, oldTime);
    utimesSync(freshCompleted, freshTime, freshTime);
    utimesSync(oldInFlight, oldTime, oldTime);
    utimesSync(freshInFlight, freshTime, freshTime);

    const result = archiveSubAgentRecords(root, {
      sessionId: SID,
      sliceId: SLICE,
      now: () => now
    });

    expect(result).toEqual({ archivedCompleted: 0, archivedInFlight: 0, gcDeleted: 2 });
    expect(existsSync(oldCompleted)).toBe(false);
    expect(existsSync(oldInFlight)).toBe(false);
    expect(existsSync(freshCompleted)).toBe(true);
    expect(existsSync(freshInFlight)).toBe(true);
    expect(existsSync(inFlightDir)).toBe(true);
  });
});
