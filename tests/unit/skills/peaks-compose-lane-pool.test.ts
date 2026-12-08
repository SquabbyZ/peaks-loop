// tests/unit/skills/peaks-compose-lane-pool.test.ts
//
// The lane table is the planner's ONLY source of lanes. This guard holds it to
// the shipped tree: every row names a shipped orchestrator, each required lane
// has exactly one row, and every row's source path and heading exists. Plus the
// refusal path — an unknown lane is named back in plain words with the nearest
// allowed lanes, and no plan is written.
//
// Dimensions:
//   - behavior:    the parser, the lookup, the refusal
//   - integration: the shipped skills tree and each lane's own SKILL.md
//   - render:      the digest shape and its stability
//   - a11y:        the refusal message a person reads

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { presenceRoleTier } from '../../../src/services/skills/presence-role.js';
import {
  REQUIRED_LANES,
  digestLanePool,
  findLane,
  parseLanePool,
  refuseUnknownLane,
  validateLanePool
} from '../../../skills/peaks-compose/lib/lane-pool.mjs';
import { LANE_POOL_PATH, REPO_ROOT, laneRows } from './compose-fixtures.js';

declareDimensions('tests/unit/skills/peaks-compose-lane-pool.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

/** One synthetic row, shaped like a parsed table row. */
function row(laneId: string, tier = 'orchestrator'): Record<string, string> {
  return {
    laneId,
    tier,
    oneLine: 'one line',
    input: 'input',
    output: 'output',
    acceptanceGate: 'gate',
    humanConfirmation: 'confirm',
    source: 'skills/peaks-idea/SKILL.md — Scope',
    methodCard: `role-method:${laneId}`
  };
}

describe('(behavior) the parser and the lookup', () => {
  it('when the shipped table is parsed, should hold the five required lanes once each', () => {
    // given: the shipped lane table
    // when: it is parsed
    // then: every required lane appears exactly once and no other row exists
    const rows = laneRows();
    const ids = rows.map((entry) => entry.laneId);
    expect(ids.length).toBe(REQUIRED_LANES.length);
    for (const lane of REQUIRED_LANES) {
      expect(ids.filter((id) => id === lane)).toHaveLength(1);
    }
  });

  it('when a known and an unknown lane are looked up, should answer row and null', () => {
    // given: the shipped rows and two ids
    // when: each is looked up
    // then: the known one returns its row and the unknown one returns null
    const rows = laneRows();
    expect(findLane(rows, 'peaks-code')?.tier).toBe('orchestrator');
    expect(findLane(rows, 'peaks-anything-else')).toBeNull();
  });

  it('when an unknown lane is refused, should name the nearest allowed lanes', () => {
    // given: a typo of a real lane id
    // when: the refusal renders
    // then: it names the closest real lanes and says no such lane exists
    const refusal = refuseUnknownLane(laneRows(), 'peaks-designn');
    expect(refusal.ok).toBe(false);
    expect(refusal.code).toBe('UNKNOWN_LANE');
    expect(refusal.message).toContain('peaks-design');
    expect(refusal.message).toContain('做法');
  });

  it('when a synthetic table breaks a rule, should reject it', () => {
    // given: a table with a duplicate lane, a bee-tier row and a fast lane
    // when: the shape rules run
    // then: each defect is named
    const rows = [
      row('peaks-idea'),
      row('peaks-idea'),
      row('peaks-rd', 'bee'),
      row('peaks-race-code'),
      row('peaks-design'),
      row('peaks-code'),
      row('peaks-content'),
      row('peaks-ops')
    ];
    const result = validateLanePool(rows);
    const codes = result.errors.map((error: { code: string }) => error.code);
    expect(result.ok).toBe(false);
    expect(codes).toContain('DUPLICATE_LANE');
    expect(codes).toContain('NON_ORCHESTRATOR_TIER');
    expect(codes).toContain('FAST_LANE_PRESENT');
  });
});

describe('(integration) the table against the shipped tree', () => {
  it('when every row is checked, should name a shipped orchestrator skill', () => {
    // given: the shipped rows and the real presence-role tiers
    // when: each lane id is asked for its tier
    // then: each is an orchestrator — no bee, no fast lane, no invented name
    const untiered = laneRows()
      .map((entry) => entry.laneId)
      .filter((lane) => presenceRoleTier(lane) !== 'orchestrator');
    expect(untiered).toEqual([]);
  });

  it('when every source cell is read, should resolve path and heading', () => {
    // given: every row's source cell, "path — heading"
    // when: the path is resolved from the repo root and the heading is searched
    // then: the file exists and carries that heading
    const broken: string[] = [];
    for (const entry of laneRows()) {
      const [rawPath = '', ...rest] = entry.source.split(' — ');
      const path = rawPath.replace(/`/g, '');
      const heading = rest.join(' — ');
      const file = join(REPO_ROOT, path);
      if (!existsSync(file)) {
        broken.push(`${entry.laneId}: missing ${path}`);
        continue;
      }
      if (!readFileSync(file, 'utf8').includes(`## ${heading}`)) {
        broken.push(`${entry.laneId}: ${path} has no "## ${heading}"`);
      }
    }
    expect(broken).toEqual([]);
  });

  it('when the shipped table is validated, should report no defect', () => {
    // given: the shipped table
    // when: the shape rules run
    // then: it is clean
    expect(validateLanePool(laneRows()).ok).toBe(true);
  });
});

describe('(render) the digest', () => {
  it('when the same table is parsed twice, should produce the same digest', () => {
    // given: the same markdown read twice
    // when: each parse is digested
    // then: the digests agree — a plan cannot go stale from a reparse
    const markdown = readFileSync(LANE_POOL_PATH, 'utf8');
    expect(digestLanePool(parseLanePool(markdown))).toBe(digestLanePool(parseLanePool(markdown)));
  });

  it('when one cell changes, should produce a different digest', () => {
    // given: the shipped rows and a copy with one gate changed
    // when: both are digested
    // then: the digests differ, so the confirmation step can notice
    const rows = laneRows();
    const changed = rows.map((entry) =>
      entry.laneId === 'peaks-code' ? { ...entry, acceptanceGate: 'a different gate' } : entry
    );
    expect(digestLanePool(changed)).not.toBe(digestLanePool(rows));
  });

  it('when the digest is rendered, should carry the sha256 prefix', () => {
    // given: the shipped rows
    // when: the digest is rendered
    // then: it is a sha256 hex digest
    expect(digestLanePool(laneRows())).toMatch(/^sha256:[0-9a-f]{64}$/);
  });
});

describe('(a11y) the refusal a person reads', () => {
  it('when an unknown lane is refused, should read as plain words with no raw enum', () => {
    // given: an invented lane id
    // when: the refusal message is rendered
    // then: it states the absence and lists allowed lanes, without a code token
    const message = refuseUnknownLane(laneRows(), 'peaks-page').message;
    expect(message.length).toBeGreaterThan(0);
    expect(message).toContain('没有');
    expect(message).toContain('peaks-');
    expect(message).not.toContain('UNKNOWN_LANE');
  });
});
