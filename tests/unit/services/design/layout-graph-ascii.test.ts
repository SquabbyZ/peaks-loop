// tests/unit/services/design/layout-graph-ascii.test.ts
//
// Branch coverage for the ASCII entry writer: header validation, node
// encoding (absent parent, empty own text, repeated text, JSON text), token
// refusal, capture-version handling and the closing line.
//
// Dimensions:
//   - behavior:    every refusal branch and encoded field form
//   - render:      the header, node lines and close line text
//   - integration: omitted — serializeEntry transforms strings and reads no filesystem
//   - a11y:        omitted — the output is a machine format, not a display surface

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  serializeEntry,
  type AsciiWrite
} from '../../../../src/services/design/layout/layout-graph-ascii.js';
import type {
  GraphNode,
  LayoutEntry
} from '../../../../src/services/design/layout/layout-graph.js';
import type { SpacingToken } from '../../../../src/services/design/layout/layout-tokens.js';

declareDimensions(
  'tests/unit/services/design/layout-graph-ascii.test.ts',
  ['behavior', 'render'],
  [
    { dim: 'integration', reason: 'serializeEntry transforms strings and reads no filesystem' },
    { dim: 'a11y', reason: 'the output is a machine format, not a display surface' }
  ]
);

function node(overrides: Partial<GraphNode> = {}): GraphNode {
  return {
    id: 'aaaaaaaaaaaa',
    kind: 'object',
    tag: 'div',
    role: 'generic',
    box: { left: 0, top: 0, right: 10, bottom: 20 },
    padding: { top: 1, right: 2, bottom: 3, left: 4 },
    ownText: 'Hi',
    text: 'Hi',
    parentId: null,
    ...overrides
  };
}

function token(name: string, value: string, px: number): SpacingToken {
  return { name, value, px };
}

function entry(overrides: Partial<LayoutEntry> = {}): LayoutEntry {
  return {
    route: '/',
    state: 'default',
    viewport: { width: 390, height: 844 },
    fingerprint: '0123456789abcdef',
    tokensFingerprint: 'fedcba9876543210',
    tokens: [],
    nodes: [node()],
    anchors: [],
    ...overrides
  };
}

function refusal(result: AsciiWrite): string {
  expect(result.ok).toBe(false);
  return result.ok ? '' : result.reason;
}

