// tests/unit/services/log/log-commands-service.test.ts
//
// Branch coverage for the `peaks log` service layer: log-directory listing
// (missing dir, unreadable dir, non-matching names, directories, stat errors,
// default home dir) and tailing (missing file, default lines, clamping, batch
// filtering with matches and without, date override, default directory).
//
// Dimensions:
//   - behavior:    result shapes, ordering, filtering and counts
//   - integration: temp log directories, with homedir and stat errors injected
//   - render:      OMITTED (results are structured objects, no rendered text)
//   - a11y:        OMITTED (no user-facing surface; CLI layer owns messaging)

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';

const control = vi.hoisted(() => ({
  home: '',
  failReaddir: false,
  statThrowsFor: null as string | null
}));

vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>();
  return {
    ...actual,
    homedir: () => control.home
  };
});

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return {
    ...actual,
    readdirSync: (path: string) => {
      if (control.failReaddir) throw new Error('readdir failed');
      return actual.readdirSync(path);
    },
    statSync: (path: string) => {
      if (control.statThrowsFor !== null) throw new Error(`stat failed for ${path}`);
      return actual.statSync(path);
    }
  };
});

import { listLogFiles, tailLog } from '../../../../src/services/log/log-commands-service.js';

declareDimensions(
  'tests/unit/services/log/log-commands-service.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'results are structured objects, no rendered output' },
    { dim: 'a11y', reason: 'no user-facing surface; the CLI layer owns messaging' }
  ]
);

let root: string;
let defaultLogDir: string;
let customDir: string;

