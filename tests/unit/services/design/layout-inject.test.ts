// tests/unit/services/design/layout-inject.test.ts
//
// Branch coverage for the bounded layout fragment: focus classification,
// every view (object / edge / tokens / overview), stale-entry refusal, source
// rendering for matched and missing tokens, and the 2 KiB truncation bound.
//
// Dimensions:
//   - behavior:    focus classification, view selection and stale refusal
//   - render:      the fragment text, byte count and truncation flag
//   - integration: OMITTED (reads the in-memory fixture entry only)
//   - a11y:        OMITTED (fragment text is asserted under render)

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { entryOf, TOKENS } from '../../design/_layout-graph-fixtures.js';
import type {
  AnchorSource,
  LayoutAnchor
} from '../../../../src/services/design/layout/layout-align.js';
import type {
  EntryFreshness,
  GraphNode,
  LayoutEntry
} from '../../../../src/services/design/layout/layout-graph.js';
import {
  focusOf,
  MAX_FRAGMENT_BYTES,
  sliceEntry
} from '../../../../src/services/design/layout/layout-inject.js';

declareDimensions(
  'tests/unit/services/design/layout-inject.test.ts',
  ['behavior', 'render'],
  [
    { dim: 'integration', reason: 'reads the in-memory layout fixture entry only' },
    { dim: 'a11y', reason: 'fragment text is asserted under render' }
  ]
);

const CURRENT: EntryFreshness = { status: 'current', reasons: [] };
const ALIGNED = entryOf('aligned');
const MISMATCHED = entryOf('mismatched');

function node(overrides: Partial<GraphNode> & Pick<GraphNode, 'id'>): GraphNode {
  return {
    kind: 'object',
    tag: 'h2',
    role: 'heading',
    box: { left: 0, top: 0, right: 100, bottom: 20 },
    padding: { top: 0, right: 0, bottom: 0, left: 0 },
    ownText: 'text',
    text: 'text',
    parentId: 'parent',
    ...overrides
  };
}

function source(overrides: Partial<AnchorSource> = {}): AnchorSource {
  return {
    parentId: 'parent',
    property: 'padding-left',
    value: '16px',
    token: null,
    ...overrides
  };
}

function anchor(overrides: Partial<LayoutAnchor> = {}): LayoutAnchor {
  return {
    objectId: 'obj-a',
    sharedWith: 'obj-b',
    edge: 'left',
    verdict: 'aligned',
    value: 16,
    otherValue: 16,
    source: null,
    otherSource: null,
    ...overrides
  };
}

function entry(overrides: Partial<LayoutEntry> = {}): LayoutEntry {
  const base: LayoutEntry = {
    route: '/',
    state: 'default',
    viewport: { width: 390, height: 844 },
    fingerprint: 'fingerprint',
    tokensFingerprint: 'tokens-fingerprint',
    tokens: TOKENS,
    nodes: [],
    anchors: []
  };
  return { ...base, ...overrides };
}

describe('(behavior) focus classification', () => {
  it('when requests carry different cues, should classify object, edge, tokens and overview', () => {
    // given: requests with an explicit object id, a hex id in the question, edge and token cues
    // when: focusOf is called for each request
    // then: each cue maps to its focus and an unrelated question maps to overview
    expect(focusOf({})).toBe('overview');
    expect(focusOf({ question: 'what changed' })).toBe('overview');
    expect(focusOf({ objectId: 'anything', question: 'left edge' })).toBe('object');
    expect(focusOf({ question: 'inspect 2049eb1de483' })).toBe('object');
    expect(focusOf({ question: 'check left alignment' })).toBe('edge');
    expect(focusOf({ question: 'check 对齐' })).toBe('edge');
    expect(focusOf({ question: 'spacing token' })).toBe('tokens');
    expect(focusOf({ question: '检查间距' })).toBe('tokens');
  });
});

