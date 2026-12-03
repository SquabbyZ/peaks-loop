/**
 * 24h mode driver handoff — the `claim` verb's writer of the persisted driver.
 *
 * A claim is a HANDOFF, not a reset: it changes `driver` and `driverSince` and
 * nothing else. Every other field of the snapshot is carried through untouched,
 * so the state, attempts and counters survive a change of owning skill. The
 * other writer of `driver` is `recordCallerOnEnter` in `driver.ts`, the
 * transition that moves a run out of IDLE; this module is the handoff path. A
 * refused claim (a different driver owns the run and no takeover was asked for)
 * is returned as a value, never thrown, so the caller can name the conflict and
 * the one action that resolves it.
 */

import { DRIVER_CONFLICT_CODE, DRIVER_INVALID_CODE, type DriverConflict } from './driver.js';
import type { State24hSnapshot } from './state.js';

export { DRIVER_CONFLICT_CODE } from './driver.js';

export type ClaimInput = {
  snapshot: State24hSnapshot;
  /** The skill claiming the driver; a non-empty name. */
  skill: string;
  /** Allow replacing a different recorded driver. */
  takeOver?: boolean;
  now?: Date;
};

export type ClaimResult =
  | {
      kind: 'claimed';
      snapshot: State24hSnapshot;
      /** True when this claim replaced a different recorded driver. */
      tookOver: boolean;
    }
  | { kind: 'conflict'; conflict: DriverConflict };

/**
 * Claim the driver for `skill`. When the snapshot records no driver, or already
 * records this skill, the claim succeeds without asking for a takeover; when it
 * records a different skill, `takeOver` is required.
 */
export function claimDriver(input: ClaimInput): ClaimResult {
  const skill = input.skill.trim();
  if (skill.length === 0) {
    throw new Error(`${DRIVER_INVALID_CODE}: --skill must be a non-empty skill name`);
  }
  const current = input.snapshot.driver;
  if (current !== null && current !== skill && input.takeOver !== true) {
    return {
      kind: 'conflict',
      conflict: {
        code: DRIVER_CONFLICT_CODE,
        driver: current,
        message: `the 24h state is driven by "${current}"`,
        nextAction:
          `run peaks session 24h-mode claim --skill ${skill} --take-over ` +
          `to take the driver from "${current}"`
      }
    };
  }
  if (current === skill) {
    return { kind: 'claimed', snapshot: input.snapshot, tookOver: false };
  }
  const snapshot: State24hSnapshot = {
    ...input.snapshot,
    driver: skill,
    driverSince: (input.now ?? new Date()).toISOString()
  };
  return { kind: 'claimed', snapshot, tookOver: current !== null };
}
