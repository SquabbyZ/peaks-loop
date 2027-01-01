// src/services/compact-history/compact-history-service.ts
//
// reader for the .peaks/_runtime/<sessionId>/compact-history.jsonl
// file that auto-compact-orchestrator now appends to on every
// dispatch. The CLI surface `peaks compact history` and the
// statusline indicator both consume this service.
//
// The file is one JSON event per line. Malformed lines are
// surfaced as { kind: 'parse-error', line, raw } records so the
// caller (CLI / statusline) can warn without aborting the whole
// read.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { normalizeAutoCompactMode } from '../code/auto-compact-modes.js';

export interface CompactHistoryEvent {
  readonly schemaVersion: 1;
  readonly ts: string;
  readonly target: 'main' | 'sub-agent' | 'worker';
  /**
   * The profile the run used. `eager` is the canonical name of the
   * earlier-firing profile; `partial` is its legacy alias and is still
   * accepted so an old row keeps parsing; `aggressive` predates both.
   */
  readonly mode: 'standard' | 'partial' | 'aggressive' | 'eager';
  readonly ide: string;
  readonly pathway: string;
  readonly beforeRatio: number;
  readonly redLine: boolean;
  readonly ok: boolean;
  readonly checkpointPath: string;
  readonly dispatchMessage: string;
  /**
   * dispatch divided by. `beforeRatio * windowTokens` is the token point
   * peaks-loop asked the harness to compact at.
   */
  readonly windowTokens?: number | null;
  /** Which layer produced `windowTokens` (env-override | harness-env | config | model-heuristic | default). */
  readonly windowSource?: string | null;
  /**
   * `dispatch` — peaks-loop asked for a compact (every row written before
   * this slice is implicitly one of these). `observed` — a later probe
   * MEASURED the ratio after a dispatched compact, proving one landed.
   */
  readonly kind?: 'dispatch' | 'observed';
  /** `observed` rows only: the measured post-compact ratio. */
  readonly afterRatio?: number;
  /**
   * compaction — `manual` (a user ran `/compact`) or `auto` (the harness's own
   * window fired). Written only by the `PostCompact` hook path, which is the
   * only path a harness reports it on.
   *
   * OPTIONAL, AND ABSENT MEANS "NOT REPORTED" — never "manual", never "auto".
   * `PostCompact`'s payload schema is truncated in the retrievable docs, so a
   * payload without the field is an expected input, not an error; the whole
   * reason this column exists is that "has this machine ever auto-compacted?"
   * has no answer today, and a defaulted value would answer it falsely.
   * Rows that predate the slice omit it, exactly like `windowTokens` / `kind`.
   */
  readonly trigger?: 'manual' | 'auto';
}

/**
 * One dispatch paired with the measurement that followed it — the
 * intent-vs-observed record for the harness auto-compact window.
 *
 * Why a pair and not a number: the slice that owns this instrument could not
 * run a real Claude Code session, and the harness's own documentation gives
 * the env var as a WINDOW, not a trigger point, so "a window of X makes the
 * harness fire at Y%" has no documented answer. Fabricating Y would be worse
 * than not having it. Recording the intent (`requested*`) next to whatever
 * the next real session actually measures (`observed*`) is the honest
 * substitute: after one real session the gap becomes a measured fact.
 */
export interface WindowCalibrationPair {
  readonly dispatchedAt: string;
  readonly windowTokens: number | null;
  readonly windowSource: string | null;
  /** The ratio at which peaks-loop asked. */
  readonly requestedRatio: number;
  /** `requestedRatio * windowTokens` — token point asked for; null with no window. */
  readonly requestedTokens: number | null;
  /** Measured ratio of the first `observed` row after this dispatch. */
  readonly observedRatio: number | null;
  readonly observedTokens: number | null;
  /**
   * `observedTokens - requestedTokens`. Negative = the harness compacted
   * BEFORE the point peaks-loop asked for (which is the harness's own
   * trigger firing early). Null while unmeasured.
   */
  readonly driftTokens: number | null;
  readonly measured: boolean;
}

export interface WindowCalibration {
  readonly pairs: ReadonlyArray<WindowCalibrationPair>;
  /** Dispatches with no following measurement yet. */
  readonly unmeasured: number;
  /** The window in force on the most recent dispatch, for a one-line read. */
  readonly lastWindowTokens: number | null;
}

/**
 * Pair each dispatched compact with the measurement that followed it. Pure;
 * tolerates a file written by an earlier release (no `windowTokens`, no
 * `kind`) — those rows produce a pair with a null window rather than an
 * error, because the history file is append-only and never rewritten.
 */
