/**
 * `src/services/observability/first-pass-verdict.ts`
 *
 * The verdict rule for the first-pass projection, kept apart from the
 * projection so the rule can be read in one screen. `insufficient-data` wins
 * over every improvement claim; `improve` needs at least one role to gain the
 * spec's minimum delta and no role to lose it.
 */

import type { FirstPassSpec } from './first-pass-spec.js';
import type {
  FirstPassBaseline,
  FirstPassBaselineRole,
  FirstPassRoleRow,
  FirstPassVerdict
} from './first-pass-types.js';

function roleDeltaPp(row: FirstPassRoleRow, baseline: FirstPassBaselineRole): number | null {
  if (row.keys === 0 || baseline.keys === 0) return null;
  return (row.firstPassRate - baseline.firstPassRate) * 100;
}

/**
 * The two directions a policy can move a role rate. Both are reported so a
 * gain in one role cannot mask a loss in another.
 */
function roleFlips(args: {
  roles: readonly FirstPassRoleRow[];
  baseline: FirstPassBaseline;
  minDeltaPp: number;
}): { improved: boolean; regressed: boolean } {
  const baselineByRole = new Map(args.baseline.roles.map((row) => [row.role, row]));
  let improved = false;
  let regressed = false;
  for (const row of args.roles) {
    const prior = baselineByRole.get(row.role);
    if (prior === undefined) continue;
    const deltaPp = roleDeltaPp(row, prior);
    if (deltaPp === null) continue;
    if (deltaPp >= args.minDeltaPp) improved = true;
    if (deltaPp <= -args.minDeltaPp) regressed = true;
  }
  return { improved, regressed };
}

export function computeVerdict(args: {
  measuredKeys: number;
  unmeasuredKeyCount: number;
  roles: readonly FirstPassRoleRow[];
  baseline: FirstPassBaseline | null;
  spec: FirstPassSpec;
}): FirstPassVerdict {
  const total = args.measuredKeys + args.unmeasuredKeyCount;
  const share = total === 0 ? 0 : args.unmeasuredKeyCount / total;
  if (args.measuredKeys < args.spec.measuredMinKeys) return 'insufficient-data';
  if (share > args.spec.unmeasuredMaxShare) return 'insufficient-data';
  if (args.baseline === null) return 'hold';
  const flips = roleFlips({
    roles: args.roles,
    baseline: args.baseline,
    minDeltaPp: args.spec.improvementMinDeltaPp
  });
  return flips.improved && !flips.regressed ? 'improve' : 'hold';
}
