// tests/unit/services/recommendations/capability-map-service.test.ts
//
// Behavior of the dry-run capability map planner: source-group filtering,
// proxy URL validation, availability resolution for installed capabilities,
// item-type mapping, deterministic ordering, and defensive cloning of the seed
// catalog.
//
// Dimensions covered: behavior, render.
// Omitted:
//   - integration: the plan is built in memory from the static seed catalog,
//     with no filesystem, subprocess or network boundary
//   - a11y: the plan is structured data consumed downstream; it renders no
//     CLI text, exit code or user-facing message of its own

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { createCapabilityMapPlan } from '../../../../src/services/recommendations/capability-map-service.js';
import type {
  CapabilityAvailability,
  CapabilityItem
} from '../../../../src/services/recommendations/recommendation-types.js';

declareDimensions(
  'tests/unit/services/recommendations/capability-map-service.test.ts',
  ['behavior', 'render'],
  [
    {
      dim: 'integration',
      reason: 'the plan is built in memory from the static seed catalog, with no external boundary'
    },
    {
      dim: 'a11y',
      reason: 'the plan is structured data with no rendered text, exit code or user-facing message'
    }
  ]
);

function availabilityOf(
  availability: readonly CapabilityAvailability[],
  id: string
): CapabilityAvailability | undefined {
  return availability.find((entry) => entry.capabilityId === id);
}

function availabilityType(item: CapabilityItem): CapabilityAvailability['type'] {
  if (item.itemType === 'mcp') return 'mcp';
  if (item.itemType === 'agent') return 'agent';
  if (item.itemType === 'cli') return 'cli';
  return 'skill';
}

describe('(behavior) default plan and source filters', () => {
  it('when called with no options, should build a dry-run plan over every sorted source', () => {
    // given: no planner options
    // when: the capability map plan is created
    // then: every source, item and mapping is included in sorted order with no proxy
    const plan = createCapabilityMapPlan();
    const sourceIds = plan.sources.map((source) => source.sourceId);
    const itemIds = plan.items.map((item) => item.capabilityId);
    const mappingKeys = plan.mappings.map((m) => `${m.sourceId}:${m.capabilityId}`);

    expect(plan.dryRunOnly).toBe(true);
    expect(plan.executionPolicy).toEqual({
      allowInstall: false,
      allowClone: false,
      allowConfigWrite: false,
      allowSecretExfiltration: false
    });
    expect('proxyPolicy' in plan).toBe(false);
    expect(plan.constraints).toHaveLength(4);
    expect(plan.constraints[0]).toContain('dry-run only');
    expect(plan.warnings).toHaveLength(5);
    expect(sourceIds).toEqual([...sourceIds].sort((a, b) => a.localeCompare(b)));
    expect(itemIds).toEqual([...itemIds].sort((a, b) => a.localeCompare(b)));
    expect(mappingKeys).toEqual([...mappingKeys].sort((a, b) => a.localeCompare(b)));
    expect(sourceIds.length).toBeGreaterThan(0);
    expect(itemIds.length).toBeGreaterThan(0);
    expect(mappingKeys.length).toBeGreaterThan(0);
  });

  it('when filtered to access-repo, should include only access-repo sources and their rows', () => {
    // given: the access-repo source filter
    // when: the plan is created
    // then: only access-repo sources, items and mappings are present
    const plan = createCapabilityMapPlan({ source: 'access-repo' });
    const ids = new Set(plan.sources.map((source) => source.sourceId));

    expect(plan.sources.length).toBeGreaterThan(0);
    expect(plan.sources.every((source) => source.sourceGroup === 'access-repo')).toBe(true);
    expect(ids.has('codegraph')).toBe(true);
    expect(ids.has('everything-claude-code')).toBe(false);
    expect(plan.items.length).toBeGreaterThan(0);
    expect(plan.items.every((item) => ids.has(item.sourceId))).toBe(true);
    expect(plan.mappings.every((mapping) => ids.has(mapping.sourceId))).toBe(true);
  });

  it('when filtered to mcp-server, should include only mcp-server sources and their rows', () => {
    // given: the mcp-server source filter
    // when: the plan is created
    // then: only mcp-server sources, items and mappings are present
    const plan = createCapabilityMapPlan({ source: 'mcp-server' });
    const ids = new Set(plan.sources.map((source) => source.sourceId));

    expect(plan.sources.length).toBeGreaterThan(0);
    expect(plan.sources.every((source) => source.sourceGroup === 'mcp-server')).toBe(true);
    expect(ids.has('everything-claude-code')).toBe(true);
    expect(ids.has('codegraph')).toBe(false);
    expect(plan.items.every((item) => ids.has(item.sourceId))).toBe(true);
    expect(plan.mappings.every((mapping) => ids.has(mapping.sourceId))).toBe(true);
    expect(plan.items.length).toBeGreaterThan(0);
  });

  it('when the source filter matches no group, should return empty collections', () => {
    // given: an unknown source group value
    // when: the plan is created
    // then: sources, items, mappings and availability are all empty
    const plan = createCapabilityMapPlan({ source: 'unknown-group' as never });

    expect(plan.sources).toEqual([]);
    expect(plan.items).toEqual([]);
    expect(plan.mappings).toEqual([]);
    expect(plan.availability).toEqual([]);
    expect(plan.constraints).toHaveLength(4);
  });
});

