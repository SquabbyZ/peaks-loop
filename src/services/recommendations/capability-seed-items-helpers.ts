import type { CapabilityItem } from './recommendation-types.js';

/**
 * The positional fields of one catalog row. A single labeled-tuple parameter
 * keeps the catalog call sites compact without exceeding the repo's parameter
 * limit.
 */
export type CapabilitySeed = readonly [
  capabilityId: string,
  sourceId: string,
  name: string,
  itemType: CapabilityItem['itemType'],
  category: string,
  audience: string[],
  riskLevel: CapabilityItem['riskLevel'],
  fallbackMode: string,
  nextAction: string,
  displayNameEn: string,
  displayNameZh: string,
  descriptionEn: string,
  descriptionZh: string
];

/** Build one seed capability entry from its positional fields. */
export function capability(seed: CapabilitySeed): CapabilityItem {
  const [
    capabilityId,
    sourceId,
    name,
    itemType,
    category,
    audience,
    riskLevel,
    fallbackMode,
    nextAction,
    displayNameEn,
    displayNameZh,
    descriptionEn,
    descriptionZh
  ] = seed;
  return {
    capabilityId,
    sourceId,
    name,
    itemType,
    category,
    workflows: ['capability-map'],
    audience,
    riskLevel,
    fallback: {
      mode: fallbackMode,
      qualityImpact: fallbackMode.startsWith('peaks-') ? 'same' : 'lower',
      nextAction
    },
    presentation: {
      displayName: { en: displayNameEn, 'zh-CN': displayNameZh },
      description: { en: descriptionEn, 'zh-CN': descriptionZh }
    }
  };
}
