// tests/unit/observability/benchmark-paired-cli.test.ts
//
// WHY THIS FILE EXISTS. `--compare` lets `peaks observability benchmark measure`
// pair a fresh after record with a verified before record. These tests drive
// the real commander tree over a temp project: the envelope carries
// pairedComparison alongside statistics, the stored record and its hash stay
// untouched, and an invalid, wrong-phase or wrong-benchmark before record fails
// clearly before anything is written.

import { readFileSync, writeFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createProgram } from '~/src/cli/program';
import { declareDimensions } from '../_setup/4dim-template.js';
import { makeCapturedIo, withEnv } from '../_setup/io.js';
import { cleanupRoots, makeRoot, seedStream } from './first-pass-fixture.js';
import { keyEvents } from './benchmark-fixture.js';

declareDimensions('tests/unit/observability/benchmark-paired-cli.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const NOV_FROM = '2026-11-01T00:00:00Z';
const NOV_TO = '2026-11-30T23:59:59Z';
const DEC_FROM = '2026-12-01T00:00:00Z';
const DEC_TO = '2026-12-31T23:59:59Z';
const DEC_START_MS = Date.UTC(2026, 11, 1);

let root = '';

beforeEach(() => {
  root = makeRoot();
  process.exitCode = 0;
  withEnv('PEAKS_CALLER_ID', undefined);
  withEnv('CLAUDE_CODE_SESSION_ID', undefined);
  withEnv('HOME', root);
  withEnv('USERPROFILE', root);
});

afterEach(() => {
  process.exitCode = 0;
  cleanupRoots();
});

type Run = { envelope: Record<string, unknown>; code: number };

async function runBenchmark(args: readonly string[]): Promise<Run> {
  const { io, captured } = makeCapturedIo();
  const program = createProgram(io);
  program.exitOverride();
  await program.parseAsync(['node', 'peaks', 'observability', 'benchmark', ...args]);
  return {
    envelope: JSON.parse(captured.text()) as Record<string, unknown>,
    code: Number(process.exitCode ?? 0)
  };
}

function dataOf(envelope: Record<string, unknown>): Record<string, unknown> {
  return (envelope['data'] ?? {}) as Record<string, unknown>;
}

/** Seed a November before stream and a December after stream in one project. */
function seedPairedProject(): void {
  seedStream(root, [
    ...keyEvents({ count: 50, failing: [4] }),
    ...keyEvents({ count: 50, failing: [6], startMs: DEC_START_MS })
  ]);
}

async function freezeBenchmark(id: string): Promise<void> {
  const freeze = await runBenchmark([
    'freeze',
    '--id',
    id,
    '--from',
    NOV_FROM,
    '--to',
    NOV_TO,
    '--project',
    root,
    '--json'
  ]);
  expect(freeze.code).toBe(0);
}

async function measureBefore(benchmarkId: string): Promise<string> {
  const run = await runBenchmark([
    'measure',
    '--benchmark',
    benchmarkId,
    '--phase',
    'before',
    '--project',
    root,
    '--json'
  ]);
  expect(run.code).toBe(0);
  return dataOf(run.envelope)['measurementPath'] as string;
}

async function measureAfter(benchmarkId: string, compare?: string): Promise<Run> {
  return runBenchmark([
    'measure',
    '--benchmark',
    benchmarkId,
    '--phase',
    'after',
    '--from',
    DEC_FROM,
    '--to',
    DEC_TO,
    ...(compare !== undefined ? ['--compare', compare] : []),
    '--project',
    root,
    '--json'
  ]);
}

describe('Scenario: behavior — measure --compare pairs the before record with the after record', () => {
  it('when --compare names a verified before record, should carry pairedComparison alongside statistics', async () => {
    // given: a frozen benchmark with a before record and a December after window
    // when:  measure runs with --compare pointing at the before record
    // then:  the envelope carries pairedComparison with the paired buckets
    seedPairedProject();
    await freezeBenchmark('bench-paired');
    const beforePath = await measureBefore('bench-paired');

    const run = await measureAfter('bench-paired', beforePath);
    const data = dataOf(run.envelope);
    const paired = data['pairedComparison'] as Record<string, unknown>;

    expect(run.code).toBe(0);
    expect(data['statistics']).toBeDefined();
    expect(paired['pairedKeys']).toBe(50);
    expect(paired['onlyBeforeKeys']).toBe(0);
    expect(paired['onlyAfterKeys']).toBe(0);
    expect(paired['improved']).toBe(1);
    expect(paired['regressed']).toBe(1);
    expect(paired['bothPass']).toBe(48);
    expect(paired['bothFail']).toBe(0);
    expect(paired['discordant']).toBe(2);
    expect(paired['netFirstPassDeltaPp']).toBe(0);
    expect(paired['mcnemarExactP']).toBe(1);
    expect(paired['limitations']).toHaveLength(2);
  });

  it('when --compare is omitted, should keep the envelope without pairedComparison', async () => {
    // given: a frozen benchmark with a before record
    // when:  measure runs without --compare
    // then:  the envelope keeps its original keys and gains no pairedComparison
    seedPairedProject();
    await freezeBenchmark('bench-no-compare');
    await measureBefore('bench-no-compare');

    const run = await measureAfter('bench-no-compare');
    const data = dataOf(run.envelope);

    expect(run.code).toBe(0);
    expect(Object.keys(data).sort()).toEqual(['measurement', 'measurementPath', 'statistics']);
  });

  it('when --compare supplies a before record, should not store derived fields in the measurement file', async () => {
    // given: a before record and an after measurement run with --compare
    // when:  the after measurement file is read back from disk
    // then:  the stored record carries no pairedComparison key
    seedPairedProject();
    await freezeBenchmark('bench-stored');
    const beforePath = await measureBefore('bench-stored');

    const run = await measureAfter('bench-stored', beforePath);
    const measurementPath = dataOf(run.envelope)['measurementPath'] as string;
    const stored = JSON.parse(readFileSync(measurementPath, 'utf8')) as Record<string, unknown>;

    expect(run.code).toBe(0);
    expect(stored['pairedComparison']).toBeUndefined();
    expect(Object.keys(stored)).not.toContain('statistics');
  });
});

describe('Scenario: behavior — an invalid or mismatched --compare record is refused', () => {
  it('when the compare path does not exist, should refuse with measurement-not-found', async () => {
    // given: a frozen benchmark and a compare path that names no file
    // when:  measure runs with --compare
    // then:  it exits non-zero before writing and names the not-found code
    seedPairedProject();
    await freezeBenchmark('bench-missing');
    await measureBefore('bench-missing');

    const run = await measureAfter('bench-missing', `${root}/no-such-record.json`);

    expect(run.code).toBe(1);
    expect(run.envelope['code']).toBe('BENCHMARK_MEASUREMENT_NOT_FOUND');
  });

  it('when the compare record is an after record, should refuse with invalid-phase', async () => {
    // given: a frozen benchmark with an existing after measurement record
    // when:  measure runs with --compare pointing at that after record
    // then:  it exits non-zero and refuses the phase
    seedPairedProject();
    await freezeBenchmark('bench-phase');
    await measureBefore('bench-phase');
    const afterPath = dataOf((await measureAfter('bench-phase')).envelope)[
      'measurementPath'
    ] as string;

    const run = await measureAfter('bench-phase', afterPath);

    expect(run.code).toBe(1);
    expect(run.envelope['code']).toBe('BENCHMARK_INVALID_PHASE');
    expect(String(run.envelope['message'])).toContain("phase 'before'");
  });

  it('when the compare record belongs to another benchmark id, should refuse it', async () => {
    // given: a before record measured for a different benchmark id
    // when:  measure runs for this benchmark with --compare at the other record
    // then:  it exits non-zero with the invalid-measurement code
    seedPairedProject();
    await freezeBenchmark('bench-other');
    const otherPath = await measureBefore('bench-other');
    await freezeBenchmark('bench-target');

    const run = await measureAfter('bench-target', otherPath);

    expect(run.code).toBe(1);
    expect(run.envelope['code']).toBe('BENCHMARK_INVALID_MEASUREMENT');
    expect(String(run.envelope['message'])).toContain('bench-other');
  });

  it('when the compare record was edited after writing, should refuse the hash mismatch', async () => {
    // given: a before record whose body was edited without recomputing its hash
    // when:  measure runs with --compare at that record
    // then:  it exits non-zero with the hash-mismatch code
    seedPairedProject();
    await freezeBenchmark('bench-tampered');
    const beforePath = await measureBefore('bench-tampered');
    const record = JSON.parse(readFileSync(beforePath, 'utf8')) as Record<string, unknown>;
    const holdout = record['holdout'] as Record<string, unknown>;
    holdout['score'] = 0;
    writeFileSync(beforePath, `${JSON.stringify(record, null, 2)}\n`, 'utf8');

    const run = await measureAfter('bench-tampered', beforePath);

    expect(run.code).toBe(1);
    expect(run.envelope['code']).toBe('BENCHMARK_HASH_MISMATCH');
  });
});