describe('(behavior) proxy URL normalization', () => {
  it('when an http or https proxy URL is clean, should add the proxy policy and constraint', () => {
    // given: clean http and https proxy URLs
    // when: the plan is created for each
    // then: the proxy policy is present and the constraint names the URL
    for (const httpProxy of ['http://127.0.0.1:7890', 'https://proxy.example.com']) {
      const plan = createCapabilityMapPlan({ httpProxy });
      expect(plan.proxyPolicy).toEqual({ requiredForExternalAccess: true, httpProxy });
      expect(plan.constraints).toHaveLength(5);
      expect(plan.constraints[4]).toContain(`use HTTP proxy ${httpProxy}`);
    }
  });

  it('when the proxy URL is malformed, non-http or carries credentials or a path, should ignore it', () => {
    // given: invalid proxy values covering every rejection rule
    // when: the plan is created for each
    // then: no proxy policy or constraint is added
    const invalid = [
      'not a url',
      'ftp://proxy.example',
      'http://user@proxy.example',
      'http://:secret@proxy.example',
      'http://user:pass@proxy.example',
      'http://proxy.example/path',
      'http://proxy.example/?q=1',
      'http://proxy.example/#frag'
    ];
    for (const httpProxy of invalid) {
      const plan = createCapabilityMapPlan({ httpProxy });
      expect('proxyPolicy' in plan).toBe(false);
      expect(plan.constraints).toHaveLength(4);
      expect(plan.constraints.some((line) => line.includes('HTTP proxy'))).toBe(false);
    }
  });
});

