// tests/unit/services/design/layout-roundtrip.test.ts
//
// Branch coverage for the layout round-trip judgement: successful rebuilds,
// self-check failures, rebuild and measurement refusals, node and anchor
// count/key mismatches, null source keys and token density verdicts.
//
// Dimensions:
//   - behavior:    round-trip verdicts and mismatch messages
//   - render:      the success envelope and normalized anchor keys
//   - integration: omitted — fixtures are in-memory entries from the layout fixture helpers
//                  (no filesystem write happens in this module)
//   - a11y:        omitted — mismatches are structured reasons, not display text

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { entryOf } from '../../design/_layout-graph-fixtures.js';
import type { LayoutAnchor } from '../../../../src/services/design/layout/layout-align.js';
import type { LayoutEntry } from '../../../../src/services/design/layout/layout-graph.js';
import {
  densityOf,
  verifyRoundTrip
} from '../../../../src/services/design/layout/layout-roundtrip.js';

declareDimensions(
  'tests/unit/services/design/layout-roundtrip.test.ts',
  ['behavior', 'render'],
  [
    { dim: 'integration', reason: 'fixtures are in-memory entries; the module writes no files' },
    { dim: 'a11y', reason: 'mismatches are structured reasons rather than display text' }
  ]
);

function mismatchesOf(entry: LayoutEntry): readonly string[] {
  const result = verifyRoundTrip(entry);
  expect(result.ok).toBe(false);
  return result.ok ? [] : result.mismatches;
}

function withBodyBox(entry: LayoutEntry, left: number): LayoutEntry {
  return {
    ...entry,
    nodes: entry.nodes.map((node) =>
      node.tag === 'body' ? { ...node, box: { ...node.box, left } } : node
    )
  };
}

describe('Scenario: behavior — successful and refused round trips', () => {
  it('when an aligned entry is verified, should return the node and anchor counts', () => {
    // given: the aligned fixture entry
    // when: the round trip runs
    // then: it succeeds with five nodes and one anchor
    const result = verifyRoundTrip(entryOf('aligned'));
    expect(result).toEqual({ ok: true, nodes: 5, anchors: 1 });
  });

  it('when a node names an absent parent, should report the self-check reason', () => {
    // given: an aligned entry whose third node names an unknown parent
    // when: the round trip runs
    // then: the self-check refusal is reported
    const base = entryOf('aligned');
    const nodes = base.nodes.map((node, index) =>
      index === 2 ? { ...node, parentId: 'ffffffffffff' } : node
    );
    const mismatches = mismatchesOf({ ...base, nodes });
    expect(mismatches.join(' ')).toContain('names a parent that is absent or later');
  });

  it('when the entry has no single body node, should report the rebuild refusal', () => {
    // given: an aligned entry with its body node removed
    // when: the round trip runs
    // then: the rebuild refusal naming the missing body is reported
    const base = entryOf('aligned');
    const entry = { ...base, nodes: base.nodes.filter((node) => node.tag !== 'body') };
    const mismatches = mismatchesOf(entry);
    expect(mismatches.join(' ')).toContain('body');
  });

  it('when the rebuilt preview body carries no readable box, should report the measurement refusal', () => {
    // given: an aligned entry whose body node left offset cannot be formatted as a number
    // when: the round trip runs
    // then: the measurement refusal is reported
    const entry = withBodyBox(entryOf('aligned'), Number.NaN);
    const mismatches = mismatchesOf(entry);
    expect(mismatches.join(' ')).toContain('the preview body carries no usable box');
  });

  it('when an extra empty node is stored, should report the stored and rebuilt node count mismatch', () => {
    // given: an aligned entry with an extra empty div under the body
    // when: the round trip runs
    // then: both the self-check and rebuilt comparison name the count difference
    const base = entryOf('aligned');
    const body = base.nodes.find((node) => node.tag === 'body');
    if (body === undefined) throw new Error('expected a body node');
    const extra = {
      id: 'bbbbbbbbbbbb',
      kind: 'object' as const,
      tag: 'div',
      role: 'generic',
      box: { left: 0, top: 0, right: 10, bottom: 10 },
      padding: { top: 0, right: 0, bottom: 0, left: 0 },
      ownText: '',
      text: '',
      parentId: body.id
    };
    const mismatches = mismatchesOf({ ...base, nodes: [...base.nodes, extra] });
    expect(mismatches[0]).toContain('stored entry disagrees with its nodes');
    expect(mismatches.join(' ')).toContain('node count 6 stored, 5 rebuilt');
  });

  it('when stored node text changed after numbering, should report the node key mismatch', () => {
    // given: an aligned entry with one node's text changed while its id is kept
    // when: the round trip runs
    // then: a node mismatch is reported
    const base = entryOf('aligned');
    const nodes = base.nodes.map((node, index) =>
      index === 2 ? { ...node, text: 'somewhere else entirely' } : node
    );
    const mismatches = mismatchesOf({ ...base, nodes });
    expect(mismatches.join(' ')).toContain('node ');
  });
});

