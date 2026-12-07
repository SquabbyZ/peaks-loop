/**
 * peaks-loop v3.0.0 — Slice C.1
 *
 * Monotonic-improvement guard for the loop runtime. Compares adjacent
 * cycles' per-evaluator scores (rescaled gateAction → 0..1) and
 * returns a structured envelope indicating:
 *
 *   - status: 'pass' | 'warn' | 'block' | 'skip'
 *   - regressions: per-evaluator score deltas where current < previous
 *   - reason: human-readable summary
 *
 * Karpathy §2 Simplicity First: pure function, no IO, no new deps.
 *
 * File budget: ≤ 800 lines (Karpathy §2).
 */

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import type { MonotonicCycle, MonotonicScoreRow } from './monotonic-guard-types.js';
import { gateActionToScore } from './monotonic-guard-score.js';

export type {
  CheckMonotonicOptions,
  MonotonicCycle,
  MonotonicRegression,
  MonotonicReport,
  MonotonicScoreRow
} from './monotonic-guard-types.js';
export { DEFAULT_MONOTONIC_THRESHOLD, toScoreRow } from './monotonic-guard-score.js';
export { checkMonotonicImprovement } from './monotonic-guard-check.js';

/** Local discriminated result for cross-session IO. Callers coalesce
 *  `ok: false` to `null` at the boundary so the public
 *  `loadCrossSessionSignal` signature stays `MonotonicCycle | null`
 *  (BC — `monotonic-guard.test.ts` asserts on `null` literally). */
type LoadResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly reason: 'NOT_FOUND' | 'IO_ERROR' | 'PARSE_ERROR' };

function classifyFsError(err: unknown): 'NOT_FOUND' | 'IO_ERROR' {
  const code = (err as { code?: string } | null)?.code;
  if (code === 'ENOENT') return 'NOT_FOUND';
  return 'IO_ERROR';
}

/** Parse one persisted score row, or null when its shape is unusable. */
function parseCrossSessionScoreRow(s: unknown): MonotonicScoreRow | null {
  if (s === null || typeof s !== 'object') return null;
  const r = s as Record<string, unknown>;
  if (typeof r['evaluator'] !== 'string') return null;
  const gate = r['gateAction'];
  if (gate !== 'pass' && gate !== 'warn' && gate !== 'block') return null;
  const observedAt =
    typeof r['observedAt'] === 'string' ? r['observedAt'] : new Date(0).toISOString();
  const degraded = r['degraded'] === true;
  return {
    evaluator: r['evaluator'],
    score: typeof r['score'] === 'number' ? r['score'] : gateActionToScore(gate, degraded),
    gateAction: gate,
    degraded,
    observedAt
  };
}

/** Parse a persisted `cycle-<n>.json` payload into a cycle, or null. */
function parseCrossSessionCycle(parsed: unknown, fallbackCycle: number): MonotonicCycle | null {
  if (parsed === null || typeof parsed !== 'object') return null;
  const obj = parsed as Record<string, unknown>;
  const cycleNo = typeof obj['cycle'] === 'number' ? obj['cycle'] : fallbackCycle;
  const scoresRaw = Array.isArray(obj['scores']) ? obj['scores'] : [];
  const scores: MonotonicScoreRow[] = [];
  for (const s of scoresRaw) {
    const row = parseCrossSessionScoreRow(s);
    if (row !== null) scores.push(row);
  }
  return { cycle: cycleNo, scores };
}

/** Read `.peaks/_sub_agents/<sid>/shared/` cross-session signal — on
 *  any IO error, return `null` so the guard never crashes on missing
 *  cross-batch signal (per Slice C (b) case "跨 session 读
 *  .peaks/_sub_agents/<sid>/shared/ 跨批 signal → 不 crash").
 *  Pure helper; only present for the cross-session case. */
export function loadCrossSessionSignal(projectRoot: string, sid: string): MonotonicCycle | null {
  const sharedDir = join(projectRoot, '.peaks', '_sub_agents', sid, 'shared');
  const readdir: LoadResult<string[]> = (() => {
    try {
      return { ok: true, value: readdirSync(sharedDir) };
    } catch (err) {
      return { ok: false, reason: classifyFsError(err) };
    }
  })();
  if (!readdir.ok) return null; // missing dir or permission denied — both are no-ops.
  const entries = readdir.value;
  // Pick the highest cycle number from the filenames; tolerate garbage.
  let best: number | null = null;
  for (const entry of entries) {
    const m = entry.match(/^cycle-(\d+)\.json$/);
    if (m === null) continue;
    const cycle = parseInt(m[1] ?? '0', 10);
    if (best === null || cycle > best) best = cycle;
  }
  if (best === null) return null;
  const target = join(sharedDir, `cycle-${best}.json`);
  const readFile: LoadResult<string> = (() => {
    try {
      return { ok: true, value: readFileSync(target, 'utf8') };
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
  return parseCrossSessionCycle(parse.value, best);
}
