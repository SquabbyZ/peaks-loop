import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { MonotonicCycle, MonotonicScoreRow } from './monotonic-guard.js';
import { sliceDir } from './monotonic-runner.js';

/** Local discriminated result for cycle-persistence IO. Internal callers coalesce
 *  `ok: false` to `null` at the public boundary so `persistCycleRecord` keeps its
 *  `string | null` return shape (BC). */
type LoadResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly reason: 'NOT_FOUND' | 'IO_ERROR' | 'PARSE_ERROR' };

const DEFAULT_WARN_SCORE = 0.5;
const PASS_SCORE = 1.0;
const BLOCK_SCORE = 0.0;

export interface RunCycleContext {
  readonly projectRoot: string;
  readonly sid: string;
  readonly rid: string;
}

function classifyFsError(err: unknown): 'NOT_FOUND' | 'IO_ERROR' {
  const code = (err as { code?: string } | null)?.code;
  if (code === 'ENOENT') return 'NOT_FOUND';
  return 'IO_ERROR';
}

/** Compose the cycle dir used for the writer (kept distinct from the
 *  slice dir so we can co-locate the per-cycle summary without
 *  overloading the monotonic-runner writer's `cycle-N.json`). */
export function cyclesDir(projectRoot: string, sid: string, rid: string): string {
  return join(sliceDir(projectRoot, sid, rid), 'cycles');
}

/** Persist a single cycle's score row to the cycles dir as
 *  `cycle-<N>.json`. Returns the persisted path on success. */
export function persistCycleRecord(
  ctx: RunCycleContext,
  cycle: number,
  rows: readonly MonotonicScoreRow[]
): string | null {
  const dir = cyclesDir(ctx.projectRoot, ctx.sid, ctx.rid);
  const mkdir: LoadResult<void> = (() => {
    try {
      mkdirSync(dir, { recursive: true });
      return { ok: true, value: undefined };
    } catch (err) {
      return { ok: false, reason: classifyFsError(err) };
    }
  })();
  if (!mkdir.ok) return null;
  const path = join(dir, `cycle-${cycle}.json`);
  const payload = JSON.stringify({
    cycle,
    rid: ctx.rid,
    sid: ctx.sid,
    persistedAt: new Date().toISOString(),
    scores: rows
  });
  const writeFile: LoadResult<void> = (() => {
    try {
      writeFileSync(path, payload, 'utf8');
      return { ok: true, value: undefined };
    } catch (err) {
      return { ok: false, reason: classifyFsError(err) };
    }
  })();
  return writeFile.ok ? path : null;
}

/** Load the cycle-N.json row persisted by the previous run-driver
 *  invocation. Returns `null` when the file is missing. Used to
 *  compute `previousCycle` without re-reading the slice dir's
 *  `cycle-N.json` (the slice dir uses `cycle-N.json` for the
 *  monotonic-runner's prior cycle; the run-driver's own prior cycle
 *  is the *same* number — we read the matching row from the cycles
 *  subdir to keep the two writers isolated). */
export function loadCycleAt(
  projectRoot: string,
  sid: string,
  rid: string,
  n: number
): MonotonicCycle | null {
  if (n < 1) return null;
  const path = join(cyclesDir(projectRoot, sid, rid), `cycle-${n}.json`);
  if (!existsSync(path)) {
    // Fallback: read the slice-dir cycle-N.json (legacy monotonic-runner writes)
    const legacy = join(sliceDir(projectRoot, sid, rid), `cycle-${n}.json`);
    if (!existsSync(legacy)) return null;
    return parseCycleFromPath(legacy, n);
  }
  return parseCycleFromPath(path, n);
}

function scoreForGate(gate: 'pass' | 'warn' | 'block', raw: unknown): number {
  if (typeof raw === 'number') return raw;
  if (gate === 'pass') return PASS_SCORE;
  if (gate === 'warn') return DEFAULT_WARN_SCORE;
  return BLOCK_SCORE;
}

function parseScoreRow(value: unknown): MonotonicScoreRow | null {
  if (value === null || typeof value !== 'object') return null;
  const r = value as Record<string, unknown>;
  if (typeof r['evaluator'] !== 'string') return null;
  const gate = r['gateAction'];
  if (gate !== 'pass' && gate !== 'warn' && gate !== 'block') return null;
  const observedAt =
    typeof r['observedAt'] === 'string' ? r['observedAt'] : new Date(0).toISOString();
  return {
    evaluator: r['evaluator'],
    score: scoreForGate(gate, r['score']),
    gateAction: gate,
    degraded: r['degraded'] === true,
    observedAt
  };
}

function parseScoreRows(scores: readonly unknown[]): MonotonicScoreRow[] {
  const rows: MonotonicScoreRow[] = [];
  for (const score of scores) {
    const row = parseScoreRow(score);
    if (row !== null) rows.push(row);
  }
  return rows;
}

function parseCycleFromPath(path: string, fallbackCycle: number): MonotonicCycle | null {
  const readFile: LoadResult<string> = (() => {
    try {
      return { ok: true, value: readFileSync(path, 'utf8') };
    } catch (err) {
      return { ok: false, reason: classifyFsError(err) };
    }
  })();
  if (!readFile.ok) return null;
  const parse: LoadResult<unknown> = (() => {
    try {
      return { ok: true, value: JSON.parse(readFile.value) };
    } catch {
      return { ok: false, reason: 'PARSE_ERROR' };
    }
  })();
  if (!parse.ok) return null;
  const parsed = parse.value;
  if (parsed === null || typeof parsed !== 'object') return null;
  const obj = parsed as Record<string, unknown>;
  const scores = Array.isArray(obj['scores']) ? obj['scores'] : [];
  const rows = parseScoreRows(scores);
  return { cycle: typeof obj['cycle'] === 'number' ? obj['cycle'] : fallbackCycle, scores: rows };
}
