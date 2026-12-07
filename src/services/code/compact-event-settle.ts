/**
 * compaction completed.
 *
 * THE PROBLEM THIS EXISTS TO DELETE. Before this slice peaks-loop learned that
 * a compaction had happened by INFERENCE: `src/services/code/auto-compact-orchestrator.ts`
 * probes the context ratio on every run, and a ratio that has fallen back below
 * the auto-fire threshold is taken as proof that a previously-dispatched
 * compact landed. That is a guess with three failure modes, all silent — the
 * probe may not measure at all (`conservative-fallback`), the next probe may
 * not come for minutes (during which the ratio has already climbed back up),
 * and a compaction that left the ratio high is invisible.
 *
 * `PostCompact` is the harness STATING it. This module turns that statement
 * into the same lifecycle settlement the probe path produces, plus an
 * `observed` row carrying the one fact the probe path can never produce: what
 * the harness said the compaction WAS — `manual` or `auto`.
 *
 * FOUR THINGS THIS MODULE REFUSES TO DO, EACH FOR A REASON:
 *
 *   1. It does not invent a `trigger`. `PostCompact`'s payload schema is
 *      truncated in the retrievable docs, so a payload without the field is an
 *      expected input. Absent stays absent. Defaulting it to `'auto'` would
 *      answer "has this machine ever auto-compacted?" with a fabricated yes,
 *      which is worse than the current "no answer".
 *   2. It does not settle when no run is open. A `PostCompact` on a session
 *      peaks-loop never dispatched for has nothing to attribute, and
 *      `CompactHistoryEvent.beforeRatio` is a required number that could only
 *      be filled with a ratio measured AFTER the compaction — a fabricated
 *      "before". See the RD tech-doc §D8: covering that case needs a
 *      `PreCompact` snapshot and is a separate slice, not a widened contract.
 *   3. It does not let a stale measurement become an `afterRatio`. The probe's
 *      statusline source may still hold the pre-compact value at the instant
 *      this runs; `settleOpenLifecycleRunOnCompactEvent` drops anything that is
 *      not below the dispatch ratio.
 *   4. It does not settle a run off an event that names a DIFFERENT harness
 *      session, and it does not label one `'main'` without checking. A payload
 *      whose `session_id` is another session's would otherwise close this
 *      project's open run and file the row as the main session's. The check is
 *      best-effort in one direction only: an absent `session_id`, or a project
 *      whose own harness session id cannot be resolved, is accepted rather than
 *      refused — a guard that cannot see the name it is checking against must
 *      not turn a missing field into a hook that never settles anything.
 *
 * NOTHING HERE THROWS. The caller is a hook on the harness's compaction path,
 * where a failure must cost a telemetry row and nothing else.
 */
import { resolveAutoCompactProfile } from '../mode/mode-status-service.js';
import { readContextPercent } from '../context/auto-compact-reader.js';
import { resolveOuterSessionId } from '../session/binding-status-service.js';
import { appendCompactHistoryEvent } from './auto-compact-orchestrator.js';
import { settleOpenLifecycleRunOnCompactEvent } from './auto-compact-lifecycle.js';
import type { CompactHistoryEvent } from '../compact-history/compact-history-service.js';
import {
  COMPACT_EVENT_PATHWAY,
  type CompactSettleResult,
  type CompactTrigger,
  type PostCompactMeasurement
} from './compact-event-settle-types.js';

// The trigger / pathway label / measurement / result declarations live in
// `compact-event-settle-types.ts` (wave-3 file-size cap split; moved verbatim).
// Re-exported here so importers keep resolving them from this module's path.
export { COMPACT_EVENT_PATHWAY } from './compact-event-settle-types.js';
export type {
  CompactSettleResult,
  CompactTrigger,
  PostCompactMeasurement
} from './compact-event-settle-types.js';
export {
  readSessionIdFromHookPayload,
  readTriggerFromHookPayload
} from './compact-event-settle-payload.js';

