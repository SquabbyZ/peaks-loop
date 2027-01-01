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

const LOCAL_TRUST_SOURCES = new Set(['skills/*/SKILL.md', 'local-peaks-skills']);
const USER_CURATED_TRUST_SOURCES = new Set([
  'superpowers',
  'openspec',
  'gstack',
  'impeccable',
  'andrej-karpathy-skills',
  'mattpocock-skills'
]);
const USER_CURATED_TRUST_PREFIXES = ['everything-claude-code', 'ruflo-'];

const IDENTITY_PURPOSE_CATEGORIES: ReadonlySet<string> = new Set([
  'browser-validation',
  'browser-debug',
  'design-context',
  'code-search',
  'database-inspection',
  'browser-agent',
  'docs-lookup',
  'design-source',
  'code-review',
  'security-review',
  'coding-standards',
  'worker-guidance',
  'memory',
  'context-management',
  'ui-components',
  'spec-workflow',
  'repo-intelligence',
  'openspec',
  'workflow-methodology',
  'workflow-reference',
  'workflow-guidance',
  'product-guidance',
  'design-reference',
  'ui-reference',
  'engineering-guidance',
  'typescript-guidance',
  'quality-guidance',
  'skill-pack',
  'external-skill',
  'design-critique',
  'design-guidance',
  'cloud-skill-pack'
]);

function getCapabilityTrustLevel(sourceId: string): CapabilityTrustLevel {
  if (LOCAL_TRUST_SOURCES.has(sourceId)) {
    return 'local';
  }

  if (
    USER_CURATED_TRUST_SOURCES.has(sourceId) ||
    USER_CURATED_TRUST_PREFIXES.some((prefix) => sourceId.startsWith(prefix))
  ) {
    return 'user-curated';
  }

  return 'third-party';
}

function getCapabilityPurpose(item: {
  category: string;
  itemType: CapabilityItemType;
}): CapabilityPurpose {
  if (IDENTITY_PURPOSE_CATEGORIES.has(item.category)) {
    return item.category as CapabilityPurpose;
  }
  return item.itemType === 'mcp' ? 'docs-lookup' : 'workflow-guidance';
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
