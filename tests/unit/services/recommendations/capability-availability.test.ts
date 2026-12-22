// tests/unit/services/recommendations/capability-availability.test.ts
//
// Behaviour coverage for resolveCapabilityAvailability: item-type to
// availability-type mapping, missing-status classification, installed
// detection, install plans, and the rendered availability record.
//
// Dimensions covered: behavior, render, integration, a11y.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { resolveCapabilityAvailability } from '../../../../src/services/recommendations/capability-availability.js';
import type {
  CapabilityItem,
  CapabilityItemType
} from '../../../../src/services/recommendations/recommendation-types.js';

declareDimensions('tests/unit/services/recommendations/capability-availability.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

function makeItem(
  capabilityId: string,
  itemType: CapabilityItemType,
  overrides: Partial<CapabilityItem> = {}
): CapabilityItem {
  return {
    capabilityId,
    sourceId: 'source-1',
    name: `name-${capabilityId}`,
    itemType,
    category: 'analysis',
    workflows: ['code-review'],
    audience: ['developer'],
    riskLevel: 'low',
    fallback: { mode: 'manual', qualityImpact: 'slower' },
    presentation: {
      displayName: { en: capabilityId },
      description: { en: `description for ${capabilityId}` }
    },
    ...overrides
  };
}

describe('behavior — availability type mapping', () => {
  it('when each item type is resolved, should map mcp, agent and cli directly and default every other type to skill', () => {
    // given: one capability of each item type
    // when: availability is resolved
    // then: mcp/agent/cli keep their names and every other type maps to skill
    const items = [
      makeItem('a-mcp', 'mcp'),
      makeItem('b-agent', 'agent'),
      makeItem('c-cli', 'cli'),
      makeItem('d-skill', 'skill'),
      makeItem('e-rule', 'rule'),
      makeItem('f-hook', 'hook'),
      makeItem('g-template', 'template'),
      makeItem('h-workflow', 'workflow'),
      makeItem('i-doc', 'doc')
    ];
    const resolved = resolveCapabilityAvailability(items);
    expect(resolved.map((entry) => [entry.capabilityId, entry.type])).toEqual([
      ['a-mcp', 'mcp'],
      ['b-agent', 'agent'],
      ['c-cli', 'cli'],
      ['d-skill', 'skill'],
      ['e-rule', 'skill'],
      ['f-hook', 'skill'],
      ['g-template', 'skill'],
      ['h-workflow', 'skill'],
      ['i-doc', 'skill']
    ]);
  });
});

describe('behavior — missing status and install plans', () => {
  it('when a missing item is installable, should mark it installable and offer an available install plan', () => {
    // given: missing mcp, skill and agent items
    // when: availability is resolved without installed ids
    // then: each is installable with an available plan requiring approval
    const resolved = resolveCapabilityAvailability([
      makeItem('a-mcp', 'mcp'),
      makeItem('b-skill', 'skill'),
      makeItem('c-agent', 'agent')
    ]);
    for (const entry of resolved) {
      expect(entry.status).toBe('installable');
      expect(entry.installPlan).toEqual({ available: true, requiresApproval: true });
    }
  });

  it('when a missing cli item is resolved, should mark it unknown with an unavailable install plan', () => {
    // given: a missing cli capability
    // when: availability is resolved
    // then: its status is unknown and the install plan is unavailable
    const [entry] = resolveCapabilityAvailability([makeItem('cli-one', 'cli')]);
    expect(entry?.status).toBe('unknown');
    expect(entry?.installPlan).toEqual({ available: false, requiresApproval: true });
  });

  it('when an item type is neither mcp, skill, agent nor cli, should treat its missing status as unknown', () => {
    // given: missing rule and doc capabilities
    // when: availability is resolved
    // then: both classify as unknown with an unavailable plan
    const resolved = resolveCapabilityAvailability([
      makeItem('rule-one', 'rule'),
      makeItem('doc-one', 'doc')
    ]);
    expect(resolved.map((entry) => entry.status)).toEqual(['unknown', 'unknown']);
    expect(resolved.map((entry) => entry.installPlan?.available)).toEqual([false, false]);
  });

  it('when a capability id is installed, should report available and omit the install plan', () => {
    // given: a cli and an mcp item whose ids are both installed
    // when: availability is resolved with those installed ids
    // then: both are available and carry no installPlan property
    const resolved = resolveCapabilityAvailability(
      [makeItem('cli-one', 'cli'), makeItem('mcp-one', 'mcp')],
      { installedCapabilityIds: ['cli-one', 'mcp-one'] }
    );
    for (const entry of resolved) {
      expect(entry.status).toBe('available');
      expect('installPlan' in entry).toBe(false);
    }
  });

  it('when options is an empty object, should behave like no installed ids', () => {
    // given: an empty options object
    // when: availability is resolved
    // then: the item is treated as missing
    const resolved = resolveCapabilityAvailability([makeItem('mcp-one', 'mcp')], {});
    expect(resolved[0]?.status).toBe('installable');
    expect(resolved[0]?.installPlan).toEqual({ available: true, requiresApproval: true });
  });

  it('when only some ids are installed, should resolve each capability independently', () => {
    // given: two skills where only the second is installed
    // when: availability is resolved
    // then: the first is installable and the second available
    const resolved = resolveCapabilityAvailability(
      [makeItem('skill-a', 'skill'), makeItem('skill-b', 'skill')],
      { installedCapabilityIds: ['skill-b'] }
    );
    expect(resolved.map((entry) => [entry.capabilityId, entry.status])).toEqual([
      ['skill-a', 'installable'],
      ['skill-b', 'available']
    ]);
  });
});

describe('render — availability record shape', () => {
  it('when a capability is resolved, should copy workflows, fallback and risk into the record', () => {
    // given: an item with custom workflows, fallback and high risk
    // when: availability is resolved
    // then: the record carries those fields under their documented names
    const fallback = { mode: 'proxy', qualityImpact: 'reduced', nextAction: 'install later' };
    const [entry] = resolveCapabilityAvailability([
      makeItem('custom', 'skill', {
        workflows: ['wf-one', 'wf-two'],
        riskLevel: 'high',
        fallback
      })
    ]);
    expect(entry).toMatchObject({
      capabilityId: 'custom',
      type: 'skill',
      status: 'installable',
      requiredFor: ['wf-one', 'wf-two'],
      installPlan: { available: true, requiresApproval: true },
      fallback,
      risk: 'high'
    });
    expect(Object.keys(entry ?? {}).sort()).toEqual([
      'capabilityId',
      'fallback',
      'installPlan',
      'requiredFor',
      'risk',
      'status',
      'type'
    ]);
  });

  it('when an installed capability is resolved, should not render an installPlan key at all', () => {
    // given: an installed capability
    // when: availability is resolved
    // then: the rendered object contains no installPlan key
    const [entry] = resolveCapabilityAvailability([makeItem('installed', 'agent')], {
      installedCapabilityIds: ['installed']
    });
    expect(Object.keys(entry ?? {}).sort()).toEqual([
      'capabilityId',
      'fallback',
      'requiredFor',
      'risk',
      'status',
      'type'
    ]);
  });
});

describe('integration — mixed catalog resolution', () => {
  it('when an empty item list is resolved, should return an empty availability list', () => {
    // given: no capabilities
    // when: availability is resolved
    // then: the result is an empty array
    expect(resolveCapabilityAvailability([], { installedCapabilityIds: ['anything'] })).toEqual([]);
  });

  it('when a catalog mixes types and installed states, should preserve input order and ids', () => {
    // given: a mixed catalog where one capability is installed
    // when: availability is resolved with a single installed id
    // then: output order follows input order and each id is preserved
    const items = [
      makeItem('first-mcp', 'mcp'),
      makeItem('second-cli', 'cli'),
      makeItem('third-skill', 'skill')
    ];
    const resolved = resolveCapabilityAvailability(items, {
      installedCapabilityIds: ['second-cli']
    });
    expect(resolved.map((entry) => entry.capabilityId)).toEqual([
      'first-mcp',
      'second-cli',
      'third-skill'
    ]);
    expect(resolved.map((entry) => entry.status)).toEqual([
      'installable',
      'available',
      'installable'
    ]);
  });
});

describe('a11y — availability guidance fields', () => {
  it('when a capability is missing, should keep its fallback guidance in the record', () => {
    // given: a missing capability whose fallback names the next action
    // when: availability is resolved
    // then: the fallback guidance survives on the record
    const [entry] = resolveCapabilityAvailability([
      makeItem('needs-install', 'mcp', {
        fallback: { mode: 'skip', qualityImpact: 'not checked', nextAction: 'install it' }
      })
    ]);
    expect(entry?.fallback.nextAction).toBe('install it');
    expect(entry?.installPlan?.requiresApproval).toBe(true);
  });
});