describe('Scenario: render — serialized entry lines', () => {
  it('when an entry with tokens, a capture version and mixed nodes is serialized, should write every line', () => {
    // given: a two-container entry with a repeated-text node and a differing-text node
    // when: serializeEntry runs
    // then: the header, both token pairs, node encodings and capture close line match
    const root = node({
      id: 'a403576f4984',
      kind: 'container',
      tag: 'body',
      role: 'document',
      box: { left: 0, top: 0, right: 390, bottom: 100 },
      padding: { top: 0, right: 0, bottom: 0, left: 0 },
      ownText: '',
      text: '',
      parentId: null
    });
    const same = node({
      id: '2049eb1de483',
      tag: 'h2',
      role: 'heading',
      box: { left: 16, top: 24, right: 366, bottom: 49 },
      padding: { top: 0, right: 0, bottom: 0, left: 0 },
      ownText: 'Title',
      text: 'Title',
      parentId: 'a403576f4984'
    });
    const differing = node({
      id: 'bbbbbbbbbbbb',
      tag: 'p',
      role: 'paragraph',
      ownText: 'Quarterly',
      text: 'Quarterly report',
      parentId: 'a403576f4984'
    });
    const result = serializeEntry(
      entry({
        captureVersion: '2',
        tokens: [token('space.page', '0px', 0), token('space.roomy', '24px', 24)],
        nodes: [root, same, differing]
      })
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const lines = result.text.slice(0, -1).split('\n');
    expect(result.text.endsWith('\n')).toBe(true);
    expect(lines.slice(0, 7)).toEqual([
      'lg 1',
      'route /',
      'state default',
      'viewport 390x844',
      'fingerprint 0123456789abcdef',
      'tokens space.page=0px space.roomy=24px',
      'nodes 3'
    ]);
    expect(lines[7]).toBe('n a403576f4984 c body document 0,0,390,100 - 0,0,0,0 - ~');
    expect(lines[8]).toBe(
      'n 2049eb1de483 o h2 heading 16,24,366,49 a403576f4984 0,0,0,0 "Title" ~'
    );
    expect(lines[9]).toBe(
      'n bbbbbbbbbbbb o p paragraph 0,0,10,20 a403576f4984 1,2,3,4 "Quarterly" "Quarterly report"'
    );
    expect(lines[10]).toBe('end 3 capture 2');
  });

  it('when captureVersion is absent and tokens are empty, should write the absent token marker and bare close', () => {
    // given: an entry with no capture version, no tokens and one empty-text node
    // when: serializeEntry runs
    // then: the tokens line is a dash and the close line has no capture suffix
    const { captureVersion: _omitted, ...base } = entry({ captureVersion: '2' });
    const result = serializeEntry({
      ...base,
      nodes: [node({ ownText: '', text: '' })]
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.text).toContain('tokens -\n');
    expect(result.text).toContain('n aaaaaaaaaaaa o div generic 0,0,10,20 - 1,2,3,4 - ~\n');
    expect(result.text).toContain('end 1\n');
    expect(result.text).not.toContain('capture');
  });

  it('when box and padding numbers are fractional, should format them to two decimals', () => {
    // given: a node with fractional box and padding values
    // when: serializeEntry runs
    // then: each number is rounded to two decimal places in the node line
    const result = serializeEntry(
      entry({
        nodes: [
          node({
            box: { left: 1.234, top: 2.5, right: 390.999, bottom: 44.444 },
            padding: { top: 0.125, right: 1.005, bottom: 2, left: 0 }
          })
        ]
      })
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.text).toContain('1.23,2.5,391,44.44');
  });
});

describe('Scenario: behavior — route, state and capture-version refusals', () => {
  it('when route is empty or holds whitespace, should refuse the entry', () => {
    // given: entries with an empty route, a spaced route and a tab route
    // when: each is serialized
    // then: each returns the route refusal
    for (const route of ['', 'a b', '/\t']) {
      expect(refusal(serializeEntry(entry({ route })))).toBe('route is empty or holds whitespace');
    }
  });

  it('when state is empty or holds whitespace, should refuse the entry', () => {
    // given: entries with an empty state and a spaced state
    // when: each is serialized
    // then: each returns the state refusal
    for (const state of ['', 'two words']) {
      expect(refusal(serializeEntry(entry({ state })))).toBe('state is empty or holds whitespace');
    }
  });

  it('when captureVersion is defined and holds whitespace or is empty, should refuse the entry', () => {
    // given: entries whose capture version is two fields or empty
    // when: each is serialized
    // then: each returns the capture-version refusal
    for (const captureVersion of ['2 3', '']) {
      expect(refusal(serializeEntry(entry({ captureVersion })))).toBe(
        'the capture version is not one field'
      );
    }
  });
});

describe('Scenario: behavior — node and token field refusals', () => {
  it('when a node id, tag or role is malformed, should refuse with the field reason', () => {
    // given: one entry per malformed node id, tag and role
    // when: each is serialized
    // then: each returns the matching refusal message
    const cases: Array<{ node: GraphNode; reason: string }> = [
      { node: node({ id: 'BAD' }), reason: 'node id BAD is not a structural id' },
      { node: node({ id: 'abcd' }), reason: 'node id abcd is not a structural id' },
      {
        node: node({ tag: 'DIV' }),
        reason: 'tag "DIV" has characters a line cannot carry'
      },
      {
        node: node({ tag: '1div' }),
        reason: 'tag "1div" has characters a line cannot carry'
      },
      {
        node: node({ role: 'Heading' }),
        reason: 'role "Heading" has characters a line cannot carry'
      }
    ];
    for (const testCase of cases) {
      expect(refusal(serializeEntry(entry({ nodes: [testCase.node] })))).toBe(testCase.reason);
    }
  });

  it('when a token name or value is not one field, should refuse with the token reason', () => {
    // given: token tables with a spaced name, an empty name, a spaced value and an empty value
    // when: each is serialized
    // then: each returns the matching token refusal
    const cases: Array<{ token: SpacingToken; reason: string }> = [
      {
        token: token('space page', '1px', 1),
        reason: 'token name "space page" is not one field'
      },
      { token: token('', '1px', 1), reason: 'token name "" is not one field' },
      { token: token('space.page', '1 px', 1), reason: 'token value "1 px" is not one field' },
      { token: token('space.page', '', 0), reason: 'token value "" is not one field' }
    ];
    for (const testCase of cases) {
      expect(refusal(serializeEntry(entry({ tokens: [testCase.token] })))).toBe(testCase.reason);
    }
  });
});
