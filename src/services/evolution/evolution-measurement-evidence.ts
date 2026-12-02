/**
 * `src/services/evolution/evolution-measurement-evidence.ts`
 *
 * The service-boundary check behind "a policy target requires measured
 * scores". The CLI writes a measurement marker into both proposal snapshots;
 * the service cannot read the benchmark files, so it verifies only that the
 * marker has the shape a verified measurement produces. The CLI verifies the
 * ids, phases and hashes against the files before calling. The shape is shared
 * with the evaluate-side reader, so a marker accepted here cannot later be
 * rejected there as malformed.
 */

import { EvolutionIntegrityError } from './evolution-errors.js';
import type { EvolutionProposalInput } from './evolution-types.js';

/** The hash-bound evidence marker a measured proposal records in a snapshot. */
export type RecordedMeasurement = {
  readonly benchmarkId: string;
  readonly score: number;
  readonly hash: string;
  readonly path: string;
  readonly benchmarkHash: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isHash(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
}

/** The one shape both the service boundary and the evaluate reader accept. */
export function isRecordedMeasurement(value: unknown): value is RecordedMeasurement {
  if (!isRecord(value)) return false;
  const benchmarkId = value['benchmarkId'];
  const score = value['score'];
  const path = value['path'];
  return (
    typeof benchmarkId === 'string' &&
    benchmarkId.length > 0 &&
    typeof score === 'number' &&
    Number.isFinite(score) &&
    isHash(value['hash']) &&
    typeof path === 'string' &&
    path.length > 0 &&
    isHash(value['benchmarkHash'])
  );
}

function hasMeasurementMarker(snapshot: Record<string, unknown>): boolean {
  return isRecordedMeasurement(snapshot['measurement']);
}

/** Throw when a policy proposal carries no measured evidence in its snapshots. */
export function assertPolicyMeasurementEvidence(input: EvolutionProposalInput): void {
  if (input.target_kind !== 'policy') return;
  if (
    hasMeasurementMarker(input.before_snapshot ?? {}) &&
    hasMeasurementMarker(input.after_snapshot ?? {})
  ) {
    return;
  }
  throw new EvolutionIntegrityError(
    'EVOLUTION_POLICY_REQUIRES_MEASUREMENT',
    "target_kind 'policy' requires measured scores from a frozen benchmark; a self-reported before_score/after_score is refused",
    [
      {
        path: 'before_snapshot.measurement',
        message: 'policy proposals must carry measured evidence in both snapshots'
      }
    ]
  );
}
