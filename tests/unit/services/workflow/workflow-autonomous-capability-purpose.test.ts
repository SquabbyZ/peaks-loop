// tests/unit/services/workflow/workflow-autonomous-capability-purpose.test.ts
//
// Controlled-catalog coverage for the autonomous capability-plan projection:
// every listed purpose category, both unlisted defaults (mcp vs non-mcp),
// both local trust spellings, every surface kind and each activation status.
//
// Dimensions covered: behavior, integration, render, a11y.

import { afterEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { createCapabilityPlan } from '../../../../src/services/workflow/workflow-autonomous-capability.js';
import type { AutonomousWorkflowRequest } from '../../../../src/services/workflow/workflow-autonomous-types.js';

const mockState = vi.hoisted(() => ({
  plan: null as null | {
    items: Array<Record<string, unknown>>;
    availability: Array<Record<string, unknown>>;
    sources: Array<Record<string, unknown>>;
  }
}));

vi.mock(
  '../../../../src/services/recommendations/capability-map-service.js',
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import('../../../../src/services/recommendations/capability-map-service.js')
      >();
    return {
      ...actual,
      createCapabilityMapPlan: (options?: Parameters<typeof actual.createCapabilityMapPlan>[0]) =>
        mockState.plan !== null
          ? (mockState.plan as unknown)
          : actual.createCapabilityMapPlan(options)
    };
  }
);

declareDimensions('tests/unit/services/workflow/workflow-autonomous-capability-purpose.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const LISTED = [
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
];

function item(
  capabilityId: string,
  itemType: string,
  category: string,
  sourceId = 'vendor-x'
): Record<string, unknown> {
  return { capabilityId, sourceId, itemType, category, riskLevel: 'low' };
}

function buildFakePlan(): NonNullable<typeof mockState.plan> {
  const items: Array<Record<string, unknown>> = LISTED.map((category) =>
    item(`cat.${category}`, 'skill', category)
  );
  items.push(
    item('unlisted.skill', 'skill', 'mystery-category'),
    item('unlisted.mcp', 'mcp', 'mystery-category'),
    item('mcp.installable', 'mcp', 'docs-lookup'),
    item('agent.one', 'agent', 'code-review'),
    item('rule.one', 'rule', 'coding-standards'),
    item('doc.one', 'doc', 'docs-lookup'),
    item('workflow.one', 'workflow', 'workflow-guidance'),
    item('local.a', 'skill', 'workflow-methodology', 'skills/*/SKILL.md'),
    item('local.b', 'skill', 'workflow-methodology', 'local-peaks-skills')
  );
  const availability = [
    { capabilityId: 'cat.code-review', status: 'available' },
    { capabilityId: 'cat.browser-agent', status: 'installable' },
    { capabilityId: 'mcp.installable', status: 'installable' },
    { capabilityId: 'cat.security-review', status: 'disabled' },
    { capabilityId: 'cat.memory', status: 'unknown' }
  ];
  return { items, availability, sources: [{ sourceId: 'custom-source' }] };
}

function makeRequest(extras: Record<string, unknown> = {}): AutonomousWorkflowRequest {
  const base = {
    mode: 'code',
    sessionId: 'sess-purpose',
    goal: 'goal-purpose',
    dryRun: true,
    ...extras
  };
  return base as unknown as AutonomousWorkflowRequest;
}

afterEach(() => {
  mockState.plan = null;
});

describe('behavior — purpose and trust mapping', () => {
  it('when catalog items cover every purpose category, should preserve listed purposes and default unlisted ones', () => {
    // given: a controlled catalog with all listed categories plus two unlisted items
    // when: createCapabilityPlan runs
    // then: listed categories pass through and unlisted ones default by item type
    mockState.plan = buildFakePlan();
    const plan = createCapabilityPlan(makeRequest());
    const byId = new Map(plan.candidates.map((candidate) => [candidate.id, candidate]));
    for (const category of LISTED) {
      expect(byId.get(`cat.${category}`)?.purpose).toBe(category);
    }
    expect(byId.get('unlisted.skill')?.purpose).toBe('workflow-guidance');
    expect(byId.get('unlisted.mcp')?.purpose).toBe('docs-lookup');
  });

  it('when source ids match local or curated spellings, should classify trust levels', () => {
    // given: items sourced from skills/*/SKILL.md, local-peaks-skills and vendor-x
    // when: createCapabilityPlan projects them alongside the appended local capability
    // then: both local spellings are local, vendor is third-party and the appended local is local
    mockState.plan = buildFakePlan();
    const plan = createCapabilityPlan(makeRequest());
    const byId = new Map(plan.candidates.map((candidate) => [candidate.id, candidate]));
    expect(byId.get('local.a')?.trustLevel).toBe('local');
    expect(byId.get('local.b')?.trustLevel).toBe('local');
    expect(byId.get('unlisted.skill')?.trustLevel).toBe('third-party');
    expect(byId.get('local-peaks-skills')?.trustLevel).toBe('local');
  });
});

