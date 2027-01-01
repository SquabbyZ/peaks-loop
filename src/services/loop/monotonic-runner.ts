/**
 * peaks-loop v3.0.0 — Slice C.2
 *
 * Runtime for the `monotonic-improvement` evaluator. Walks the prior
 * cycle's score rows (per evaluator), invokes each evaluator against
 * the current rid + project, then compares adjacent cycles.
 *
 *  - current cycle score rows are appended to the per-session jsonl
 *    store at `.peaks/_runtime/<sid>/metrics/slices.jsonl` with the
 *    tag `{"kind":"monotonic-cycle","rid":"<rid>","cycle":N,"scores":[...]}`.
 *  - previous cycle rows are read from the same jsonl store (last
 *    matching tag, O(1) tail scan). When no jsonl record exists, the
 *    reader falls back to the legacy `.peaks/_sub_agents/<sid>/shared/`
 *    dir (still reads cycle-N.json) for cross-batch/session signal.
 *  - missing previous cycle → skip (not abort).
 *
 * Karpathy §2 Simplicity First: reuse `appendMetricLine` +
 * `readMetricLines` from `observability/jsonl-store.ts`. One append per
 * cycle replaces N cycle-N.json files; tail scan replaces readdirSync +
 * regex.
 *
 * File budget: ≤ 800 lines (Karpathy §2).
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  checkMonotonicImprovement,
  DEFAULT_MONOTONIC_THRESHOLD,
  type MonotonicCycle,
  type MonotonicScoreRow
} from './monotonic-guard.js';
import { readMetricLines } from '../observability/jsonl-store.js';
import { getSessionDir } from '../session/getSessionDir.js';
import { emitMonotonicReport } from './loop-observability.js';
import { findProjectRoot } from '../config/config-safety.js';
import { collectRunnerRows, persistCycleLine } from './monotonic-runner-exec.js';
import {
  classifyFsError,
  MONOTONIC_CYCLE_KIND,
  type LoadResult,
  type RunMonotonicOptions,
  type RunMonotonicResult
} from './monotonic-runner-types.js';

const WARN_FALLBACK_SCORE = 0.5;

export type {
  RunMonotonicOptions,
  RunMonotonicResult,
  WalkedKind
} from './monotonic-runner-types.js';

/** Resolve the slice dir — kept for API/BC (run-driver.ts uses it to
 *  derive `cyclesDir`). The monotonic-runner writer no longer writes
 *  here; the jsonl-store is the new persistence layer. */
export function sliceDir(projectRoot: string, sid: string, rid: string): string {
  return join(getSessionDir(projectRoot, sid), 'loop', rid);
}

/** Load the most recent prior cycle for `(sid, rid)` from the
 *  per-session jsonl store (tail scan, O(N) where N = total jsonl
 *  lines, ~50-100 for a 24h run). Falls back to the legacy
 *  `.peaks/_sub_agents/<sid>/shared/` dir for cross-session signal.
 *  Returns `null` on any read error. */
export function loadPreviousCycle(
  projectRoot: string,
  sid: string,
  rid: string
): MonotonicCycle | null {
  return (
    loadMostRecentCycleFromJsonl(projectRoot, sid, rid) ??
    loadMostRecentCycleFromSubAgents(projectRoot, sid, rid)
  );
}

/** Scan the jsonl-store from tail backwards for the most recent
 *  `monotonic-cycle` line matching `rid`. Returns `null` when no
 *  matching line exists or any line is malformed. */
function loadMostRecentCycleFromJsonl(
  projectRoot: string,
  sid: string,
  rid: string
): MonotonicCycle | null {
  const lines = readMetricLines(projectRoot, sid);
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i] ?? '';
    const parsed = parseCycleLine(line, rid);
    if (parsed !== null) return parsed;
  }
  return null;
}

function parseCycleLine(raw: string, rid: string): MonotonicCycle | null {
  let obj: Record<string, unknown>;
  try {
    const v: unknown = JSON.parse(raw);
    if (v === null || typeof v !== 'object') return null;
    obj = v as Record<string, unknown>;
  } catch (error: unknown) {
    void error; // Non-JSON cycle line: ignore it.
    return null;
  }
  if (obj['kind'] !== MONOTONIC_CYCLE_KIND) return null;
  if (typeof obj['rid'] !== 'string' || obj['rid'] !== rid) return null;
  const cycle = typeof obj['cycle'] === 'number' ? obj['cycle'] : 0;
  const scores = parseScoreRows(obj['scores']);
  return { cycle, scores };
}

function fallbackScore(gate: 'pass' | 'warn' | 'block'): number {
  if (gate === 'pass') return 1.0;
  if (gate === 'warn') return WARN_FALLBACK_SCORE;
  return 0.0;
}

function parseScoreRow(s: unknown): MonotonicScoreRow | null {
  if (s === null || typeof s !== 'object') return null;
  const r = s as Record<string, unknown>;
  if (typeof r['evaluator'] !== 'string') return null;
  const gate = r['gateAction'];
  if (gate !== 'pass' && gate !== 'warn' && gate !== 'block') return null;
  const observedAt =
    typeof r['observedAt'] === 'string' ? r['observedAt'] : new Date(0).toISOString();
  return {
    evaluator: r['evaluator'],
    score: typeof r['score'] === 'number' ? r['score'] : fallbackScore(gate),
    gateAction: gate,
    degraded: r['degraded'] === true,
    observedAt
  };
}