/**
 * The post-compact ruler: the same probe the orchestrator uses, so this row
 * divides by the same denominator the dispatch did.
 *
 * `ratio` is `null` when nothing could be measured — a `conservative-fallback`
 * probe reports `0`, but that `0` means "unknown", and recording it here would
 * publish a real, infinitely-deep drop. The rest of the reading (adapter, the
 * window the ratio divides by) is still carried, because knowing WHICH adapter
 * could not measure is diagnostic.
 */
export function measurePostCompact(input: {
  readonly projectRoot: string;
  readonly sessionId: string;
  readonly env: NodeJS.ProcessEnv;
}): PostCompactMeasurement {
  const probe = readContextPercent({
    projectRoot: input.projectRoot,
    sessionId: input.sessionId,
    outerSessionId: resolveOuterSessionId(input.projectRoot, input.sessionId, input.env),
    env: input.env
  });
  const unmeasurable = probe.source === 'conservative-fallback';
  return {
    ratio: unmeasurable ? null : probe.ratio,
    ide: probe.ide,
    windowTokens:
      unmeasurable || typeof probe.capacityTokens !== 'number' ? null : probe.capacityTokens,
    windowSource: unmeasurable ? null : (probe.capacitySource ?? null)
  };
}

/**
 * Settle whatever compact run is open in `sessionId`, because the harness just
 * reported one.
 *
 * `measure` is the ruler, injected rather than called directly for one concrete
 * reason: the production ruler prefers `~/.claude/statusline-state.json`, a real
 * file whose contents differ on every machine that runs the test suite. A test
 * asserting this row's `afterRatio` against the developer's own statusline would
 * pass or fail by accident. It is called at most once — the IDE tag and the
 * window come from the same reading, so they cannot disagree with each other.
 *
 * Returns `{ settled: false }` when there is no open run — the honest answer,
 * not an error — and when the payload names another harness session. The two
 * say different things in `reason`, because they are different facts.
 */
interface SettleCompactInput {
  readonly projectRoot: string;
  readonly sessionId: string;
  readonly trigger?: CompactTrigger | undefined;
  /**
   * The harness session id the payload named, when it named one (see
   * `readSessionIdFromHookPayload`). Refused when it is present AND this
   * project's own harness session id resolves AND the two differ. Absent, or
   * unresolvable on this side, is accepted: a guard that cannot see what it is
   * checking against must not become a hook that never settles anything.
   */
  readonly hookSessionId?: string | undefined;
  readonly env?: NodeJS.ProcessEnv | undefined;
  readonly measure?: (() => PostCompactMeasurement | null) | undefined;
  /** Failure injection for the lifecycle write — the seam `CompactLifecyclePublisher` already takes. */
  readonly failLifecycleWrite?: boolean | undefined;
}

type SettledRun = NonNullable<ReturnType<typeof settleOpenLifecycleRunOnCompactEvent>>;

/**
 * True when the payload names a harness session that is NOT this project's.
 * The comparison is harness-id to harness-id — never against the peaks-loop
 * session id, which is a different namespace and would differ on every
 * legitimate event.
 */
function isDifferentHarnessSession(input: SettleCompactInput, env: NodeJS.ProcessEnv): boolean {
  if (input.hookSessionId === undefined) return false;
  const ownOuterSessionId = resolveOuterSessionId(input.projectRoot, input.sessionId, env);
  return ownOuterSessionId !== undefined && ownOuterSessionId !== input.hookSessionId;
}

/** Run the injected ruler; a ruler that broke is not a refusal to settle. */
function measureSafely(
  measure: () => PostCompactMeasurement | null
): PostCompactMeasurement | null {
  let measurement: PostCompactMeasurement | null = null;
  try {
    measurement = measure();
  } catch {
    // A ruler that broke is not a reason to refuse the harness's statement.
    measurement = null;
  }
  return measurement;
}

