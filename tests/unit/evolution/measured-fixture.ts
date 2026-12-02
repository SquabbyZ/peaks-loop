// tests/unit/evolution/measured-fixture.ts
//
// Shared setup for the measured-ratchet suite: a real temp project holding a
// frozen benchmark and its measurement records, plus the in-process CLI
// runner. Not a test file, so the unit config does not collect it.

import { join } from 'node:path';

import { createProgram } from '~/src/cli/program';
import { freezeBenchmark } from '~/src/services/observability/benchmark-artifact.js';
import { measureBenchmark } from '~/src/services/observability/benchmark-measurement.js';
import { makeCapturedIo } from '../_setup/io.js';
import { makeRoot, seedStream } from '../observability/first-pass-fixture.js';
import { benchmarkStream } from '../observability/benchmark-fixture.js';

export const NOV_FROM = '2026-11-01T00:00:00.000Z';
export const NOV_TO = '2026-11-30T23:59:59.000Z';
export const DEC_FROM = '2026-12-01T00:00:00.000Z';
export const DEC_TO = '2026-12-31T23:59:59.000Z';
export const DEC_START_MS = Date.UTC(2026, 11, 1);
export const NOV_START_MS = Date.UTC(2026, 10, 1);

export const DEFAULT_BENCHMARK_ID = 'bench-evo';

export type MeasurementSetup = {
  readonly root: string;
  readonly benchmarkId: string;
  readonly beforeScore: number;
  readonly afterScore: number;
  readonly afterPath: string;
  readonly beforePath: string;
  readonly benchmarkPath: string;
  readonly benchmarkHash: string;
};

export type MeasurementOptions = {
  readonly benchmarkId?: string;
  readonly beforeCount?: number;
  readonly beforeFailing?: readonly number[];
  readonly afterCount?: number;
  readonly afterFailing?: readonly number[];
};

/**
 * Freeze a benchmark, then measure one before and one after window. The same
 * events are seeded into the project's metrics stream, so the propose and
 * evaluate paths can re-derive each record from disk exactly as production
 * does.
 */
export function setupMeasurement(options: MeasurementOptions = {}): MeasurementSetup {
  const root = makeRoot();
  const benchmarkId = options.benchmarkId ?? DEFAULT_BENCHMARK_ID;
  const beforeStream = benchmarkStream({
    count: options.beforeCount ?? 50,
    failing: options.beforeFailing ?? [],
    startMs: NOV_START_MS
  });
  const afterStream = benchmarkStream({
    count: options.afterCount ?? 50,
    failing: options.afterFailing ?? [],
    startMs: DEC_START_MS
  });
  seedStream(root, [...beforeStream.events, ...afterStream.events]);
  const frozen = freezeBenchmark(root, {
    id: benchmarkId,
    from: NOV_FROM,
    to: NOV_TO,
    streams: [beforeStream]
  });
  const before = measureBenchmark(root, {
    benchmarkId,
    phase: 'before',
    from: NOV_FROM,
    to: NOV_TO,
    streams: [beforeStream]
  });
  const after = measureBenchmark(root, {
    benchmarkId,
    phase: 'after',
    from: DEC_FROM,
    to: DEC_TO,
    streams: [afterStream]
  });
  return {
    root,
    benchmarkId,
    beforeScore: frozen.artifact.baseline.score,
    afterScore: after.measurement.evaluation.score,
    afterPath: after.measurementPath,
    beforePath: before.measurementPath,
    benchmarkPath: frozen.artifactPath,
    benchmarkHash: frozen.artifact.contentHash
  };
}

export type CliRun = {
  readonly envelope: Record<string, unknown>;
  readonly code: number;
};

/** Drive the real commander tree in-process, always with --project/--json. */
export async function runEvolution(args: readonly string[], root: string): Promise<CliRun> {
  const { io, captured } = makeCapturedIo();
  const program = createProgram(io);
  program.exitOverride();
  await program.parseAsync(['node', 'peaks', 'evolution', ...args, '--project', root, '--json']);
  return {
    envelope: JSON.parse(captured.text()) as Record<string, unknown>,
    code: Number(process.exitCode ?? 0)
  };
}

export function dataOf(envelope: Record<string, unknown>): Record<string, unknown> {
  return (envelope['data'] ?? {}) as Record<string, unknown>;
}

export function proposalOf(envelope: Record<string, unknown>): Record<string, unknown> {
  return (dataOf(envelope)['proposal'] ?? {}) as Record<string, unknown>;
}

/** The state DB path the evolution commands open for a project root. */
export function stateDbPath(root: string): string {
  return join(root, '.peaks', 'state.db');
}
