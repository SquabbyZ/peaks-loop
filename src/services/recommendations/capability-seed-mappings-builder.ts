import type {
  CapabilityLandingKind,
  CapabilityLandingMapping,
  CapabilitySourceGroup
} from './recommendation-types.js';

export type MappingInput = {
  capabilityId: string;
  sourceId: string;
  sourceGroup: CapabilitySourceGroup;
  landingKind: CapabilityLandingKind;
  target: string;
  guidance: string;
  commandPreview?: string;
  skillName?: string;
};

export function mapping(input: MappingInput): CapabilityLandingMapping {
  return { ...input, dryRunOnly: true };
}
