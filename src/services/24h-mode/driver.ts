/**
 * Driver ownership for the shared 24h state — the engagement-scoped guard, the
 * caller identity and the named refusal.
 *
 * Ownership binds only while the run is ENGAGED (`state !== 'IDLE'`). At IDLE
 * any skill may enter: the transition out of IDLE records the caller instead of
 * refusing it, and a claim at IDLE does not lock the run. While engaged, a
 * state change by anyone other than the recorded driver is refused with the one
 * action that resolves it.
 */

import type { State, State24hSnapshot } from './state.js';

export const DRIVER_CONFLICT_CODE = '24H_DRIVER_CONFLICT';
export const DRIVER_INVALID_CODE = '24H_DRIVER_INVALID';

/** The caller's identity and where it came from. */
export type DriverCaller = {
  skill: string;
  /** `flag` when `--skill` named it; `presence` when the active lease did. */
  source: 'flag' | 'presence';
};

export type DriverConflict = {
  code: typeof DRIVER_CONFLICT_CODE;
  /** The skill that currently owns the run. */
  driver: string;
  message: string;
  nextAction: string;
};

/** Ownership binds only while the run is engaged. */
export function isEngaged(snapshot: State24hSnapshot): boolean {
  return snapshot.state !== 'IDLE';
}

/**
 * Resolve the caller identity: an explicit `--skill` wins, else the active
 * presence skill. `null` when neither names one.
 */
export async function resolveDriverCaller(
  explicitSkill: string | undefined,
  projectRoot: string
): Promise<DriverCaller | null> {
  const explicit = typeof explicitSkill === 'string' ? explicitSkill.trim() : '';
  if (explicit.length > 0) return { skill: explicit, source: 'flag' };
  const { getSkillPresence } = await import('../skills/skill-presence-service.js');
  const presence = getSkillPresence(projectRoot);
  const skill = typeof presence?.skill === 'string' ? presence.skill.trim() : '';
  return skill.length > 0 ? { skill, source: 'presence' } : null;
}

/**
 * The driver fields a transition carries. Moving the run out of IDLE records
 * the caller as the driver: ownership does not bind at IDLE, so the first skill
 * to engage owns the run and a claim made at IDLE is superseded by it. Any
 * other transition keeps the recorded driver.
 */
export function recordCallerOnEnter(input: {
  snapshot: State24hSnapshot;
  target: State;
  caller: DriverCaller | null;
  now: string;
}): Pick<State24hSnapshot, 'driver' | 'driverSince'> {
  if (input.snapshot.state !== 'IDLE' || input.target === 'IDLE' || input.caller === null) {
    return { driver: input.snapshot.driver, driverSince: input.snapshot.driverSince };
  }
  return { driver: input.caller.skill, driverSince: input.now };
}

/**
 * Why a state change by `caller` is refused, or `null` when it is allowed.
 * At IDLE there is no ownership to violate; while engaged, a snapshot with no
 * recorded driver keeps the existing behaviour.
 */
export function driverConflict(
  snapshot: State24hSnapshot,
  caller: DriverCaller | null
): DriverConflict | null {
  if (!isEngaged(snapshot)) return null;
  const owner = snapshot.driver;
  if (owner === null) return null;
  if (caller !== null && caller.skill === owner) return null;
  const who =
    caller === null
      ? 'no caller identity resolved (--skill was not passed and no presence skill is active)'
      : caller.source === 'presence'
        ? `the active presence skill resolved to "${caller.skill}" (pass --skill ${owner} on a command that supports it to act as the driver)`
        : `the caller is "${caller.skill}"`;
  return {
    code: DRIVER_CONFLICT_CODE,
    driver: owner,
    message: `the 24h state is driven by "${owner}" and ${who}`,
    nextAction:
      `run peaks session 24h-mode claim --skill ${owner} --take-over to take the driver ` +
      `from "${owner}", or pass --skill ${owner} where the command supports it`
  };
}
