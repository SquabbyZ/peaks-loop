/**
 * `src/services/observability/first-pass-types.ts`
 *
 * The artifact, stream and baseline shapes of the role first-pass projection.
 * Split out so the projection's algorithm and these declarations each stay
 * under the file-size cap; the projection re-exports every name, so importers
 * keep resolving them from `first-pass-projection.js`.
 */

import type { ObservabilityEvent } from './observability-service.js';
import type { FirstPassSpec } from './first-pass-spec.js';

export type FirstPassUnmeasuredReason =
  | 'rid-missing'
  | 'unkeyable-event'
  | 'invalid-timestamp'
  | 'prereq-not-evaluated'
  | 'session-ended';

export type FirstPassStream = {
  readonly streamId: string;
  readonly events: readonly ObservabilityEvent[];
};

/** The caller's window scope; the projection adds the measured counts. */
export type FirstPassWindowScope = {
  readonly from: string | null;
  readonly to: string | null;
  readonly sessionId?: string;
};

export type FirstPassWindow = FirstPassWindowScope & {
  readonly streams: number;
  readonly events: number;
};

export type FirstPassBlockedArtifact = {
  readonly path: string;
  readonly ownerSkill: string | null;
  readonly count: number;
};

export type FirstPassRoleRow = {
  readonly role: string;
  readonly keys: number;
  readonly firstPass: number;
  readonly blocked: number;
  readonly firstPassRate: number;
  readonly blockedArtifacts: FirstPassBlockedArtifact[];
};

export type FirstPassMeasured = {
  /**
   * Keyable events (they carry a `sliceRid` and a `detail.to`) that carry a
   * usable boolean `prereqOk`.
   */
  readonly events: number;
  /** Keys with at least one such event; the first-pass denominator. */
  readonly keys: number;
};

export type FirstPassUnmeasured = {
  readonly reason: FirstPassUnmeasuredReason;
  readonly count: number;
};

/**
 * Unmeasured counts split by unit. Event-level rows cannot form a key at all
 * (no rid, no `detail.to`, no valid timestamp); key-level rows are keys the
 * projection could form but could not measure. Only key-level rows enter the
 * verdict's unmeasured share.
 */
export type FirstPassUnmeasuredSets = {
  readonly events: readonly FirstPassUnmeasured[];
  readonly keys: readonly FirstPassUnmeasured[];
};

export type FirstPassVerdict = 'improve' | 'hold' | 'insufficient-data';

/** The prior artifact's role rows, reduced to what a delta needs. */
export type FirstPassBaselineRole = {
  readonly role: string;
  readonly keys: number;
  readonly firstPassRate: number;
};

export type FirstPassBaseline = {
  readonly roles: readonly FirstPassBaselineRole[];
};

export type FirstPassArtifact = {
  readonly signal: 'role-first-pass';
  readonly spec: FirstPassSpec;
  readonly window: FirstPassWindow;
  readonly measured: FirstPassMeasured;
  readonly unmeasured: FirstPassUnmeasuredSets;
  readonly roles: FirstPassRoleRow[];
  readonly verdict: FirstPassVerdict;
};

export type FirstPassProjectionInput = {
  readonly streams: readonly FirstPassStream[];
  readonly scope: FirstPassWindowScope;
  readonly spec?: FirstPassSpec;
  readonly baseline?: FirstPassBaseline | null;
};
