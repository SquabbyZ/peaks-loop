/**
 * Deterministic validator entry for P5 reproducible benchmark evidence.
 * Advisory only: it never runs a benchmark or replaces the quality gate.
 */
import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';

import { normalizePath } from '../../shared/path-utils.js';
import { evaluateBenchmarkDocument } from './quality-benchmark-evaluate.js';
import {
  BENCHMARK_VERDICTS,
  BenchmarkCheckInputError,
  type BenchmarkCheckOutcome,
  type BenchmarkStats
} from './quality-benchmark-schema.js';

export { BENCHMARK_VERDICTS, BenchmarkCheckInputError };
export type { BenchmarkCheckOutcome, BenchmarkStats };

function readDocument(projectRoot: string, inputPath: string): unknown {
  const absolute = resolve(projectRoot, inputPath);
  const rel = normalizePath(relative(resolve(projectRoot), absolute));
  if (rel.startsWith('..') || isAbsolute(rel)) {
    throw new BenchmarkCheckInputError(
      'QUALITY_BENCH_INPUT_OUTSIDE',
      '--input must stay under the project root'
    );
  }
  if (!existsSync(absolute)) {
    throw new BenchmarkCheckInputError(
      'QUALITY_BENCH_INPUT_MISSING',
      `benchmark evidence not found: ${rel}`
    );
  }
  try {
    return JSON.parse(readFileSync(absolute, 'utf8')) as unknown;
  } catch (error) {
    throw new BenchmarkCheckInputError(
      'QUALITY_BENCH_INPUT_INVALID',
      `benchmark evidence is not valid JSON: ${error instanceof Error ? error.message : String(error)}`
    );
  }
}

/** Validate benchmark evidence JSON in `inputPath` against the P5 contract. */
export function runBenchmarkCheck(input: {
  readonly projectRoot: string;
  readonly inputPath: string;
}): BenchmarkCheckOutcome {
  const projectRoot = resolve(input.projectRoot);
  return evaluateBenchmarkDocument(readDocument(projectRoot, input.inputPath), projectRoot);
}
