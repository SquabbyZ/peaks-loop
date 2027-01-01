// src/services/code/auto-compact-lifecycle-publisher.ts
//
// Publishes the stages a compact attempt actually PROVED in-process plus the
// terminal `failed` stage, and reduces a thrown value to a bounded summary.
// Split out of `auto-compact-lifecycle.ts` so that module stays under the
// raw-line cap; every write is still best-effort and cannot change a verdict.
import {
  writeCompactLifecycle,
  type CompactLifecycleRecord,
  type CompactLifecycleStage
} from '../compact-statusline/compact-lifecycle-store.js';
import type { FailableStage, ObservableDispatchStage } from './auto-compact-lifecycle-types.js';

/**
 * PRD-002b slice 2 — extract the few cross-cutting magic numbers
 * that actually appear at runtime call sites in this orchestrator.
 * Threshold ratios (0.85 / 0.95) live in `auto-compact-types.ts`
 * and are NOT extracted here because they ARE the contract; comment
 * + spec prose references must keep the literal value visible.
 */
const COLLAPSED_ERROR_MAX_CHARS = 160;

/**
 * builder. Carries `runId`, `triggerRatio` and `redLine` forward from
 * the run that opened, and remembers the prior stage so a failure can
 * name the stage it died in.
 *
 * TRUTHFULNESS: this publisher only ever emits a stage the calling
 * process has actually PROVED. It never emits `verifying` or
 * `completed` off the back of a successful dispatch — see
 * `runAutoCompact` and `settleOpenLifecycleRun` for the reason.
 *
 * Telemetry is strictly subordinate to the compact itself: every write
 * is best-effort, and a store failure must not change the threshold
 * decision, the dispatch, or the returned envelope.
 */
export class CompactLifecyclePublisher {
  private lastStage: FailableStage = 'queued';

  constructor(
    private readonly ctx: {
      readonly projectRoot: string;
      readonly sessionId: string;
      readonly runId: string;
      readonly triggerRatio: number;
      readonly redLine: boolean;
      readonly onLifecycleStage?:
        ((stage: CompactLifecycleStage, record: CompactLifecycleRecord) => void) | undefined;
      readonly failLifecycleWrite?: boolean | undefined;
    }
  ) {}

  /** Publish an active stage the process has proved. */
  advance(stage: ObservableDispatchStage): void {
    this.lastStage = stage;
    this.write({
      schemaVersion: 1,
      runId: this.ctx.runId,
      stage,
      updatedAt: new Date().toISOString(),
      triggerRatio: this.ctx.triggerRatio,
      redLine: this.ctx.redLine
    });
  }

  /**
   * Publish the terminal failure, attributed to the last stage reached.
   *
   * `at` overrides that attribution for the case where the failure
   * happened INSIDE a phase that is only named after its outcome
   * compacting phase even though the resting stage is now chosen from
   * the pathway the dispatch returned. `failedAt` names the phase the
   * attempt died in — it is not a published heartbeat.
   */
  fail(error: unknown, at?: FailableStage): void {
    this.write({
      schemaVersion: 1,
      runId: this.ctx.runId,
      stage: 'failed',
      updatedAt: new Date().toISOString(),
      triggerRatio: this.ctx.triggerRatio,
      redLine: this.ctx.redLine,
      failedAt: at ?? this.lastStage,
      errorSummary: summarizeLifecycleError(error)
    });
  }

  private write(record: CompactLifecycleRecord): void {
    try {
      if (this.ctx.failLifecycleWrite) throw new Error('lifecycle store unavailable');
      writeCompactLifecycle({
        projectRoot: this.ctx.projectRoot,
        sessionId: this.ctx.sessionId,
        record
      });
    } catch {
      // Best-effort telemetry: a lifecycle write failure must never
      // change the compact decision, the dispatch, or the envelope.
      return;
    }
    try {
      this.ctx.onLifecycleStage?.(record.stage, record);
    } catch (error: unknown) {
      void error; // An observer is a passive listener; its failure is not ours.
    }
  }
}

/**
 * Reduce an arbitrary thrown value to a single-line, bounded summary
 * fit for a statusline. Stack frames are dropped (the record is a
 * human-facing indicator, not a crash dump); the store clamps the
 * result to its own 160-character cap as a second line of defence.
 *
 * `null` / `undefined` thrown values — a real possibility from
 * `Promise.reject(null)` or a thrown `undefined` — must not collapse
 * to the empty string, which the store would then reject as missing.
 * They map to a fixed "unknown error" sentinel so the record always
 * carries some diagnostic text.
 */
export function summarizeLifecycleError(error: unknown): string {
  let raw: string;
  if (error instanceof Error) raw = error.message;
  else if (error === null || error === undefined) raw = 'unknown error';
  // String() keeps the exact coercion for a thrown non-Error value; a cast
  // would change what a broken toString produces.
  // eslint-disable-next-line @typescript-eslint/no-base-to-string
  else raw = String(error);
  if (raw.length === 0) raw = 'unknown error';
  const firstLine = raw.split('\n')[0] ?? '';
  const collapsed = firstLine.replace(/\s+/g, ' ').trim();
  return collapsed.length === 0
    ? 'unknown error'
    : collapsed.length > COLLAPSED_ERROR_MAX_CHARS
      ? collapsed.slice(0, COLLAPSED_ERROR_MAX_CHARS)
      : collapsed;
}