describe('Scenario: behavior — anchor comparisons and source keys', () => {
  it('when stored anchors are missing, should report the anchor count mismatch', () => {
    // given: an aligned entry with no stored anchors
    // when: the round trip runs
    // then: the anchor count difference is reported
    const mismatches = mismatchesOf({ ...entryOf('aligned'), anchors: [] });
    expect(mismatches.join(' ')).toContain('anchor count 0 stored, 1 rebuilt');
  });

  it('when stored anchors are a sparse list, should skip the hole and report the count mismatch', () => {
    // given: an aligned entry whose anchors array has two slots with no element in either
    // when: the round trip runs
    // then: the hole is skipped and the stored count differs from the rebuilt anchor count
    const sparse = new Array<LayoutAnchor>(2);
    const mismatches = mismatchesOf({ ...entryOf('aligned'), anchors: sparse });
    expect(mismatches.join(' ')).toContain('anchor count 2 stored, 1 rebuilt');
  });

  it('when a stored anchor has null sources or a tokenless source, should report the key difference', () => {
    // given: aligned entries whose stored anchors use null source, tokenless source and a token source
    // when: each round trip runs
    // then: each reports an anchor index mismatch
    const base = entryOf('aligned');
    const variants: LayoutAnchor[] = [
      {
        objectId: 'x',
        sharedWith: 'y',
        edge: 'left',
        verdict: 'aligned',
        value: 0,
        otherValue: 0,
        source: null,
        otherSource: { parentId: 'p', property: 'padding-left', value: '16px', token: null }
      },
      {
        objectId: 'x',
        sharedWith: 'y',
        edge: 'top',
        verdict: 'not-aligned',
        value: 0,
        otherValue: 1,
        source: {
          parentId: 'p',
          property: 'padding-top',
          value: '24px',
          token: { name: 'space.roomy', value: '24px', px: 24 }
        },
        otherSource: null
      }
    ];
    for (const anchor of variants) {
      const mismatches = mismatchesOf({ ...base, anchors: [anchor] });
      expect(mismatches.join(' ')).toContain('anchor 0:');
    }
  });
});

describe('Scenario: render — density of the graph versus the page', () => {
  it('when the ascii graph is larger than the page, should report it is not denser', () => {
    // given: a long ascii graph text and a one-byte HTML page
    // when: densityOf runs
    // then: the byte and token counts follow the texts and denser is false
    const density = densityOf('abcd'.repeat(10), 'x');
    expect(density).toEqual({
      asciiBytes: 40,
      asciiTokens: 10,
      htmlBytes: 1,
      htmlTokens: 1,
      denser: false
    });
  });

  it('when the ascii graph is smaller than the page, should report it is denser', () => {
    // given: a one-byte ascii text and a long HTML page
    // when: densityOf runs
    // then: denser is true
    const density = densityOf('a', 'b'.repeat(100));
    expect(density.denser).toBe(true);
    expect(density.asciiBytes).toBe(1);
    expect(density.htmlBytes).toBe(100);
  });
});
