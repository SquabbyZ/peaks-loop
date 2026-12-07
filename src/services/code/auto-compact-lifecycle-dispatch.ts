// src/services/code/auto-compact-lifecycle-dispatch.ts
//
// The two pure facts a dispatch records: which stage it may honestly claim and
// the run id it opens. Split out of `auto-compact-lifecycle.ts` so that module
// stays under the raw-line cap; the threshold comparison and id shape are
// unchanged.
import type { CompactLifecycleStage } from '../compact-statusline/compact-lifecycle-store.js';
import { AUTO_COMPACT_RED_LINE_RATIO } from '../context/auto-compact-types.js';

/** Radix used for the random run-id suffix. */
const RUN_ID_HEX_RADIX = 16;
/** Where the random suffix starts in the base-16 fraction. */
const RUN_ID_SUFFIX_START = 2;
/** Its exclusive end, i.e. six hex digits. */
const RUN_ID_SUFFIX_END = 8;

/**
 * *successful* dispatch can honestly claim.
 *
 * A dispatch is only evidence that a compact is IN FLIGHT when the
 * adapter's own trigger is already satisfied. claude-code's
 * `ide-native` pathway installs a PreToolUse hook that compacts
 * in-band at ratio ≥ 0.95 (`AUTO_COMPACT_RED_LINE_RATIO`); at or above
 * that ratio the very next tool call fires it, so `compacting` (and
 * therefore `stalled` if it never lands) is the truthful reading.
 *
 * Below it — and for every pathway that only writes an intent
 * (`llm-self-compress`), or whose shell-exec branch is a deprecated
 * no-op — NOTHING is compacting. The process merely ARMED a trigger.
 * Recording `compacting` there published a heartbeat nobody would ever
 * send, which is what pinned the statusline at `stalled` forever.
 */
export function resolveDispatchedStage(input: {
  readonly pathway: string;
  readonly ratio: number;
}): Extract<CompactLifecycleStage, 'compacting' | 'armed'> {
  return input.pathway === 'ide-native' && input.ratio >= AUTO_COMPACT_RED_LINE_RATIO
    ? 'compacting'
    : 'armed';
}

/**
 * One id per compact attempt. Timestamp-prefixed so a human reading
 * the raw record can order runs by eye; the random suffix keeps two
 * attempts inside the same millisecond distinct.
 */
export function newCompactRunId(now: Date): string {
  const stamp = now.toISOString().replace(/[:.]/g, '-');
  const suffix = Math.random()
    .toString(RUN_ID_HEX_RADIX)
    .slice(RUN_ID_SUFFIX_START, RUN_ID_SUFFIX_END);
  return `compact-${stamp}-${suffix}`;
}
