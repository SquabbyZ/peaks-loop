// tests/unit/services/workflow/workflow-autonomous-capability.test.ts
//
// Direct coverage for the autonomous capability-plan projection over the real
// seed capability catalog: source ordering, policy, surface summary tallying,
// trust levels, purpose preservation and installed-capability activation.
//
// Dimensions covered: behavior, integration, render, a11y.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { createCapabilityPlan } from '../../../../src/services/workflow/workflow-autonomous-capability.js';
import { createCapabilityMapPlan } from '../../../../src/services/recommendations/capability-map-service.js';
import type { AutonomousWorkflowRequest } from '../../../../src/services/workflow/workflow-autonomous-types.js';
import type { CapabilitySurface } from '../../../../src/services/workflow/workflow-autonomous-types.js';

declareDimensions('tests/unit/services/workflow/workflow-autonomous-capability.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const LISTED_PURPOSES = new Set([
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

const CURATED_SOURCES = new Set([
  'everything-claude-code',
  'superpowers',
  'openspec',
  'gstack',
  'impeccable',
  'andrej-karpathy-skills',
  'mattpocock-skills'
]);

interface RequestExtras {
  workspace?: { installedCapabilityIds?: string[] };
}

function makeRequest(extras: RequestExtras = {}): AutonomousWorkflowRequest {
  const base = {
    mode: 'code',
    sessionId: 'sess-cap',
    goal: 'goal-cap',
    dryRun: true,
    ...extras
  };
  return base as unknown as AutonomousWorkflowRequest;
}

describe('behavior — catalog projection and trust levels', () => {
  it('when named catalog items are projected, should map purpose, surface, trust and activation', () => {
    // given: the real seed catalog projected into a capability plan
    // when: specific candidates are read
    // then: each candidate carries the expected projection fields
    const plan = createCapabilityPlan(makeRequest());
    const byId = new Map(plan.candidates.map((candidate) => [candidate.id, candidate]));
    expect(byId.get('everything-claude-code.code-review-agent')).toEqual({
      id: 'everything-claude-code.code-review-agent',
      source: 'everything-claude-code',
      purpose: 'code-review',
      surface: 'expert',
      kind: 'expert',
      sourceType: 'agent',
      trustLevel: 'user-curated',
      activation: 'not-active',
      risk: ['low']
    });
    expect(byId.get('everything-claude-code.language-standards')).toMatchObject({
      purpose: 'coding-standards',
      surface: 'plugin',
      kind: 'plugin',
      sourceType: 'rule',
      trustLevel: 'user-curated',
      activation: 'not-active'
    });
    expect(byId.get('playwright-mcp.browser-validation')).toMatchObject({
      source: 'playwright-mcp',
      purpose: 'browser-validation',
      surface: 'mcp',
      kind: 'mcp',
      sourceType: 'mcp',
      trustLevel: 'third-party',
      activation: 'needs-credentials'
    });
    expect(byId.get('context7.docs-lookup')).toMatchObject({
      purpose: 'docs-lookup',
      surface: 'mcp',
      trustLevel: 'third-party',
      activation: 'needs-credentials'
    });
  });

  it('when candidates come from curated or unknown sources, should assign user-curated and third-party trust', () => {
    // given: the real catalog candidates excluding the appended local capability
    // when: trustLevel is inspected per candidate source
    // then: curated names and ruflo-* prefixes are user-curated while others are third-party
    const plan = createCapabilityPlan(makeRequest());
    const catalogCandidates = plan.candidates.filter(
      (candidate) => candidate.id !== 'local-peaks-skills'
    );
    for (const candidate of catalogCandidates) {
      const expected =
        CURATED_SOURCES.has(candidate.source) || candidate.source.startsWith('ruflo-')
          ? 'user-curated'
          : 'third-party';
      expect(candidate.trustLevel).toBe(expected);
    }
    expect(catalogCandidates.some((candidate) => candidate.trustLevel === 'user-curated')).toBe(
      true
    );
    expect(catalogCandidates.some((candidate) => candidate.trustLevel === 'third-party')).toBe(
      true
    );
  });

  it('when a catalog item category is listed or unlisted, should preserve listed purposes and default others', () => {
    // given: the real catalog items and their projected candidates
    // when: each candidate purpose is compared to its source item category
    // then: listed categories pass through and unlisted non-mcp categories default to workflow-guidance
    const catalog = createCapabilityMapPlan({});
    const plan = createCapabilityPlan(makeRequest());
    const byId = new Map(plan.candidates.map((candidate) => [candidate.id, candidate]));
    let unlistedSeen = 0;
    for (const item of catalog.items) {
      const expected = LISTED_PURPOSES.has(item.category) ? item.category : 'workflow-guidance';
      if (!LISTED_PURPOSES.has(item.category)) unlistedSeen += 1;
      expect(byId.get(item.capabilityId)?.purpose).toBe(expected);
    }
    expect(unlistedSeen).toBeGreaterThan(0);
  });
});

describe('integration — installed capability ids', () => {
  it('when workspace installed ids name capabilities, should mark just those candidates available', () => {
    // given: installed ids for one mcp capability and one agent capability
    // when: createCapabilityPlan runs for an empty workspace and the installed workspace
    // then: only the installed candidates switch to available
    const base = createCapabilityPlan(makeRequest({ workspace: { installedCapabilityIds: [] } }));
    const installed = createCapabilityPlan(
      makeRequest({
        workspace: {
          installedCapabilityIds: [
            'playwright-mcp.browser-validation',
            'everything-claude-code.code-review-agent'
          ]
        }
      })
    );
    const installedById = new Map(
      installed.candidates.map((candidate) => [candidate.id, candidate])
    );
    expect(installedById.get('playwright-mcp.browser-validation')?.activation).toBe('available');
    expect(installedById.get('everything-claude-code.code-review-agent')?.activation).toBe(
      'available'
    );
    expect(installedById.get('context7.docs-lookup')?.activation).toBe('needs-credentials');
    expect(installedById.get('agent-browser.browser-agent')?.activation).toBe('not-active');
    expect(installed.candidates).toHaveLength(base.candidates.length);
    expect(installed.surfaceSummary).toEqual(base.surfaceSummary);
    expect(
      base.candidates
        .filter((candidate) => candidate.id !== 'local-peaks-skills')
        .some((candidate) => candidate.activation === 'available')
    ).toBe(false);
  });

  it('when no workspace is supplied, should project every candidate as uninstalled', () => {
    // given: requests with no workspace field and with an empty id list
    // when: createCapabilityPlan runs for both
    // then: both produce identical candidate lists with no available entries
    const noWorkspace = createCapabilityPlan(makeRequest());
    const emptyWorkspace = createCapabilityPlan(
      makeRequest({ workspace: { installedCapabilityIds: [] } })
    );
    expect(noWorkspace.candidates).toEqual(emptyWorkspace.candidates);
    expect(
      noWorkspace.candidates
        .filter((candidate) => candidate.id !== 'local-peaks-skills')
        .every((candidate) => candidate.activation !== 'available')
    ).toBe(true);
  });
});

describe('render — sources, policy and surface tally', () => {
  it('when createCapabilityPlan returns, should expose ordered sources and the fixed policy list', () => {
    // given: a default autonomous request
    // when: createCapabilityPlan runs
    // then: sources start with the three fixed docs and stay unique; policy and surfaces are exact
    const plan = createCapabilityPlan(makeRequest());
    expect(plan.sources.slice(0, 3)).toEqual([
      'docs/accessRepo.md',
      'docs/mcpServer.md',
      'skills/*/SKILL.md'
    ]);
    expect(new Set(plan.sources).size).toBe(plan.sources.length);
    expect(plan.sources).toContain('everything-claude-code');
    expect(plan.policy).toEqual([
      'reuse-curated-capabilities-before-custom-build',
      'plan-capability-use-before-activation',
      'require-explicit-approval-for-install-credentials-network-or-settings-mutation'
    ]);
    expect(plan.surfaces).toEqual(['skill', 'mcp', 'plugin', 'expert']);
  });

  it('when candidates are counted by surface, should match surfaceSummary and append local-peaks-skills', () => {
    // given: the real seed catalog
    // when: createCapabilityPlan runs
    // then: the candidate count is items plus local, summary tallies match, and local is appended last
    const catalog = createCapabilityMapPlan({});
    const plan = createCapabilityPlan(makeRequest());
    expect(plan.candidates).toHaveLength(catalog.items.length + 1);
    const counts: Record<CapabilitySurface, number> = { skill: 0, mcp: 0, plugin: 0, expert: 0 };
    for (const candidate of plan.candidates) {
      counts[candidate.surface] += 1;
      expect(candidate.kind).toBe(candidate.surface);
    }
    expect(plan.surfaceSummary).toEqual(counts);
    expect(plan.candidates.at(-1)).toEqual({
      id: 'local-peaks-skills',
      source: 'skills/*/SKILL.md',
      purpose: 'workflow-methodology',
      surface: 'skill',
      kind: 'skill',
      sourceType: 'skill',
      trustLevel: 'local',
      activation: 'available',
      risk: ['local-skill-boundary-misuse']
    });
  });
});

describe('a11y — plain candidate vocabulary', () => {
  it('when candidates are projected, should expose readable activation and risk arrays', () => {
    // given: the real catalog projection
    // when: activation and risk fields are inspected
    // then: activation stays within the four plain labels and risk is a single-element array
    const plan = createCapabilityPlan(makeRequest());
    const allowed = new Set(['available', 'needs-install', 'needs-credentials', 'not-active']);
    for (const candidate of plan.candidates) {
      expect(allowed.has(candidate.activation)).toBe(true);
      expect(Array.isArray(candidate.risk)).toBe(true);
      expect(candidate.risk).toHaveLength(1);
    }
  });
});