describe('(render) availability records', () => {
  it('when no capability is installed, should classify every item as unknown with its mapped type', () => {
    // given: a plan with no installed capabilities
    // when: the availability records are inspected
    // then: every item is unknown and its availability type matches its item type
    const plan = createCapabilityMapPlan({ installedCapabilityIds: [] });
    expect(plan.availability).toHaveLength(plan.items.length);
    expect(plan.availability.every((entry) => entry.status === 'unknown')).toBe(true);
    for (const item of plan.items) {
      const entry = availabilityOf(plan.availability, item.capabilityId);
      expect(entry?.type).toBe(availabilityType(item));
      expect(entry?.requiredFor).toEqual(item.workflows);
      expect(entry?.fallback).toEqual(item.fallback);
      expect(entry?.risk).toBe(item.riskLevel);
    }
    const types = new Set(plan.availability.map((entry) => entry.type));
    expect(types).toEqual(new Set(['mcp', 'agent', 'cli', 'skill']));
  });

  it('when a capability id is installed, should mark only that capability available', () => {
    // given: the first capability id marked as installed
    // when: the plan is created with that installed list
    // then: only that capability reports available and the rest remain unknown
    const base = createCapabilityMapPlan();
    const firstId = base.items[0]?.capabilityId ?? '';
    const plan = createCapabilityMapPlan({ installedCapabilityIds: [firstId] });
    const statuses = plan.availability.map((entry) => entry.status);
    expect(availabilityOf(plan.availability, firstId)?.status).toBe('available');
    expect(statuses.filter((value) => value === 'available')).toHaveLength(1);
    expect(statuses.filter((value) => value === 'unknown')).toHaveLength(
      plan.availability.length - 1
    );
  });

  it('when availability and item records are cloned, should map each workflow and fallback independently', () => {
    // given: an access-repo plan
    // when: one availability record is mutated
    // then: a fresh plan is unaffected
    const plan = createCapabilityMapPlan({ source: 'access-repo' });
    const first = plan.availability[0];
    if (first === undefined) throw new Error('expected at least one availability record');
    first.requiredFor.push('injected-workflow');
    first.fallback.mode = 'injected';
    const fresh = createCapabilityMapPlan({ source: 'access-repo' });
    const freshFirst = fresh.availability[0];
    expect(freshFirst?.requiredFor).not.toContain('injected-workflow');
    expect(freshFirst?.fallback.mode).not.toBe('injected');
  });
});

describe('(behavior) defensive cloning of the seed catalog', () => {
  it('when a returned plan is mutated, should not change a later plan or the seed data', () => {
    // given: a plan whose items, mappings and trust notes are mutated
    // when: a fresh plan is created
    // then: the fresh plan carries the original arrays and values
    const plan = createCapabilityMapPlan();
    const item = plan.items[0];
    const mapping = plan.mappings[0];
    if (item === undefined || mapping === undefined) throw new Error('seed catalog is empty');
    const sourceWithNotes = plan.sources.find(
      (source) => source.trustSignals?.notes !== undefined && source.trustSignals.notes.length > 0
    );
    if (sourceWithNotes?.trustSignals?.notes === undefined) {
      throw new Error('expected a source carrying trust notes');
    }
    const notesSourceId = sourceWithNotes.sourceId;
    const originalNotesLength = sourceWithNotes.trustSignals.notes.length;
    item.workflows.push('injected');
    mapping.guidance = 'mutated';
    sourceWithNotes.trustSignals.notes.push('injected');

    const fresh = createCapabilityMapPlan();
    const freshItem = fresh.items.find((entry) => entry.capabilityId === item.capabilityId);
    const freshMapping = fresh.mappings.find(
      (entry) => entry.sourceId === mapping.sourceId && entry.capabilityId === mapping.capabilityId
    );
    const freshSource = fresh.sources.find((source) => source.sourceId === notesSourceId);

    expect(freshItem?.workflows).not.toContain('injected');
    expect(freshMapping?.guidance).not.toBe('mutated');
    expect(freshSource?.trustSignals?.notes).toHaveLength(originalNotesLength);
    expect(freshSource?.trustSignals?.notes).not.toContain('injected');
  });

  it('when sources lack trust signals or notes, should clone them without inventing those keys', () => {
    // given: the full seed catalog
    // when: the plan is created
    // then: a source without trustSignals keeps no key and one without notes keeps none
    const plan = createCapabilityMapPlan();
    const bare = plan.sources.find((source) => source.sourceId === 'andrej-karpathy-skills');
    const noNotes = plan.sources.find((source) => source.sourceId === 'context7');
    expect(bare).toBeDefined();
    expect('trustSignals' in (bare ?? {})).toBe(false);
    expect(noNotes).toBeDefined();
    expect(noNotes?.trustSignals).toBeDefined();
    expect('notes' in (noNotes?.trustSignals ?? {})).toBe(false);
  });
});