describe('(render) current entry views', () => {
  it('when no request is given, should render the overview with header fields and objects only', () => {
    // given: the aligned fixture entry with current freshness
    // when: sliceEntry is called with the default request
    // then: the header names the route, viewport, counts, status and fingerprint, and only objects appear
    const read = sliceEntry(ALIGNED, CURRENT);
    const lines = read.text.trimEnd().split('\n');

    expect(lines[0]).toBe('graph / default@390x844');
    expect(lines[1]).toBe('nodes=5 objects=2 anchors=1');
    expect(lines[2]).toBe('status=current');
    expect(lines[3]).toContain('fingerprint=');
    expect(lines.slice(4).every((line) => line.startsWith('object '))).toBe(true);
    expect(read.text).not.toContain('container ');
    expect(read.text).not.toContain('anchor ');
    expect(read.truncated).toBe(false);
    expect(read.status).toBe('current');
    expect(read.reasons).toEqual([]);
    expect(read.bytes).toBe(Buffer.byteLength(read.text, 'utf8'));
  });

  it('when the entry has a not-aligned anchor, should include it in the overview', () => {
    // given: the mismatched fixture entry whose anchor is not-aligned
    // when: sliceEntry is called with the default request
    // then: the not-aligned anchor line and its token sources appear in the fragment
    const read = sliceEntry(MISMATCHED, CURRENT);

    expect(read.text).toContain('anchor ');
    expect(read.text).toContain('not-aligned');
    expect(read.text).toContain('src=');
    expect(read.text).toContain('space.section=16px');
    expect(read.text).toContain('space.roomy=24px');
  });

  it('when an object id is named in the question, should render that node, its chain and anchors', () => {
    // given: questions naming the first object hex id, the sharedWith id and an unknown hex id
    // when: sliceEntry is called for each
    // then: found objects show node, chain and matching anchors; unknown ids say so
    const first = ALIGNED.nodes.find((candidate) => candidate.kind === 'object');
    const second = ALIGNED.nodes.filter((candidate) => candidate.kind === 'object')[1];
    if (first === undefined || second === undefined) throw new Error('fixture lacks objects');

    const direct = sliceEntry(ALIGNED, CURRENT, { question: `check ${first.id}` });
    expect(direct.text).toContain(`object ${first.id} heading parent=${first.parentId ?? '-'}`);
    expect(direct.text).toContain(`chain=${first.parentId ?? '-'}`);
    expect(direct.text).toContain('anchor ');

    const shared = sliceEntry(ALIGNED, CURRENT, { objectId: second.id });
    expect(shared.text).toContain(`object ${second.id} heading`);
    expect(shared.text).toContain('anchor ');

    const missing = sliceEntry(ALIGNED, CURRENT, { question: 'ffffffffffff' });
    expect(missing.text).toContain('object ffffffffffff is not in this entry');
    expect(missing.text).not.toContain('chain=');
  });

  it('when the entry has a root object and null-token sources, should render parent and source fallbacks', () => {
    // given: a synthetic entry with a parentless object and anchors with null and matched sources
    // when: object and edge requests are sliced
    // then: the chain and parent default to dash and sources render matched, no-token and null forms
    const synthetic = entry({
      nodes: [node({ id: 'abcdef123456', parentId: null, kind: 'object' })],
      anchors: [
        anchor({
          objectId: 'abcdef123456',
          edge: 'left',
          source: null,
          otherSource: source({ parentId: 'p2', value: '16px', token: null })
        }),
        anchor({
          objectId: 'abcdef123456',
          edge: 'top',
          verdict: 'not-aligned',
          source: source({ token: { name: 'space.section', value: '16px', px: 16 } }),
          otherSource: null
        })
      ]
    });

    const objectRead = sliceEntry(synthetic, CURRENT, { objectId: 'abcdef123456' });
    expect(objectRead.text).toContain('object abcdef123456 heading parent=- "text"');
    expect(objectRead.text).toContain('chain=-');
    expect(objectRead.text).toContain('src=-');
    expect(objectRead.text).toContain('other=p2@16px(no-token)');
    expect(objectRead.text).toContain('src=parent/space.section=16px');
    expect(objectRead.text).toContain('other=-');

    const edgeRead = sliceEntry(synthetic, CURRENT, { question: 'left edge' });
    expect(edgeRead.text).toContain('anchor abcdef123456 obj-b left aligned');
    expect(edgeRead.text).toContain('anchor abcdef123456 obj-b top not-aligned');
  });

  it('when an edge request filters anchors, should report when no shared edge matches', () => {
    // given: the aligned fixture whose single anchor sits on the left edge
    // when: edge requests name left, top and no explicit edge
    // then: left and unfiltered return the anchor, top says no shared edge exists
    const left = sliceEntry(ALIGNED, CURRENT, { question: 'left edge', edge: 'left' });
    expect(left.text).toContain('anchor ');
    expect(left.text).toContain(' left aligned ');

    const unfiltered = sliceEntry(ALIGNED, CURRENT, { question: 'left edge' });
    expect(unfiltered.text).toContain('anchor ');

    const top = sliceEntry(ALIGNED, CURRENT, { question: 'left edge', edge: 'top' });
    expect(top.text).toContain('no shared edge in this entry');
    expect(top.text).not.toContain('anchor ');
  });

  it('when a token request is made, should list cited tokens and every anchor', () => {
    // given: the aligned fixture whose container padding cites section and roomy tokens
    // when: sliceEntry is called with a token cue
    // then: cited token lines are listed alongside the anchor line
    const read = sliceEntry(ALIGNED, CURRENT, { question: 'spacing token' });

    expect(read.text).toContain('token space.section=16px');
    expect(read.text).toContain('token space.page=0px');
    expect(read.text).toContain('anchor ');
    expect(read.text).not.toContain('object ');
  });
});

describe('(behavior) stale entries and bounds', () => {
  it('when freshness is not current, should refuse the evidence and list every node line', () => {
    // given: a stale freshness with two reasons and an object-specific request
    // when: sliceEntry is called
    // then: the header refuses evidence and the body lists all nodes, ignoring the request
    const stale: EntryFreshness = {
      status: 'stale',
      reasons: ['source-geometry-changed', 'spacing-tokens-changed']
    };
    const read = sliceEntry(ALIGNED, stale, { objectId: '2049eb1de483' });

    expect(read.status).toBe('stale');
    expect(read.reasons).toEqual(stale.reasons);
    expect(read.text).toContain(
      'evidence=refused reason=source-geometry-changed,spacing-tokens-changed'
    );
    expect(read.text).toContain('this entry is not current alignment evidence');
    expect(read.text).toContain('container ');
    expect(read.text).toContain('parent=-');
    expect(read.text).not.toContain('chain=');
  });

  it('when the fragment exceeds the byte cap, should truncate and name the omitted line count', () => {
    // given: a synthetic entry with forty long object lines
    // when: sliceEntry is called
    // then: the fragment is truncated, bounded and names how many lines were omitted
    const nodes = Array.from({ length: 40 }, (_unused, index) =>
      node({
        id: `node-${String(index)}`,
        parentId: null,
        text: `line ${String(index)} ${'z'.repeat(120)}`
      })
    );
    const read = sliceEntry(entry({ nodes }), CURRENT);

    expect(read.truncated).toBe(true);
    expect(read.bytes).toBeLessThanOrEqual(MAX_FRAGMENT_BYTES);
    expect(read.bytes).toBe(Buffer.byteLength(read.text, 'utf8'));
    expect(read.text).toMatch(/\.\.\. \d+ more lines omitted/);
    expect(read.text).toContain('nodes=40 objects=40 anchors=0');
  });
});
