/**
 *
 * Extracted from `auto-compact-orchestrator.ts` to keep that file under
 * the 800 LOC cap (mechanical verbatim move). Publishes the stages a
 * compact attempt actually PROVED in-process (`queued` / `preparing` /
 * `compacting`) plus the terminal `failed` stage, and settles an open
 * `compacting` run using a real post-compact measurement. Telemetry is
 * strictly subordinate to the compact itself: every write is best-effort
 * and never changes the threshold decision, the dispatch, or the
 * returned envelope.
 */

// Every existing export stays resolvable from THIS module: the stage choice and
// run id live in `auto-compact-lifecycle-dispatch.ts`, the reader in
// `auto-compact-lifecycle-read.ts`, the publisher in
// `auto-compact-lifecycle-publisher.ts`, the probe-path settle in
// `auto-compact-lifecycle-settle.ts` and the event-path settle in
// `auto-compact-lifecycle-event-settle.ts`.
export { resolveDispatchedStage, newCompactRunId } from './auto-compact-lifecycle-dispatch.js';
export type { OpenDispatchRunRead } from './auto-compact-lifecycle-types.js';
export { readOpenDispatchRun } from './auto-compact-lifecycle-read.js';
export {
  CompactLifecyclePublisher,
  summarizeLifecycleError
} from './auto-compact-lifecycle-publisher.js';
export { settleOpenLifecycleRun } from './auto-compact-lifecycle-settle.js';
export {
  settleOpenLifecycleRunOnCompactEvent,
  fillEventSettledMeasurement
} from './auto-compact-lifecycle-event-settle.js';
