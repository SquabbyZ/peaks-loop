// src/services/code/auto-compact-lifecycle-types.ts
//
// The lifecycle reader's result shapes and the two stage aliases the publisher
// uses. They left `auto-compact-lifecycle.ts` so that module stays under the
// raw-line cap; each type is byte-identical and still exported where it was.
import type {
  CompactLifecycleRecord,
  CompactLifecycleStage
} from '../compact-statusline/compact-lifecycle-store.js';

/**
 * Stages a compact *attempt* can prove from inside the dispatching
 * process. `verifying` / `completed` are deliberately absent — see
 * `CompactLifecyclePublisher` and `settleOpenLifecycleRun` for why.
 *
 * `armed` is the honest resting stage for a dispatch that only
 * — see `resolveDispatchedStage`.
 */
export type ObservableDispatchStage = Extract<
  CompactLifecycleStage,
  'queued' | 'preparing' | 'compacting' | 'armed'
>;

/** Stage a failure is attributed to (mirrors the store's `failedAt` domain). */
export type FailableStage = Exclude<CompactLifecycleStage, 'failed' | 'completed'>;

/**
 * The answer to "is there an open compact record for this session?".
 *
 * THREE states, not two. `none` and `unresolvable` both used to be
 * `null`, and that conflation is the defect repair R6 exists to close:
 * `readOpenDispatchRun` maps `none` to the ADMIT branch of the compact
 * backoff ("no attempt is outstanding, dispatch freely"), so a session
 * id that could not be resolved — and therefore could not be READ —
 * was silently answered as "no attempt is outstanding". The backoff
 * then failed to apply precisely where the id was malformed.
 */
export type OpenCompactLifecycleRead =
  | { readonly kind: 'found'; readonly record: CompactLifecycleRecord }
  | { readonly kind: 'none' }
  | { readonly kind: 'unresolvable'; readonly reason: string };

/**
 * already DISPATCHED and whose outcome is still unknown — the backoff token.
 *
 * WHY A BACKOFF IS NEEDED AT ALL. Once the ratio crosses the auto-fire
 * threshold it STAYS crossed: nothing in peaks-loop can compact a running
 * session, and the harness fires only at its own red line. So the dispatch
 * obligation became unsatisfiable and fired on every probe. Measured in one
 * real session (2026-09-13T22:43:33Z → 2026-09-14T14:15:02Z, ~15.5 h):
 * 1035 `dispatch` rows, 444 checkpoints, and ZERO compactions — 1075 by
 * 14:22:09.112Z. The dispatch itself is idempotent — `ide-native` only
 * installs a PreToolUse hook, and a second install of the same hook is a
 * documented no-op — so 1074 of those rows installed nothing (their own
 * `dispatchMessage` says `already installed`) and carried no new information.
 * Only noise: a signal that fires a thousand times is not a signal.
 *
 * WHY NO NEW STORE. The one-record-per-session lifecycle store already holds
 * the one fact the backoff needs: is a compact attempt dispatched and not yet
 * superseded? `armed` and `compacting` are exactly those two stages, and
 * `completed` / `failed` mean the attempt is over and the next crossing is a
 * legitimate new one. The state lives here rather than in
 * `compact-history.jsonl`, which is append-only and never rewritten — so the
 * backoff cannot be built by editing history, which is the point.
 *
 * STALENESS IS DELIBERATELY IGNORED, for `settleOpenLifecycleRun`'s reason: a
 * probe arriving after `staleAfterMs` has learned nothing about whether the run
 * is still live. Age cannot make re-dispatching honest, so the stale window
 * must not decide it. (`settleOpenLifecycleRun` reads with the same window for
 * the same reason; the two must not grow two policies.)
 *
 * `queued` / `preparing` / `verifying` are NOT open here: they are transient
 * stages inside a dispatch or a settle, and a process that died in one of them
 * left no compact attempt to protect — the next probe should be free to
 * dispatch. `failed` is not open either, by the same argument: a failure is a
 * reason to try again, not a reason to stay quiet.
 */
/**
 * The answer to "is a compact attempt outstanding for this session?".
 *
 * `none` and `unresolvable` must not be the same value. The caller uses
 * `none` to ADMIT a dispatch; `unresolvable` means the question could
 * not be asked, and a caller that admits on "could not ask" has a gate
 * that reads a string rather than the artifact it names.
 */
export type OpenDispatchRunRead =
  | {
      readonly kind: 'open';
      readonly runId: string;
      readonly stage: 'armed' | 'compacting';
      readonly triggerRatio: number;
    }
  | { readonly kind: 'none' }
  | { readonly kind: 'unresolvable'; readonly reason: string };