/** The `observed` row appended after a lifecycle settle. */
function buildObservedEvent(
  input: SettleCompactInput,
  settled: SettledRun,
  measurement: PostCompactMeasurement | null
): CompactHistoryEvent {
  return {
    schemaVersion: 1,
    kind: 'observed',
    ts: new Date().toISOString(),
    // The guard in the entry point refused every payload that named another
    // session, so reaching here means the event named this one or named none.
    // The row is therefore attributable to the main session, which is the only
    // session this command settles.
    target: 'main',
    mode: resolveAutoCompactProfile(input.projectRoot),
    ide: measurement?.ide ?? 'claude-code',
    pathway: COMPACT_EVENT_PATHWAY,
    beforeRatio: settled.triggerRatio,
    ...(settled.afterRatio !== null ? { afterRatio: settled.afterRatio } : {}),
    ...(input.trigger !== undefined ? { trigger: input.trigger } : {}),
    redLine: false,
    ok: true,
    checkpointPath: '',
    dispatchMessage:
      `PostCompact fired: the harness reported a ${input.trigger ?? 'unreported-trigger'} compaction, ` +
      `settling the run dispatched at ${(settled.triggerRatio * 100).toFixed(1)}%` +
      (settled.afterRatio !== null
        ? ` (measured now at ${(settled.afterRatio * 100).toFixed(1)}%)`
        : ' (no post-compact measurement available)'),
    ...(settled.afterRatio !== null
      ? {
          windowTokens: measurement?.windowTokens ?? null,
          windowSource: measurement?.windowSource ?? null
        }
      : {})
  };
}

/** Shape the settled result for a given history-row outcome. */
function toSettleResult(
  input: SettleCompactInput,
  settled: SettledRun,
  historyWritten: boolean
): CompactSettleResult {
  return {
    settled: true,
    runId: settled.runId,
    beforeRatio: settled.triggerRatio,
    afterRatio: settled.afterRatio,
    historyWritten,
    lifecycleWritten: settled.lifecycleWritten,
    ...(input.trigger !== undefined ? { trigger: input.trigger } : {})
  };
}

/**
 * Append the observed row. The lifecycle run is already settled; losing the
 * history row is the smaller loss, and a throwing hook is the larger one.
 * Reported rather than silenced: "the run settled but the row is missing" and
 * "the row is on disk" are different facts.
 */
function appendObservedEvent(
  input: SettleCompactInput,
  settled: SettledRun,
  measurement: PostCompactMeasurement | null
): CompactSettleResult {
  try {
    appendCompactHistoryEvent({
      projectRoot: input.projectRoot,
      sessionId: input.sessionId,
      event: buildObservedEvent(input, settled, measurement)
    });
  } catch {
    return toSettleResult(input, settled, false);
  }
  return toSettleResult(input, settled, true);
}

export function settleCompactFromHarnessEvent(input: SettleCompactInput): CompactSettleResult {
  const env = input.env ?? process.env;
  const measure =
    input.measure ??
    (() => measurePostCompact({ projectRoot: input.projectRoot, sessionId: input.sessionId, env }));

  // Attribution first, and before the probe: an event that is not about this
  // session must not spend a measurement, and must not touch this run at all.
  if (isDifferentHarnessSession(input, env)) {
    return { settled: false, reason: 'different-session' };
  }

  const measurement = measureSafely(measure);

  const settled = settleOpenLifecycleRunOnCompactEvent({
    projectRoot: input.projectRoot,
    sessionId: input.sessionId,
    measuredRatio: measurement?.ratio ?? null,
    failLifecycleWrite: input.failLifecycleWrite
  });
  if (settled === null) {
    return { settled: false, reason: 'nothing-to-settle' };
  }

  if (!settled.lifecycleWritten) {
    // Repair R9 (AC2): a failed lifecycle write did NOT settle the run. The
    // record still rests at `armed` / `compacting`, so the next arrival finds
    // the SAME run open and retries. Appending now would write one row per
    // arrival for a compaction the store never recorded, and the retry would
    // append a SECOND row once the store recovers. Deferring loses nothing:
    // `probe.ratio` is re-measured at the retry.
    return toSettleResult(input, settled, false);
  }

  return appendObservedEvent(input, settled, measurement);
}