function parseScoreRows(raw: unknown): MonotonicScoreRow[] {
  if (!Array.isArray(raw)) return [];
  const out: MonotonicScoreRow[] = [];
  for (const s of raw) {
    const row = parseScoreRow(s);
    if (row !== null) out.push(row);
  }
  return out;
}

/** Legacy fallback: read the most recent `cycle-N.json` from the
 *  `.peaks/_sub_agents/<sid>/shared/` dir (cross-session signal).
 *  Kept verbatim so existing cross-batch signals remain readable. */
function loadMostRecentCycleFromSubAgents(
  projectRoot: string,
  sid: string,
  rid: string
): MonotonicCycle | null {
  const dir = join(projectRoot, '.peaks', '_sub_agents', sid, 'shared');
  return loadMostRecentCycleFromDir(dir, rid);
}

function loadMostRecentCycleFromDir(dir: string, rid: string): MonotonicCycle | null {
  if (!existsSync(dir)) return null;
  const readdir: LoadResult<string[]> = (() => {
    try {
      return { ok: true, value: readdirSync(dir) };
    } catch (err) {
      return { ok: false, reason: classifyFsError(err) };
    }
  })();
  if (!readdir.ok) return null;
  const entries = readdir.value;
  let bestCycle: number | null = null;
  for (const entry of entries) {
    const m = entry.match(/^cycle-(\d+)\.json$/);
    if (m === null) continue;
    const n = parseInt(m[1] ?? '0', 10);
    if (bestCycle === null || n > bestCycle) bestCycle = n;
  }
  if (bestCycle === null) return null;
  const target = join(dir, `cycle-${bestCycle}.json`);
  const readFile: LoadResult<string> = (() => {
    try {
      return { ok: true, value: readFileSync(target, 'utf8') };
    } catch (err) {
      return { ok: false, reason: classifyFsError(err) };
    }
  })();
  if (!readFile.ok) return null;
  const parsed = parseLegacyCycleFile(readFile.value, bestCycle);
  // `rid` param retained for BC with the legacy dir shape (legacy
  // files are shared across rids); include it in the parsed object so
  // future cross-rid reads stay consistent.
  void rid;
  return parsed;
}

function parseLegacyCycleFile(raw: string, fallbackCycle: number): MonotonicCycle | null {
  const parse: LoadResult<unknown> = (() => {
    try {
      return { ok: true, value: JSON.parse(raw) };
    } catch {
      return { ok: false, reason: 'PARSE_ERROR' };
    }
  })();
  if (!parse.ok) return null;
  const parsed = parse.value;
  if (parsed === null || typeof parsed !== 'object') return null;
  const obj = parsed as Record<string, unknown>;
  const scores = parseScoreRows(obj['scores']);
  return { cycle: typeof obj['cycle'] === 'number' ? obj['cycle'] : fallbackCycle, scores };
}

/** Determine the next cycle index — reads the most recent jsonl
 *  cycle line's `cycle` field + 1 (or `1` when none exist). `rid`
 *  retained for API compatibility — the jsonl-store is per-session,
 *  but the line tag carries `rid` so the reader filters to this rid.
 */
export function nextCycleIndex(projectRoot: string, sid: string, rid: string): number {
  const prev = loadPreviousCycle(projectRoot, sid, rid);
  if (prev === null) return 1;
  return prev.cycle + 1;
}

/** Run the guard end-to-end: walk the 4 evaluators, persist the
 *  current cycle to the jsonl store, compare against the prior cycle,
 *  return a structured report. */
export function runMonotonicCheck(options: RunMonotonicOptions): RunMonotonicResult {
  const threshold = options.threshold ?? DEFAULT_MONOTONIC_THRESHOLD;
  const cycle = options.cycle ?? nextCycleIndex(options.projectRoot, options.sid, options.rid);

  const rows = collectRunnerRows(options);

  const currentCycle: MonotonicCycle = { cycle, scores: rows };
  const previousCycle = loadPreviousCycle(options.projectRoot, options.sid, options.rid);
  const report = checkMonotonicImprovement(previousCycle, currentCycle, { threshold });
  // The guard is pure and holds no session binding, so its caller emits, one
  // line after the verdict exists.
  emitMonotonicReport(options.projectRoot, options.sid, report);

  const persisted = persistCycleLine(options, cycle, rows);
  const envelopeWarns: string[] = persisted.warning !== null ? [persisted.warning] : [];

  return {
    projectRoot: options.projectRoot,
    sid: options.sid,
    rid: options.rid,
    currentCycle: cycle,
    previousCycle: previousCycle === null ? null : previousCycle.cycle,
    persistedAt: persisted.persistedAt,
    rows,
    report,
    ...(envelopeWarns.length > 0 ? { warnings: envelopeWarns } : {})
  };
}

/** Helper for tests + CLI — resolve project root + sid consistently. */
export function resolveMonotonicContext(opts: { project?: string; session: string; rid: string }): {
  projectRoot: string;
  sid: string;
  rid: string;
} {
  const projectRoot = opts.project ?? findProjectRoot(process.cwd()) ?? process.cwd();
  return { projectRoot, sid: opts.session, rid: opts.rid };
}