beforeEach(() => {
  control.failReaddir = false;
  control.statThrowsFor = null;
  root = mkdtempSync(join(tmpdir(), 'peaks-log-service-'));
  control.home = join(root, 'home');
  defaultLogDir = join(control.home, '.peaks', 'logs');
  customDir = join(root, 'custom-logs');
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

type Entry = {
  ts: string;
  level: 'info';
  command: string;
  msg: string;
  batchId?: string;
};

function entry(msg: string, batchId?: string): Entry {
  return {
    ts: '2026-05-02T00:00:00.000Z',
    level: 'info',
    command: 'test',
    msg,
    ...(batchId === undefined ? {} : { batchId })
  };
}

function seedLog(dir: string, date: string, entries: readonly Entry[]): string {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `peaks-loop-${date}.log`);
  writeFileSync(path, `${entries.map((item) => JSON.stringify(item)).join('\n')}\n`, 'utf8');
  return path;
}

describe('(integration) listLogFiles', () => {
  it('when the log directory is missing, should return an empty list', () => {
    // given: a directory path that does not exist
    // when: listLogFiles is called with it as override
    // then: the result is an empty array
    expect(listLogFiles({ dirOverride: join(root, 'absent') })).toEqual([]);
  });

  it('when the log path is a file instead of a directory, should swallow the readdir error', () => {
    // given: a regular file placed at the supposed log directory path
    // when: listLogFiles is called with it as override
    // then: the readdir failure yields an empty list
    writeFileSync(customDir, 'not a directory', 'utf8');
    expect(listLogFiles({ dirOverride: customDir })).toEqual([]);
  });

  it('when the directory mixes logs, stray names and directories, should list files newest first', () => {
    // given: three dated log files, a README and a directory bearing a log-like name
    // when: listLogFiles is called with the directory override
    // then: only the log files are returned in descending date order
    mkdirSync(customDir, { recursive: true });
    for (const name of [
      'peaks-loop-2026-01-01.log',
      'peaks-loop-2026-01-03.log',
      'peaks-loop-2026-01-02.log',
      'README.md'
    ]) {
      writeFileSync(join(customDir, name), '{}\n', 'utf8');
    }
    mkdirSync(join(customDir, 'peaks-loop-2026-01-04.log'));

    expect(listLogFiles({ dirOverride: customDir })).toEqual([
      'peaks-loop-2026-01-03.log',
      'peaks-loop-2026-01-02.log',
      'peaks-loop-2026-01-01.log'
    ]);
  });

  it('when statSync throws for a candidate, should drop that entry', () => {
    // given: a matching log file and a statSync that throws
    // when: listLogFiles is called
    // then: the failing candidate is filtered out and the list is empty
    seedLog(customDir, '2026-01-01', [entry('one')]);
    control.statThrowsFor = 'boom';

    expect(listLogFiles({ dirOverride: customDir })).toEqual([]);
  });

  it('when called without overrides, should resolve the default home log directory', () => {
    // given: two log files under the mocked home's .peaks/logs directory
    // when: listLogFiles is called with no options
    // then: the default directory is read and the files are returned newest first
    seedLog(defaultLogDir, '2026-02-01', [entry('one')]);
    seedLog(defaultLogDir, '2026-02-02', [entry('two')]);

    expect(listLogFiles()).toEqual(['peaks-loop-2026-02-02.log', 'peaks-loop-2026-02-01.log']);
  });
});

describe('(behavior) tailLog', () => {
  it('when no log file exists for the date, should return the empty shape', () => {
    // given: a directory with no log file for the fixed clock date
    // when: tailLog is called
    // then: file is null, entries are empty and total is zero
    const result = tailLog({
      dirOverride: customDir,
      now: () => new Date('2026-05-01T10:00:00.000Z')
    });

    expect(result).toEqual({ file: null, entries: [], total: 0 });
  });

  it('when entries exist without a batch filter, should return the trailing lines and total', () => {
    // given: five entries in the date-stamped file
    // when: tailLog is called for the last two lines
    // then: the last two entries come back with the full total and no batchMatches field
    seedLog(customDir, '2026-05-02', [
      entry('one'),
      entry('two'),
      entry('three'),
      entry('four'),
      entry('five')
    ]);

    const result = tailLog({
      dirOverride: customDir,
      now: () => new Date('2026-05-02T10:00:00.000Z'),
      lines: 2
    });

    expect(result.file).toBe(join(customDir, 'peaks-loop-2026-05-02.log'));
    expect(result.entries.map((item) => item.msg)).toEqual(['four', 'five']);
    expect(result.total).toBe(5);
    expect('batchMatches' in result).toBe(false);
  });

  it('when lines is omitted or larger than the file, should clamp the window to every entry', () => {
    // given: two entries in the date-stamped file
    // when: tailLog is called with default lines and with a large lines value
    // then: both calls return all entries with the full total
    const now = (): Date => new Date('2026-05-02T10:00:00.000Z');
    seedLog(customDir, '2026-05-02', [entry('one'), entry('two')]);

    const withDefault = tailLog({ dirOverride: customDir, now });
    const withLarge = tailLog({ dirOverride: customDir, now, lines: 100 });

    expect(withDefault.entries.map((item) => item.msg)).toEqual(['one', 'two']);
    expect(withDefault.total).toBe(2);
    expect(withLarge.entries.map((item) => item.msg)).toEqual(['one', 'two']);
    expect(withLarge.total).toBe(2);
  });

  it('when a batchId filter matches entries, should return only matches and post-filter counts', () => {
    // given: four entries where two carry batchId b1, read through a date override
    // when: tailLog is called for batch b1 with lines 1
    // then: the last matching entry is returned with total four and two matches
    seedLog(customDir, '2026-05-03', [
      entry('first-b1', 'b1'),
      entry('other', 'b2'),
      entry('second-b1', 'b1'),
      entry('plain')
    ]);

    const result = tailLog({
      dirOverride: customDir,
      dateOverride: '2026-05-03',
      lines: 1,
      batchId: 'b1'
    });

    expect(result.file).toBe(join(customDir, 'peaks-loop-2026-05-03.log'));
    expect(result.entries.map((item) => item.msg)).toEqual(['second-b1']);
    expect(result.total).toBe(4);
    expect(result.batchMatches).toBe(2);
  });

  it('when a batchId filter matches nothing, should return the file path with zero matches', () => {
    // given: two entries with no matching batch id
    // when: tailLog is called with an unknown batch id
    // then: the file is named, entries are empty, total is preserved and batchMatches is zero
    seedLog(customDir, '2026-05-04', [entry('one'), entry('two')]);

    const result = tailLog({
      dirOverride: customDir,
      now: () => new Date('2026-05-04T10:00:00.000Z'),
      batchId: 'unknown'
    });

    expect(result.file).toBe(join(customDir, 'peaks-loop-2026-05-04.log'));
    expect(result.entries).toEqual([]);
    expect(result.total).toBe(2);
    expect(result.batchMatches).toBe(0);
  });

  it('when dateOverride is set without dirOverride or now, should read the default dir file', () => {
    // given: a log file in the mocked home directory for the override date
    // when: tailLog is called with only the date override
    // then: the default home log directory and override date are used
    const seeded = seedLog(defaultLogDir, '2026-06-01', [entry('default-dir')]);

    const result = tailLog({ dateOverride: '2026-06-01' });

    expect(result.file).toBe(seeded);
    expect(result.entries.map((item) => item.msg)).toEqual(['default-dir']);
    expect(result.total).toBe(1);
  });

  it("when called with no options, should read today's file from the default directory", () => {
    // given: a log file named for the current UTC date in the mocked home directory
    // when: tailLog is called with no arguments
    // then: today's entries are returned
    const today = new Date().toISOString().slice(0, 10);
    const seeded = seedLog(defaultLogDir, today, [entry('today')]);

    const result = tailLog();

    expect(result.file).toBe(seeded);
    expect(result.entries.map((item) => item.msg)).toEqual(['today']);
  });
});
