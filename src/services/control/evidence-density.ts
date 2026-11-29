import type { EvidenceDensity, FailureCost } from './control-contract-types.js';

export interface RetroThreshold {
  readonly minEscapeSlices: number;
  readonly minHumanInterventions: number;
}

export function deriveEvidenceDensity(cost: FailureCost): EvidenceDensity {
  switch (cost) {
    case 'reversible':
      return 'post-hoc-sample';
    case 'needs-discovery':
      return 'pre-and-post';
    case 'irreversible':
      return 'pre-independent-full';
    default: {
      const never: never = cost;
      return never;
    }
  }
}

export function deriveRetroThreshold(cost: FailureCost): RetroThreshold {
  switch (cost) {
    case 'reversible':
      return { minEscapeSlices: 3, minHumanInterventions: 2 };
    case 'needs-discovery':
      return { minEscapeSlices: 2, minHumanInterventions: 1 };
    case 'irreversible':
      return { minEscapeSlices: 1, minHumanInterventions: 0 };
    default: {
      const never: never = cost;
      return never;
    }
  }
}
