// tests/unit/services/job-snapshot/snapshot.test.ts
//
// Host + project resource snapshot: clamped telemetry values, env-driven
// context ratio, directory disk sizing with caps, and best-effort skipping
// of unreadable entries.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { withEnv } from '../../_setup/io.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { collectResourceSnapshot } from '~/src/services/job-snapshot/snapshot.js';

const ctrl = vi.hoisted(() => ({
  failStatSuffix: null as string | null,
  cpus: undefined as unknown,
  loadavg: undefined as unknown,
  totalmem: undefined as number | undefined,
  freemem: undefined as number | undefined
}));

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  const mockedStatSync = ((p: string, ...rest: unknown[]) => {
    if (ctrl.failStatSuffix !== null && p.endsWith(ctrl.failStatSuffix)) {
      throw new Error('EBUSY');
    }
    return (actual.statSync as (...args: unknown[]) => unknown)(p, ...rest);
  }) as unknown as typeof actual.statSync;
  return { ...actual, statSync: mockedStatSync };
});

vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>();
  const defaults = (actual as unknown as { default: typeof actual }).default ?? actual;
  const mocked = {
    ...defaults,
    cpus: () =>
      (ctrl.cpus === undefined ? defaults.cpus() : ctrl.cpus) as ReturnType<typeof actual.cpus>,
    loadavg: () =>
      (ctrl.loadavg === undefined ? defaults.loadavg() : ctrl.loadavg) as ReturnType<
        typeof actual.loadavg
      >,
    totalmem: () => (ctrl.totalmem === undefined ? defaults.totalmem() : ctrl.totalmem) as number,
    freemem: () => (ctrl.freemem === undefined ? defaults.freemem() : ctrl.freemem) as number
  };
  return { ...actual, default: mocked };
});

declareDimensions(
  'tests/unit/services/job-snapshot/snapshot.test.ts',
  ['behavior', 'integration', 'render'],
  [{ dim: 'a11y', reason: 'numeric telemetry snapshot has no human-facing text or exit code' }]
);

const ws = withTmpWorkspacePerTest('peaks-job-snapshot-');
const MB = 1024 * 1024;
const ENV = 'CLAUDE_CONTEXT_USAGE_PERCENT';

type DirSizeFn = (dir: string, opts?: { maxEntries?: number }) => number;

function dirSizeMb(): DirSizeFn {
  return (collectResourceSnapshot as unknown as { dirSizeMb: DirSizeFn }).dirSizeMb;
}

function createDir(name: string, files: Record<string, number>): string {
  const dir = join(ws().path, name);
  mkdirSync(dir, { recursive: true });
  for (const [file, size] of Object.entries(files)) {
    writeFileSync(join(dir, file), Buffer.alloc(size));
  }
  return dir;
}

beforeEach(() => {
  ctrl.failStatSuffix = null;
  ctrl.cpus = undefined;
  ctrl.loadavg = undefined;
  ctrl.totalmem = undefined;
  ctrl.freemem = undefined;
});

afterEach(() => {
  ctrl.failStatSuffix = null;
});

