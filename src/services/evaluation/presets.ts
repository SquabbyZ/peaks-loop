/**
 * The six evaluation presets: the dimensions each preset scores, in report order,
 * and the weight each dimension carries. Every preset's weights sum to 100, which
 * is what makes `sum(score * weight) / 5` a total on the 0..100 scale.
 */

export const EVALUATION_PRESET_IDS = [
  'product',
  'design',
  'engineering',
  'data',
  'ops',
  'business'
] as const;

export type EvaluationPresetId = (typeof EVALUATION_PRESET_IDS)[number];

export type EvaluationDimensionSpec = {
  readonly id: string;
  readonly weight: number;
};

/* eslint-disable no-magic-numbers -- the preset weights are a declared table, not arithmetic. */
export const PRESET_DIMENSIONS: Record<EvaluationPresetId, readonly EvaluationDimensionSpec[]> = {
  product: [
    { id: 'job_clarity', weight: 20 },
    { id: 'segment', weight: 15 },
    { id: 'wedge', weight: 15 },
    { id: 'pmf_evidence', weight: 20 },
    { id: 'positioning', weight: 15 },
    { id: 'feasibility', weight: 15 }
  ],
  design: [
    { id: 'hierarchy', weight: 20 },
    { id: 'density', weight: 15 },
    { id: 'states', weight: 15 },
    { id: 'spacing', weight: 15 },
    { id: 'type', weight: 10 },
    { id: 'color', weight: 10 },
    { id: 'alignment', weight: 10 },
    { id: 'accessibility', weight: 5 }
  ],
  engineering: [
    { id: 'boundaries', weight: 20 },
    { id: 'tests', weight: 20 },
    { id: 'security', weight: 15 },
    { id: 'performance', weight: 15 },
    { id: 'operability', weight: 15 },
    { id: 'maintainability', weight: 15 }
  ],
  data: [
    { id: 'model_integrity', weight: 20 },
    { id: 'access_patterns', weight: 15 },
    { id: 'migrations', weight: 20 },
    { id: 'tenancy_audit', weight: 15 },
    { id: 'backup_dr', weight: 15 },
    { id: 'data_contracts', weight: 15 }
  ],
  ops: [
    { id: 'slo', weight: 20 },
    { id: 'observability', weight: 20 },
    { id: 'deploy_rollback', weight: 20 },
    { id: 'incident', weight: 15 },
    { id: 'security_supply_chain', weight: 15 },
    { id: 'cost', weight: 10 }
  ],
  business: [
    { id: 'icp', weight: 15 },
    { id: 'positioning', weight: 20 },
    { id: 'pricing', weight: 20 },
    { id: 'gtm', weight: 20 },
    { id: 'unit_economics', weight: 15 },
    { id: 'retention', weight: 10 }
  ]
};
/* eslint-enable no-magic-numbers */

/** The preset's dimension table, or `undefined` when the preset is unknown. */
export function presetDimensions(preset: EvaluationPresetId): readonly EvaluationDimensionSpec[] {
  return PRESET_DIMENSIONS[preset];
}

/** True only for a value naming one of the six presets. */
export function isEvaluationPreset(value: unknown): value is EvaluationPresetId {
  return typeof value === 'string' && (EVALUATION_PRESET_IDS as readonly string[]).includes(value);
}
