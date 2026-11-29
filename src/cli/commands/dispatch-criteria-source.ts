/**
 * Criteria for the lane a DAG dispatch runs in, read from the project store.
 *
 * The `--from-dag` path has no criterion list of its own: the criteria in force
 * are the project's, stored under `.peaks/control/criteria/<lane>/`. A dispatch
 * lane maps to the store lane whose criteria govern it, and the store is the
 * only reader — this module must not walk or sort directories itself.
 *
 * Reading is fail-soft by construction: `listCriteria` returns an empty list for
 * an absent or unreadable store and skips a file it cannot validate. A dispatch
 * must never break because the criterion store is empty or damaged.
 */

import { listCriteria } from '../../services/control/criterion-store.js';
import type { Criterion } from '../../services/control/criterion.js';

/** The store lane a fast DAG dispatch consults. */
const FAST_STORE_LANE = 'peaks-race-code';

/** The store lane every other DAG dispatch consults. */
const DEFAULT_STORE_LANE = 'peaks-code';

/** Criteria for the lane a DAG dispatch runs in. */
export function loadDispatchCriteria(
  projectRoot: string,
  lane: 'fast' | undefined
): readonly Criterion[] {
  return listCriteria(projectRoot, lane === 'fast' ? FAST_STORE_LANE : DEFAULT_STORE_LANE);
}
