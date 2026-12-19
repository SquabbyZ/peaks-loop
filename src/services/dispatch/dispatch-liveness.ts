/**
 * Read-time liveness judge for one dispatch record.
 *
 * WHY THIS EXISTS. A dispatch record's `status` is a CLAIM written by the
 * dispatcher, not a liveness fact. The statusline, the active-dispatch index and
 * the finalize sweep all trusted it, so a `running` record whose process was
 * long gone still rendered as an active sub-agent. Nothing combined status +
 * heartbeat age + (detached) pid into a verdict at read time.
 *
 * This module is that verdict. It is pure: the only I/O is the separate,
 * explicit {@link readDetachedPidSignal} resolver, and `process.kill(pid, 0)` is
 * injected so every test drives a clock and a probe it controls.
 *
 * Contract:
 *   judgeDispatchLiveness(record, now, options) → {
 *     state: 'terminal' | 'never-started' | 'live' | 'quiet' | 'unknown',
 *     ageMs, lastBeatAgoMs, reason
 *   }
 *
 *   - terminal  — the record already reached a terminal status (or carries a
 *                 `completedAt`). `outcome` is NOT consulted on its own: the
 *                 writer seeds every fresh record with `outcome: 'no-execution'`,
 *                 so reading outcome as terminal would mark a live queued
 *                 dispatch dead.
 *   - never-started — a `queued` record past the startup budget. The startup
 *                 evaluator is reused, not copied, so both surfaces agree.
 *   - live      — a `queued` record still inside its startup budget, or a
 *                 `running`/`finalizing` record whose last beat (or `createdAt`
 *                 when there is no beat) is within the quiet threshold. A
 *                 detached child whose pid is alive is live on the pid alone.
 *   - quiet     — a candidate-dead signal, NOT an automatic failure: the
 *                 heartbeat is older than the quiet threshold, the detached pid
 *                 is gone/missing, or a supplied observed-agent list does not
 *                 name this dispatch.
 *   - unknown   — the freshness signal cannot be read. Never `live`.
 */

import type { DispatchRecord, DispatchRecordStatus } from './dispatch-record-types.js';
import { DEFAULT_STARTUP_BUDGET_MS, evaluateStartupTimeout } from './startup-timeout.js';

export { readDetachedPidSignal, type DetachedPidSignal } from './dispatch-detached-pid.js';

/**
 * How long a `running`/`finalizing` record may go without a beat before it is a
 * quiet candidate. Matches `DEFAULT_STALE_THRESHOLD_MS` in
 * `src/services/code/batch-heartbeat-poller.ts`; a test pins the two equal so
 * the numbers cannot drift apart silently.
 */
const MS_PER_SECOND = 1_000;
const SECONDS_PER_MINUTE = 60;
const QUIET_AFTER_MINUTES = 5;

export const DEFAULT_QUIET_AFTER_MS = QUIET_AFTER_MINUTES * SECONDS_PER_MINUTE * MS_PER_SECOND;

export type LivenessState = 'terminal' | 'never-started' | 'live' | 'quiet' | 'unknown';

export interface DispatchLivenessVerdict {
  readonly state: LivenessState;
  readonly ageMs: number;
  readonly lastBeatAgoMs: number | null;
  readonly reason: string;
}

export interface DispatchLivenessOptions {
  /** Override the 5-minute quiet threshold. */
  readonly quietAfterMs?: number;
  /**
   * A `ListAgents`-shaped list supplied by the runtime adapter. `null`,
   * `undefined` or an EMPTY array means "no observation available" and every
   * record keeps its own verdict. When a non-empty list IS supplied, a
   * `running`/`finalizing` record it does not mention is `quiet`
   * (`not-observed`) even though its record says running.
   */
  readonly observedAgents?: readonly unknown[] | null;
  /**
   * Detached child pid resolved by {@link readDetachedPidSignal}.
   * `undefined` = not probed; `null` = detached but no pid on disk.
   */
  readonly detachedPid?: number | null;
  /** True when the detached status/pid files exist but cannot be parsed. */
  readonly detachedPidUnreadable?: boolean;
  /** Injectable existence probe; defaults to {@link isProcessAlive}. */
  readonly isProcessAlive?: (pid: number) => boolean;
}

const TERMINAL_STATUSES: ReadonlySet<DispatchRecordStatus> = new Set([
  'done',
  'failed',
  'cancelled',
  'no-execution',
  'stale',
  'never-started',
  'unreadable'
]);

function positiveOr(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback;
}

function parseTime(iso: string | null): number | null {
  if (iso === null) return null;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? null : ms;
}

/**
 * Cross-platform existence probe. Duplicated locally on purpose: importing the
 * web daemon-registry can pull `node:http` into the read-only proof, and this is
 * four lines.
 */
function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

interface LastBeat {
  readonly ms: number | null;
  readonly unreadable: boolean;
}

function parseLastBeat(record: DispatchRecord): LastBeat {
  if (record.lastBeatAt === null) return { ms: null, unreadable: false };
  const ms = parseTime(record.lastBeatAt);
  return ms === null ? { ms: null, unreadable: true } : { ms, unreadable: false };
}

function beatAgoOf(lastBeat: LastBeat, nowMs: number): number | null {
  return lastBeat.ms === null ? null : Math.max(0, nowMs - lastBeat.ms);
}

