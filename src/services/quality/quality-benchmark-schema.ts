/**
 * Contract constants and field checks for P5 reproducible benchmark evidence.
 */
import { existsSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';

import { normalizePath } from '../../shared/path-utils.js';

export const BENCHMARK_VERDICTS = [
  'improvement',
  'regression',
  'inconclusive',
  'not-measured'
] as const;

export const BENCHMARK_MIN_WARMUP = 1;
export const BENCHMARK_MIN_RUNS = 10;
export const BENCHMARK_NOISE_LIMIT = 0.05;
export const BENCHMARK_PERCENT = 100;
const ENVIRONMENT_FIELDS = [
  'platform',
  'arch',
  'cpu',
  'memory',
  'node',
  'hyperfine',
  'commit',
  'date'
] as const;

export type BenchmarkRecord = Record<string, unknown>;

export class BenchmarkCheckInputError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'BenchmarkCheckInputError';
    this.code = code;
  }
}

export interface BenchmarkStats {
  readonly runs: number;
  readonly mean: number;
  readonly stddev: number;
  readonly median: number;
  readonly min: number;
  readonly max: number;
  readonly exitCode: number;
}

export interface BenchmarkCheckOutcome {
  readonly ok: boolean;
  readonly errors: readonly string[];
  readonly warnings: readonly string[];
  readonly data: {
    readonly advisory: true;
    readonly name: string | null;
    readonly verdict: string | null;
    readonly thresholdPct: number | null;
    readonly relativeChangePct: number | null;
    readonly noiseRatio: number | null;
    readonly beforeRuns: number | null;
    readonly afterRuns: number | null;
  };
}

export function isBenchmarkRecord(value: unknown): value is BenchmarkRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isBenchmarkText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

export function isBenchmarkFinite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function projectRelativeExisting(projectRoot: string, value: unknown): boolean {
  if (!isBenchmarkText(value)) return false;
  const absolute = resolve(projectRoot, value);
  const rel = normalizePath(relative(resolve(projectRoot), absolute));
  return !rel.startsWith('..') && !isAbsolute(rel) && existsSync(absolute);
}

export function checkBenchmarkHeader(record: BenchmarkRecord, errors: string[]): void {
  if (record.schemaVersion !== 1) errors.push('schemaVersion must be 1');
  if (!isBenchmarkText(record.name)) errors.push('name must be a non-empty string');
  if (!isBenchmarkText(record.question)) errors.push('question must be a non-empty string');
  if (
    typeof record.verdict !== 'string' ||
    !(BENCHMARK_VERDICTS as readonly string[]).includes(record.verdict)
  ) {
    errors.push(`verdict must be one of: ${BENCHMARK_VERDICTS.join(', ')}`);
  }
  if (!isBenchmarkFinite(record.thresholdPct) || record.thresholdPct < 0) {
    errors.push('thresholdPct must be a finite number >= 0');
  }
  if (
    !Array.isArray(record.limitations) ||
    !record.limitations.every((value) => typeof value === 'string')
  ) {
    errors.push('limitations must be an array of strings');
  }
}

export function checkBenchmarkEnvironment(record: BenchmarkRecord, errors: string[]): void {
  const env = record.environment;
  if (!isBenchmarkRecord(env)) {
    errors.push('environment must be an object');
    return;
  }
  for (const field of ENVIRONMENT_FIELDS) {
    if (!isBenchmarkText(env[field])) errors.push(`environment.${field} must be non-empty`);
  }
  if (isBenchmarkText(env.date) && Number.isNaN(Date.parse(env.date))) {
    errors.push('environment.date must be a valid date');
  }
}

export function checkBenchmarkCommands(record: BenchmarkRecord, errors: string[]): void {
  const commands = record.commands;
  if (!isBenchmarkRecord(commands)) {
    errors.push('commands must be an object');
    return;
  }
  for (const field of ['before', 'after']) {
    if (!isBenchmarkText(commands[field])) errors.push(`commands.${field} must be non-empty`);
  }
}

export function checkBenchmarkExports(
  record: BenchmarkRecord,
  projectRoot: string,
  errors: string[]
): void {
  const exportsField = record.exports;
  if (!isBenchmarkRecord(exportsField)) {
    errors.push('exports must be an object with json and markdown paths');
    return;
  }
  for (const field of ['json', 'markdown']) {
    if (!projectRelativeExisting(projectRoot, exportsField[field])) {
      errors.push(`exports.${field} must exist inside the project root`);
    }
  }
}

export function checkBenchmarkRuns(
  record: BenchmarkRecord,
  errors: string[]
): { warmup: number; count: number } | null {
  const runs = record.runs;
  if (!isBenchmarkRecord(runs)) {
    errors.push('runs must be an object');
    return null;
  }
  if (!Number.isInteger(runs.warmup) || (runs.warmup as number) < BENCHMARK_MIN_WARMUP) {
    errors.push(`runs.warmup must be an integer >= ${BENCHMARK_MIN_WARMUP}`);
  }
  if (!Number.isInteger(runs.count) || (runs.count as number) < BENCHMARK_MIN_RUNS) {
    errors.push(`runs.count must be an integer >= ${BENCHMARK_MIN_RUNS}`);
  }
  if (!Number.isInteger(runs.warmup) || !Number.isInteger(runs.count)) return null;
  return { warmup: runs.warmup as number, count: runs.count as number };
}

export function checkBenchmarkOutliers(record: BenchmarkRecord, errors: string[]): void {
  const outliers = record.outliers;
  if (!isBenchmarkRecord(outliers)) {
    errors.push('outliers must be an object with before and after counts');
    return;
  }
  for (const field of ['before', 'after']) {
    if (!Number.isInteger(outliers[field]) || (outliers[field] as number) < 0) {
      errors.push(`outliers.${field} must be a non-negative integer`);
    }
  }
}
