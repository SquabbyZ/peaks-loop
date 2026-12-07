/**
 * Capability-plan projection for the autonomous workflow plan. Kept beside
 * `workflow-autonomous-service.ts`, which imports `createCapabilityPlan`.
 */

import { createCapabilityMapPlan } from '../recommendations/capability-map-service.js';
import type { CapabilityItemType } from '../recommendations/recommendation-types.js';
import {
  CAPABILITY_SURFACES,
  createCapabilitySurfaceSummary,
  getCapabilityActivation,
  getCapabilitySurface,
  uniqueStrings
} from './workflow-autonomous-helpers.js';
import type {
  AutonomousCapabilityPlan,
  AutonomousWorkflowRequest,
  CapabilityCandidate,
  CapabilityPurpose,
  CapabilityTrustLevel
} from './workflow-autonomous-types.js';

function getCapabilityTrustLevel(sourceId: string): CapabilityTrustLevel {
  if (sourceId === 'skills/*/SKILL.md' || sourceId === 'local-peaks-skills') {
    return 'local';
  }

  if (
    sourceId.startsWith('everything-claude-code') ||
    sourceId.startsWith('ruflo-') ||
    sourceId === 'superpowers' ||
    sourceId === 'openspec' ||
    sourceId === 'gstack' ||
    sourceId === 'impeccable' ||
    sourceId === 'andrej-karpathy-skills' ||
    sourceId === 'mattpocock-skills'
  ) {
    return 'user-curated';
  }

  return 'third-party';
}

function getCapabilityPurpose(item: {
  category: string;
  itemType: CapabilityItemType;
}): CapabilityPurpose {
  switch (item.category) {
    case 'browser-validation':
    case 'browser-debug':
    case 'design-context':
    case 'code-search':
    case 'database-inspection':
    case 'browser-agent':
    case 'docs-lookup':
    case 'design-source':
    case 'code-review':
    case 'security-review':
    case 'coding-standards':
    case 'worker-guidance':
    case 'memory':
    case 'context-management':
    case 'ui-components':
    case 'spec-workflow':
    case 'repo-intelligence':
    case 'openspec':
    case 'workflow-methodology':
    case 'workflow-reference':
    case 'workflow-guidance':
    case 'product-guidance':
    case 'design-reference':
    case 'ui-reference':
    case 'engineering-guidance':
    case 'typescript-guidance':
    case 'quality-guidance':
    case 'skill-pack':
    case 'external-skill':
    case 'design-critique':
    case 'design-guidance':
    case 'cloud-skill-pack':
      return item.category;
    default:
      return item.itemType === 'mcp' ? 'docs-lookup' : 'workflow-guidance';
  }
}

/** Project one catalog item into a planned capability candidate. */
function toCapabilityCandidate(
  item: ReturnType<typeof createCapabilityMapPlan>['items'][number],
  catalogPlan: ReturnType<typeof createCapabilityMapPlan>,
  surfaceSummary: ReturnType<typeof createCapabilitySurfaceSummary>
): CapabilityCandidate {
  const surface = getCapabilitySurface(item.itemType);
  const availability = catalogPlan.availability.find(
    (availability) => availability.capabilityId === item.capabilityId
  );
  surfaceSummary[surface] += 1;
  return {
    id: item.capabilityId,
    source: item.sourceId,
    purpose: getCapabilityPurpose(item),
    surface,
    kind: surface,
    sourceType: item.itemType,
    trustLevel: getCapabilityTrustLevel(item.sourceId),
    activation: getCapabilityActivation(availability?.status ?? 'unknown', item.itemType),
    risk: [item.riskLevel] as const
  };
}

/** Always append the local skills-directory capability. */
function appendLocalSkillsCandidate(
  candidates: CapabilityCandidate[],
  surfaceSummary: ReturnType<typeof createCapabilitySurfaceSummary>
): void {
  candidates.push({
    id: 'local-peaks-skills',
    source: 'skills/*/SKILL.md',
    purpose: 'workflow-methodology',
    surface: 'skill',
    kind: 'skill',
    sourceType: 'skill',
    trustLevel: 'local',
    activation: 'available',
    risk: ['local-skill-boundary-misuse'] as const
  });
  surfaceSummary.skill += 1;
}

export function createCapabilityPlan(request: AutonomousWorkflowRequest): AutonomousCapabilityPlan {
  const catalogPlan = createCapabilityMapPlan({
    installedCapabilityIds: request.workspace?.installedCapabilityIds ?? []
  });
  const surfaceSummary = createCapabilitySurfaceSummary();
  const candidates: CapabilityCandidate[] = catalogPlan.items.map((item) =>
    toCapabilityCandidate(item, catalogPlan, surfaceSummary)
  );
  appendLocalSkillsCandidate(candidates, surfaceSummary);

  return {
    sources: uniqueStrings([
      'docs/accessRepo.md',
      'docs/mcpServer.md',
      'skills/*/SKILL.md',
      ...catalogPlan.sources.map((source) => source.sourceId)
    ]),
    policy: [
      'reuse-curated-capabilities-before-custom-build',
      'plan-capability-use-before-activation',
      'require-explicit-approval-for-install-credentials-network-or-settings-mutation'
    ],
    candidates,
    surfaces: [...CAPABILITY_SURFACES],
    surfaceSummary
  };
}
