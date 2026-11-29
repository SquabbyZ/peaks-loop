export type ControlledQuantity = 'correctness' | 'information-gain';

export type FailureCost = 'reversible' | 'needs-discovery' | 'irreversible';

export type EvidenceDensity = 'post-hoc-sample' | 'pre-and-post' | 'pre-independent-full';

export interface ControlContract {
  readonly lane: string;
  readonly controlledQuantity: ControlledQuantity;
  readonly constraint: string;
  readonly failureCost: FailureCost;
  readonly evidenceDensity: EvidenceDensity;
  readonly declaredAt: string;
  readonly criteriaSetVersion: string;
}