function verdict(
  state: LivenessState,
  ageMs: number,
  lastBeatAgoMs: number | null,
  reason: string
): DispatchLivenessVerdict {
  return { state, ageMs, lastBeatAgoMs, reason };
}

/** The one entry point. Pure apart from the injected/inbound values. */
export function judgeDispatchLiveness(
  record: DispatchRecord,
  now: Date = new Date(),
  options: DispatchLivenessOptions = {}
): DispatchLivenessVerdict {
  const nowMs = now.getTime();
  const createdAtMs = parseTime(record.createdAt);
  const ageMs = createdAtMs === null ? 0 : Math.max(0, nowMs - createdAtMs);
  const lastBeat = parseLastBeat(record);
  const beatAgo = beatAgoOf(lastBeat, nowMs);

  if (TERMINAL_STATUSES.has(record.status) || record.completedAt !== null) {
    const base = `record is terminal (${record.status})`;
    const violation = record.borderViolations?.[0];
    return verdict(
      'terminal',
      ageMs,
      beatAgo,
      violation !== undefined ? `${base}; border violation: ${violation.message}` : base
    );
  }
  if (createdAtMs === null || lastBeat.unreadable) {
    return verdict('unknown', ageMs, null, 'freshness timestamp is unparseable');
  }
  if (record.status === 'queued') {
    return judgeQueued(record, now, { ageMs, beatAgo });
  }
  if (record.status === 'running' || record.status === 'finalizing') {
    return judgeActive(record, options, ageMs, beatAgo);
  }
  return verdict('unknown', ageMs, beatAgo, `unexpected status (${record.status})`);
}

interface Timing {
  readonly ageMs: number;
  readonly beatAgo: number | null;
}

function judgeQueued(record: DispatchRecord, now: Date, timing: Timing): DispatchLivenessVerdict {
  const { ageMs, beatAgo } = timing;
  const budgetMs = DEFAULT_STARTUP_BUDGET_MS;
  const evaluated = evaluateStartupTimeout(record, () => now, { budgetMs });
  if (evaluated.outcome === 'never-started') {
    return verdict('never-started', ageMs, beatAgo, evaluated.reason);
  }
  if (evaluated.outcome === 'unreadable') {
    return verdict('unknown', ageMs, beatAgo, evaluated.reason);
  }
  return verdict('live', ageMs, beatAgo, `queued within ${budgetMs}ms startup budget`);
}

function judgeActive(
  record: DispatchRecord,
  options: DispatchLivenessOptions,
  ageMs: number,
  beatAgo: number | null
): DispatchLivenessVerdict {
  const detached = detachedVerdict(record, options, ageMs, beatAgo);
  if (detached !== null) return detached;
  if (notObserved(record.requestId, options.observedAgents)) {
    return verdict('quiet', ageMs, beatAgo, 'not-observed in the supplied agent list');
  }
  const quietAfterMs = positiveOr(options.quietAfterMs, DEFAULT_QUIET_AFTER_MS);
  const signal = beatAgo ?? ageMs;
  if (signal <= quietAfterMs) {
    return verdict(
      'live',
      ageMs,
      beatAgo,
      `last activity ${signal}ms ago is within ${quietAfterMs}ms`
    );
  }
  return verdict(
    'quiet',
    ageMs,
    beatAgo,
    `no heartbeat for ${signal}ms (quiet after ${quietAfterMs}ms)`
  );
}

/**
 * A live detached pid outranks the heartbeat: it is a physical fact, while the
 * heartbeat is a claim. A gone pid is a quiet candidate, not a failure.
 */
function detachedVerdict(
  record: DispatchRecord,
  options: DispatchLivenessOptions,
  ageMs: number,
  beatAgo: number | null
): DispatchLivenessVerdict | null {
  if (record.mode !== 'detached' || options.detachedPid === undefined) return null;
  if (options.detachedPid === null) {
    // A missing pid is not proof of death — the vendor's status.json or pid file
    // may simply be absent — so fall through to the heartbeat/startup judgment.
    // Only an unreadable signal stays unknown.
    return options.detachedPidUnreadable === true
      ? verdict('unknown', ageMs, beatAgo, 'detached pid signal is unreadable')
      : null;
  }
  const probe = options.isProcessAlive ?? isProcessAlive;
  return probe(options.detachedPid)
    ? verdict('live', ageMs, beatAgo, `detached pid ${options.detachedPid} is alive`)
    : verdict('quiet', ageMs, beatAgo, `pid-gone (detached pid ${options.detachedPid})`);
}

function stringifyObserved(entry: unknown): string {
  if (typeof entry === 'string') return entry;
  try {
    return JSON.stringify(entry) ?? String(entry);
  } catch {
    return String(entry);
  }
}

function notObserved(
  requestId: string,
  observedAgents: readonly unknown[] | null | undefined
): boolean {
  // An empty list means "no observation available", not "zero agents". The
  // caller has nothing to reconcile against, so the record's own verdict stands.
  if (observedAgents === null || observedAgents === undefined || observedAgents.length === 0) {
    return false;
  }
  const needle = requestId.toLowerCase();
  if (needle.length === 0) return true;
  return !observedAgents.some((entry) => stringifyObserved(entry).toLowerCase().includes(needle));
}
