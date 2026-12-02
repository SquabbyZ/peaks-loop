/**
 * `src/services/observability/first-pass-projection.ts`
 *
 * Deterministic projection of `slice-transition` events onto one first-pass
 * outcome per `(sliceRid, detail.to)` key. Pure: no filesystem, no clock, no
 * reads beyond its input. The caller supplies the streams and the window
 * scope; two runs over the same input produce the same artifact bytes.
 *
 * TWO EMITTER SHAPES. A prerequisite CHECK event carries a boolean
 * `detail.prereqOk` and `detail.prereqEvaluated: true`; a state MOVE event
 * carries no check result and says `prereqEvaluated: false`. A legacy event
 * carries a boolean `prereqOk` and no marker. Only a check event can measure
 * first pass; a key whose events are all moves is unmeasured, never blocked.
 *
 * The event-shape readers and ordering helpers live in `first-pass-events.ts`.
 */

import { FIRST_PASS_SIGNAL, FIRST_PASS_SPEC } from './first-pass-spec.js';
import type { ObservabilityEvent } from './observability-service.js';
import { computeVerdict } from './first-pass-verdict.js';
import {
  artifactRole,
  continuedAfterBlock,
  firstMeasurable,
  missingArtifacts,
  passed,
  sortLocated,
  type KeyGroup,
  type LocatedEvent
} from './first-pass-events.js';
import { buildKeyGroups, collectLocated, groupByStream } from './first-pass-key-scan.js';
import type {
  FirstPassArtifact,
  FirstPassBlockedArtifact,
  FirstPassProjectionInput,
  FirstPassRoleRow,
  FirstPassUnmeasured,
  FirstPassUnmeasuredReason,
  FirstPassUnmeasuredSets
} from './first-pass-types.js';

// Every public shape stays resolvable from this module, unchanged, for the
// artifact runner, the boundary hook and the tests.
export type {
  FirstPassArtifact,
  FirstPassBaseline,
  FirstPassBaselineRole,
  FirstPassBlockedArtifact,
  FirstPassMeasured,
  FirstPassProjectionInput,
  FirstPassRoleRow,
  FirstPassStream,
  FirstPassUnmeasured,
  FirstPassUnmeasuredReason,
  FirstPassUnmeasuredSets,
  FirstPassVerdict,
  FirstPassWindow,
  FirstPassWindowScope
} from './first-pass-types.js';

type RoleAccumulator = {
  keys: number;
  firstPass: number;
  blocked: number;
  artifacts: Map<string, FirstPassBlockedArtifact>;
};

const RATE_SCALE = 10000;

/** Counts of events that cannot form a key at all. */
type EventUnmeasuredReason = 'rid-missing' | 'unkeyable-event' | 'invalid-timestamp';
/** Counts of keys that could be formed but not measured. */
type KeyUnmeasuredReason = 'prereq-not-evaluated' | 'session-ended';

const UNMEASURED_EVENT_ORDER: readonly EventUnmeasuredReason[] = [
  'rid-missing',
  'unkeyable-event',
  'invalid-timestamp'
];
const UNMEASURED_KEY_ORDER: readonly KeyUnmeasuredReason[] = [
  'prereq-not-evaluated',
  'session-ended'
];

function roundRate(numerator: number, denominator: number): number {
  if (denominator === 0) return 0;
  return Math.round((numerator / denominator) * RATE_SCALE) / RATE_SCALE;
}

function newRoleRow(): RoleAccumulator {
  return {
    keys: 0,
    firstPass: 0,
    blocked: 0,
    artifacts: new Map<string, FirstPassBlockedArtifact>()
  };
}

function recordBlockedArtifacts(row: RoleAccumulator, event: ObservabilityEvent): void {
  for (const item of missingArtifacts(event)) {
    const key = `${item.ownerSkill ?? ''}\u0000${item.path}`;
    const previous = row.artifacts.get(key);
    row.artifacts.set(key, {
      path: item.path,
      ownerSkill: item.ownerSkill,
      count: (previous?.count ?? 0) + 1
    });
  }
}

