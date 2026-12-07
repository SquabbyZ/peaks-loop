// src/services/code/auto-compact-lifecycle-read.ts
//
// Reads the one-record-per-session compact lifecycle and answers whether a
// compact attempt is outstanding. Split out of `auto-compact-lifecycle.ts` so
// that module stays under the raw-line cap; the three-state distinction and the
// staleness-ignoring read are unchanged.
import {
  readCompactLifecycle,
  type CompactLifecycleRecord
} from '../compact-statusline/compact-lifecycle-store.js';
import { tryGetSessionDir } from '../session/getSessionDir.js';
import type {
  OpenCompactLifecycleRead,
  OpenDispatchRunRead
} from './auto-compact-lifecycle-types.js';
import { summarizeLifecycleError } from './auto-compact-lifecycle-publisher.js';

/**
 * record ignoring staleness.
 *
 * The lifecycle store classifies an active record as `stalled` after a
 * caller-supplied `staleAfterMs` window. That classification exists for
 * the statusline renderer (Task 2/3) — it tells the user "this run
 * hasn't heartbeated for a while".
 *
 * For settling a run by measurement, staleness is irrelevant: if a
 * record exists at `compacting`, a post-compact probe that measures a
 * drop should still complete it, even if the probe itself ran hours
 * later. Wrapping that unbounded read here keeps the magic number out
 * of the settle path and makes the intent self-documenting.
 *
 * The session id is resolved through `tryGetSessionDir` FIRST, so the
 * guard's throw is answered before the store is entered and the failing
 * branch is a value the caller must handle rather than a `catch` nobody
 * reads. The residual `catch` is therefore unreachable for a bad id;
 * anything that reaches it is a store fault, and a store fault is still
 * not "there is no open run" — hence `unresolvable`, never `none`.
 */
export function readOpenCompactLifecycle(input: {
  readonly projectRoot: string;
  readonly sessionId: string;
}): OpenCompactLifecycleRead {
  const resolved = tryGetSessionDir(input.projectRoot, input.sessionId);
  if (!resolved.ok) {
    return { kind: 'unresolvable', reason: resolved.reason };
  }
  let out: ReturnType<typeof readCompactLifecycle>;
  try {
    out = readCompactLifecycle({
      projectRoot: input.projectRoot,
      sessionId: input.sessionId,
      nowMs: Date.now(),
      // Number.MAX_SAFE_INTEGER disables the store's staleness gate
      // for this call — see the doc comment above for why settling
      // intentionally ignores staleness.
      staleAfterMs: Number.MAX_SAFE_INTEGER
    });
  } catch (error) {
    return { kind: 'unresolvable', reason: summarizeLifecycleError(error) };
  }
  return out.kind === 'valid' ? { kind: 'found', record: out.record } : { kind: 'none' };
}

export function readOpenDispatchRun(input: {
  readonly projectRoot: string;
  readonly sessionId: string;
}): OpenDispatchRunRead {
  const read = readOpenCompactLifecycle(input);
  if (read.kind === 'unresolvable') return read;
  if (read.kind === 'none') return { kind: 'none' };
  const record: CompactLifecycleRecord = read.record;
  if (record.stage !== 'armed' && record.stage !== 'compacting') return { kind: 'none' };
  return {
    kind: 'open',
    runId: record.runId,
    stage: record.stage,
    triggerRatio: record.triggerRatio
  };
}
