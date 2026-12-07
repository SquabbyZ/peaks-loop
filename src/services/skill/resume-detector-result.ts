/**
 * `src/services/skill/resume-detector-result.ts`
 *
 * Small constructors for each resume classification shape, so the detector's
 * decision branches stay readable. Split out of `resume-detector.ts` in the
 * size-debt batch: every field value matches the former inline object literals.
 */
import type { InFlightState, ResumeClassification, ResumePoint } from './resume-detector-types.js';

export function freshResult(abandonedCount: number, usedLegacyPath: boolean): ResumeClassification {
  return {
    kind: 'fresh',
    point: null,
    state: null,
    missingArtifacts: [],
    warnings: [],
    abandonedRequestCount: abandonedCount,
    usedLegacyPath
  };
}

export function completeResult(
  abandonedCount: number,
  usedLegacyPath: boolean
): ResumeClassification {
  return {
    kind: 'complete',
    point: null,
    state: null,
    missingArtifacts: [],
    warnings: [],
    abandonedRequestCount: abandonedCount,
    usedLegacyPath
  };
}

export function inFlightResult(
  state: InFlightState,
  abandonedCount: number,
  usedLegacyPath: boolean
): ResumeClassification {
  return {
    kind: 'in-flight',
    point: null,
    state,
    missingArtifacts: [],
    warnings: [],
    abandonedRequestCount: abandonedCount,
    usedLegacyPath
  };
}

export function resumeResult(input: {
  point: ResumePoint;
  missingArtifacts: string[];
  warnings: string[];
  abandonedCount: number;
  usedLegacyPath: boolean;
}): ResumeClassification {
  return {
    kind: 'resume',
    point: input.point,
    state: null,
    missingArtifacts: input.missingArtifacts,
    warnings: input.warnings,
    abandonedRequestCount: input.abandonedCount,
    usedLegacyPath: input.usedLegacyPath
  };
}