describe('(behavior) snapshot telemetry is clamped and env-driven', () => {
  it('when no overrides are present, should return finite bounded values', () => {
    // given: a fresh empty job directory and the context env var unset
    // when: a snapshot is collected
    // then: every numeric field is finite and within its valid range
    withEnv(ENV, undefined);
    const snap = collectResourceSnapshot(createDir('empty', {}));
    expect(Number.isFinite(snap.cpuPercent)).toBe(true);
    expect(snap.cpuPercent).toBeGreaterThanOrEqual(0);
    expect(snap.cpuPercent).toBeLessThanOrEqual(100);
    expect(Number.isInteger(snap.memMb)).toBe(true);
    expect(snap.memMb).toBeGreaterThanOrEqual(0);
    expect(snap.diskMb).toBe(0);
    expect(snap.contextRatio).toBe(0);
  });

  it('when loadavg is empty and cpus is empty, should fall back to zero and one', () => {
    // given: os reports no load samples and no cpus
    // when: a snapshot is collected
    // then: the missing load average is zero and the divisor falls back to one
    withEnv(ENV, undefined);
    ctrl.loadavg = [] as number[];
    ctrl.cpus = [] as unknown[];
    const snap = collectResourceSnapshot(createDir('no-cpu', {}));
    expect(snap.cpuPercent).toBe(0);
  });

  it('when load averages exceed or fall below the range, should clamp cpuPercent', () => {
    // given: one cpu and load averages of 100 and -2
    // when: both snapshots are collected
    // then: cpuPercent clamps to 100 and 0
    withEnv(ENV, undefined);
    ctrl.cpus = [{ model: 'test' }] as unknown[];
    ctrl.loadavg = [100] as number[];
    expect(collectResourceSnapshot(createDir('high', {})).cpuPercent).toBe(100);
    ctrl.loadavg = [-2] as number[];
    expect(collectResourceSnapshot(createDir('low', {})).cpuPercent).toBe(0);
  });

  it('when free memory exceeds total memory, should clamp used memory to zero', () => {
    // given: free memory larger than total memory
    // when: a snapshot is collected
    // then: used memory is clamped to 0 instead of going negative
    withEnv(ENV, undefined);
    ctrl.totalmem = 100 * MB;
    ctrl.freemem = 500 * MB;
    expect(collectResourceSnapshot(createDir('mem-clamp', {})).memMb).toBe(0);
    ctrl.totalmem = 1000 * MB;
    ctrl.freemem = 250 * MB;
    expect(collectResourceSnapshot(createDir('mem-normal', {})).memMb).toBe(750);
  });

  it('when context usage percent is set, should divide by 100 and clamp to 0..1', () => {
    // given: context usage values of 50, 150, -10 and empty string
    // when: a snapshot is collected for each value
    // then: the ratio is 0.5, 1, 0 and 0 respectively
    const dir = createDir('context', {});
    withEnv(ENV, '50');
    expect(collectResourceSnapshot(dir).contextRatio).toBe(0.5);
    withEnv(ENV, '150');
    expect(collectResourceSnapshot(dir).contextRatio).toBe(1);
    withEnv(ENV, '-10');
    expect(collectResourceSnapshot(dir).contextRatio).toBe(0);
    withEnv(ENV, '');
    expect(collectResourceSnapshot(dir).contextRatio).toBe(0);
  });
});

describe('(integration) directory sizing is best-effort and bounded', () => {
  it('when the job directory has files, should sum them into rounded diskMb', () => {
    // given: a job directory holding two files of one megabyte each
    // when: a snapshot is collected
    // then: diskMb reports 2
    withEnv(ENV, undefined);
    const dir = createDir('job-two', { a: MB, b: MB });
    expect(collectResourceSnapshot(dir).diskMb).toBe(2);
  });

  it('when the directory is missing, should report zero bytes', () => {
    // given: a directory path that does not exist
    // when: dirSizeMb is called on it
    // then: the readdir failure is swallowed and the result is 0
    expect(dirSizeMb()(join(ws().path, 'missing'))).toBe(0);
  });

  it('when maxEntries caps the scan, should stop and return a lower bound', () => {
    // given: three one-megabyte files
    // when: dirSizeMb runs unbounded, with an empty options object, and with caps
    // then: unbounded sums all three while each cap bounds the sum
    const dir = createDir('capped', { a: MB, b: MB, c: MB });
    const size = dirSizeMb();
    expect(size(dir)).toBe(3);
    expect(size(dir, {})).toBe(3);
    expect(size(dir, { maxEntries: 0 })).toBe(3);
    expect(size(dir, { maxEntries: 2 })).toBe(2);
    expect(size(dir, { maxEntries: 1 })).toBe(1);
  });

  it('when one entry cannot be stat-ed, should skip it and keep the others', () => {
    // given: two one-megabyte files and a stat failure on busy.bin
    // when: dirSizeMb scans the directory
    // then: busy.bin is skipped and the other file alone is counted
    const dir = createDir('stat-fail', { 'busy.bin': MB, 'ok.bin': MB });
    ctrl.failStatSuffix = 'busy.bin';
    expect(dirSizeMb()(dir)).toBe(1);
  });
});

describe('(render) the snapshot exposes the documented shape', () => {
  it('when a snapshot is built, should expose exactly the five documented keys', () => {
    // given: a fresh job directory
    // when: a snapshot is collected
    // then: keys match the ResourceSnapshot contract and capturedAt is an ISO timestamp
    withEnv(ENV, undefined);
    const snap = collectResourceSnapshot(createDir('shape', {}));
    expect(Object.keys(snap).sort()).toEqual([
      'capturedAt',
      'contextRatio',
      'cpuPercent',
      'diskMb',
      'memMb'
    ]);
    expect(new Date(snap.capturedAt).toISOString()).toBe(snap.capturedAt);
  });

  it('when inspecting the function, should keep dirSizeMb non-enumerable', () => {
    // given: the collectResourceSnapshot export
    // when: its own keys are read
    // then: the internal test seam is attached but not enumerable
    expect(typeof dirSizeMb()).toBe('function');
    expect(Object.keys(collectResourceSnapshot)).not.toContain('dirSizeMb');
  });
});