/** Fold one key group into the role rows; returns 1 when the key was measured. */
function classifyGroup(args: {
  group: KeyGroup;
  byStream: ReadonlyMap<string, readonly LocatedEvent[]>;
  unmeasuredCounts: Record<KeyUnmeasuredReason, number>;
  roleRows: Map<string, RoleAccumulator>;
}): number {
  const measurable = firstMeasurable(args.group);
  if (measurable === null) {
    args.unmeasuredCounts['prereq-not-evaluated'] += 1;
    return 0;
  }
  if (!passed(measurable.event) && !continuedAfterBlock(measurable, args.byStream)) {
    args.unmeasuredCounts['session-ended'] += 1;
    return 0;
  }
  const role = artifactRole(measurable.event);
  const row = args.roleRows.get(role) ?? newRoleRow();
  row.keys += 1;
  if (passed(measurable.event)) {
    row.firstPass += 1;
  } else {
    row.blocked += 1;
    recordBlockedArtifacts(row, measurable.event);
  }
  args.roleRows.set(role, row);
  return 1;
}

function buildRoles(roleRows: ReadonlyMap<string, RoleAccumulator>): FirstPassRoleRow[] {
  return [...roleRows.entries()]
    .map(([role, row]) => ({
      role,
      keys: row.keys,
      firstPass: row.firstPass,
      blocked: row.blocked,
      firstPassRate: roundRate(row.firstPass, row.keys),
      blockedArtifacts: [...row.artifacts.values()].sort(
        (a, b) =>
          b.count - a.count ||
          a.path.localeCompare(b.path) ||
          (a.ownerSkill ?? '').localeCompare(b.ownerSkill ?? '')
      )
    }))
    .sort((a, b) => b.keys - a.keys || a.role.localeCompare(b.role));
}

function buildUnmeasured<Reason extends FirstPassUnmeasuredReason>(
  counts: Readonly<Record<Reason, number>>,
  order: readonly Reason[]
): FirstPassUnmeasured[] {
  return order
    .filter((reason) => counts[reason] > 0)
    .map((reason) => ({ reason, count: counts[reason] }));
}

export function projectFirstPass(input: FirstPassProjectionInput): FirstPassArtifact {
  const spec = input.spec ?? FIRST_PASS_SPEC;
  const ordered = sortLocated(collectLocated(input.streams));
  const byStream = groupByStream(ordered);
  const built = buildKeyGroups(ordered);
  const eventCounts: Record<EventUnmeasuredReason, number> = {
    'rid-missing': built.ridMissing,
    'unkeyable-event': built.unkeyable,
    'invalid-timestamp': built.invalidTimestamp
  };
  const keyCounts: Record<KeyUnmeasuredReason, number> = {
    'prereq-not-evaluated': 0,
    'session-ended': 0
  };
  const roleRows = new Map<string, RoleAccumulator>();
  let measuredKeys = 0;
  for (const group of built.groups.values()) {
    measuredKeys += classifyGroup({ group, byStream, unmeasuredCounts: keyCounts, roleRows });
  }
  const roles = buildRoles(roleRows);
  const unmeasured: FirstPassUnmeasuredSets = {
    events: buildUnmeasured(eventCounts, UNMEASURED_EVENT_ORDER),
    keys: buildUnmeasured(keyCounts, UNMEASURED_KEY_ORDER)
  };
  return {
    signal: FIRST_PASS_SIGNAL,
    spec,
    window: {
      ...input.scope,
      streams: input.streams.length,
      events: ordered.length
    },
    measured: { events: built.measurableEvents, keys: measuredKeys },
    unmeasured,
    roles,
    verdict: computeVerdict({
      measuredKeys,
      unmeasuredKeyCount: keyCounts['prereq-not-evaluated'] + keyCounts['session-ended'],
      roles,
      baseline: input.baseline ?? null,
      spec
    })
  };
}