function applyObservedMeasurement(pairs: WindowCalibrationPair[], afterRatio: number): void {
  for (let i = pairs.length - 1; i >= 0; i -= 1) {
    const candidate = pairs[i];
    if (candidate === undefined || candidate.observedRatio !== null) continue;
    const observedTokens =
      candidate.windowTokens === null ? null : afterRatio * candidate.windowTokens;
    pairs[i] = {
      ...candidate,
      observedRatio: afterRatio,
      observedTokens,
      driftTokens:
        observedTokens === null || candidate.requestedTokens === null
          ? null
          : observedTokens - candidate.requestedTokens,
      measured: true
    };
    break;
  }
}

export function computeWindowCalibration(
  events: ReadonlyArray<CompactHistoryEvent>
): WindowCalibration {
  const pairs: WindowCalibrationPair[] = [];
  for (const event of events) {
    const kind = event.kind ?? 'dispatch';
    if (kind === 'observed') {
      // Attach to the most recent dispatch still waiting for a measurement.
      if (typeof event.afterRatio === 'number') {
        applyObservedMeasurement(pairs, event.afterRatio);
      }
      continue;
    }
    const windowTokens = typeof event.windowTokens === 'number' ? event.windowTokens : null;
    pairs.push({
      dispatchedAt: event.ts,
      windowTokens,
      windowSource: event.windowSource ?? null,
      requestedRatio: event.beforeRatio,
      requestedTokens: windowTokens === null ? null : event.beforeRatio * windowTokens,
      observedRatio: null,
      observedTokens: null,
      driftTokens: null,
      measured: false
    });
  }
  const lastPair = pairs[pairs.length - 1];
  return {
    pairs,
    unmeasured: pairs.filter((p) => !p.measured).length,
    lastWindowTokens: lastPair === undefined ? null : lastPair.windowTokens
  };
}

export type CompactHistoryReadResult =
  | { readonly kind: 'file-missing'; readonly path: string }
  | { readonly kind: 'empty'; readonly path: string }
  | {
      readonly kind: 'ok';
      readonly path: string;
      readonly events: ReadonlyArray<CompactHistoryEvent>;
      readonly parseErrors: ReadonlyArray<{ readonly line: number; readonly raw: string }>;
    };

export function readCompactHistory(input: {
  readonly projectRoot: string;
  readonly sessionId: string;
}): CompactHistoryReadResult {
  const path = join(
    input.projectRoot,
    '.peaks',
    '_runtime',
    input.sessionId,
    'compact-history.jsonl'
  );
  if (!existsSync(path)) {
    return { kind: 'file-missing', path };
  }
  const raw = readFileSync(path, 'utf8');
  const lines = raw.split(/\r?\n/).filter((l) => l.length > 0);
  if (lines.length === 0) {
    return { kind: 'empty', path };
  }
  const events: CompactHistoryEvent[] = [];
  const parseErrors: { line: number; raw: string }[] = [];
  lines.forEach((line, idx) => {
    try {
      const parsed = JSON.parse(line) as CompactHistoryEvent;
      if (typeof parsed.beforeRatio !== 'number' || typeof parsed.ts !== 'string') {
        parseErrors.push({ line: idx + 1, raw: line });
        return;
      }
      // A row written before the rename carries the legacy alias `partial`.
      // It reads back as `eager`, so an old row and a new row describe the
      // SAME profile and can be compared.
      events.push({ ...parsed, mode: normalizeAutoCompactMode(parsed.mode) ?? parsed.mode });
    } catch {
      parseErrors.push({ line: idx + 1, raw: line });
    }
  });
  return { kind: 'ok', path, events, parseErrors };
}

export interface CompactHistorySummary {
  readonly totalCompacts: number;
  readonly lastTs: string | null;
  readonly lastBeforeRatio: number | null;
  readonly lastRedLine: boolean;
  readonly redLineCount: number;
  readonly failedCount: number;
}

export function summarizeCompactHistory(
  events: ReadonlyArray<CompactHistoryEvent>
): CompactHistorySummary {
  const last = events[events.length - 1];
  if (last === undefined) {
    return {
      totalCompacts: 0,
      lastTs: null,
      lastBeforeRatio: null,
      lastRedLine: false,
      redLineCount: 0,
      failedCount: 0
    };
  }
  return {
    totalCompacts: events.length,
    lastTs: last.ts,
    lastBeforeRatio: last.beforeRatio,
    lastRedLine: last.redLine,
    redLineCount: events.filter((e) => e.redLine).length,
    failedCount: events.filter((e) => !e.ok).length
  };
}