describe('integration — availability and activation mapping', () => {
  it('when availability entries carry each status, should map activation by status and item type', () => {
    // given: availability rows for available, installable, disabled and unknown
    // when: createCapabilityPlan runs
    // then: activation follows status and mcp-vs-other item type
    mockState.plan = buildFakePlan();
    const plan = createCapabilityPlan(makeRequest());
    const byId = new Map(plan.candidates.map((candidate) => [candidate.id, candidate]));
    expect(byId.get('cat.code-review')?.activation).toBe('available');
    expect(byId.get('cat.browser-agent')?.activation).toBe('needs-install');
    expect(byId.get('mcp.installable')?.activation).toBe('needs-credentials');
    expect(byId.get('cat.security-review')?.activation).toBe('not-active');
    expect(byId.get('cat.memory')?.activation).toBe('not-active');
  });

  it('when an item has no availability row, should fall back to unknown activation by item type', () => {
    // given: catalog items absent from the availability array
    // when: createCapabilityPlan runs
    // then: missing rows default to not-active for skills and needs-credentials for mcp
    mockState.plan = buildFakePlan();
    const plan = createCapabilityPlan(makeRequest());
    const byId = new Map(plan.candidates.map((candidate) => [candidate.id, candidate]));
    expect(byId.get('unlisted.skill')?.activation).toBe('not-active');
    expect(byId.get('unlisted.mcp')?.activation).toBe('needs-credentials');
  });
});

describe('render — sources, surfaces and summary', () => {
  it('when a controlled plan is projected, should return the fixed sources, policy, surfaces and tallies', () => {
    // given: a fake plan with one source and one item per surface kind
    // when: createCapabilityPlan runs
    // then: sources append the custom source, surfaces stay fixed and summary matches surfaces
    mockState.plan = buildFakePlan();
    const plan = createCapabilityPlan(makeRequest());
    expect(plan.sources).toEqual([
      'docs/accessRepo.md',
      'docs/mcpServer.md',
      'skills/*/SKILL.md',
      'custom-source'
    ]);
    expect(plan.policy).toHaveLength(3);
    expect(plan.surfaces).toEqual(['skill', 'mcp', 'plugin', 'expert']);
    expect(plan.candidates).toHaveLength(mockState.plan.items.length + 1);
    const byId = new Map(plan.candidates.map((candidate) => [candidate.id, candidate]));
    expect(byId.get('cat.code-review')?.surface).toBe('skill');
    expect(byId.get('mcp.installable')?.surface).toBe('mcp');
    expect(byId.get('agent.one')?.surface).toBe('expert');
    expect(byId.get('rule.one')?.surface).toBe('plugin');
    expect(byId.get('doc.one')?.surface).toBe('plugin');
    expect(byId.get('workflow.one')?.surface).toBe('plugin');
    const counts = { skill: 0, mcp: 0, plugin: 0, expert: 0 };
    for (const candidate of plan.candidates) counts[candidate.surface] += 1;
    expect(plan.surfaceSummary).toEqual(counts);
    expect(plan.candidates.at(-1)?.id).toBe('local-peaks-skills');
  });
});

describe('a11y — plain activation vocabulary', () => {
  it('when candidates are projected from the controlled catalog, should expose only plain activation labels', () => {
    // given: the controlled catalog projection
    // when: activation and risk fields are inspected
    // then: every activation is one of the four plain labels and risk carries one string
    mockState.plan = buildFakePlan();
    const plan = createCapabilityPlan(makeRequest());
    const allowed = new Set(['available', 'needs-install', 'needs-credentials', 'not-active']);
    for (const candidate of plan.candidates) {
      expect(allowed.has(candidate.activation)).toBe(true);
      expect(candidate.risk).toHaveLength(1);
    }
  });
});
