// tests/unit/services/design/layout-prototype-branches.test.ts
//
// Branch coverage for direction prototypes: section values for every
// direction, flat pages with and without a body node, duplicate and
// overlapping objects, undeclared spacing tokens, parent-chain and shared-edge
// self-contradictions, component rejections and the handoff filter.
//
// Dimensions covered: behavior, render.
// Dimensions omitted:
//   - integration: generatePrototypes and filterPrototypes are pure functions of their inputs
//   - a11y: only structured data and rendered pages are asserted; no human-facing text surface

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import type { ComponentCapabilities } from '../../../../src/services/design/component-capabilities.js';
import type {
  ElementBox,
  PaddingSides
} from '../../../../src/services/design/layout/layout-geometry.js';
import {
  formatNumber,
  type GraphNode,
  type LayoutEntry
} from '../../../../src/services/design/layout/layout-graph.js';
import {
  DEFAULT_SECTION_VALUE,
  PROTOTYPE_HANDOFF_LIMIT,
  filterPrototypes,
  generatePrototypes,
  type Prototype
} from '../../../../src/services/design/layout/layout-prototype.js';
import type { SpacingToken } from '../../../../src/services/design/layout/layout-tokens.js';

declareDimensions(
  'tests/unit/services/design/layout-prototype-branches.test.ts',
  ['behavior', 'render'],
  [
    {
      dim: 'integration',
      reason: 'prototype generation and filtering are pure functions of their inputs'
    },
    { dim: 'a11y', reason: 'only structured data and rendered page bytes are asserted here' }
  ]
);

const TOKENS: SpacingToken[] = [
  { name: 'space.page', value: '0px', px: 0 },
  { name: 'space.section', value: '16px', px: 16 },
  { name: 'space.roomy', value: '24px', px: 24 }
];

const ZERO_PADDING: PaddingSides = { top: 0, right: 0, bottom: 0, left: 0 };

function box(left = 0, top = 0, width = 100, height = 40): ElementBox {
  return { left, top, right: left + width, bottom: top + height };
}

function bodyNode(paddingLeft = 16): GraphNode {
  return {
    id: 'body',
    kind: 'container',
    tag: 'body',
    role: 'page',
    box: box(0, 0, 390, 844),
    padding: { ...ZERO_PADDING, left: paddingLeft },
    ownText: '',
    text: '',
    parentId: null
  };
}

function objectNode(id: string, overrides: Partial<GraphNode> = {}): GraphNode {
  return {
    id,
    kind: 'object',
    tag: 'div',
    role: 'heading',
    box: box(),
    padding: ZERO_PADDING,
    ownText: '',
    text: `text-${id}`,
    parentId: 'body',
    ...overrides
  };
}

function containerNode(id: string, overrides: Partial<GraphNode> = {}): GraphNode {
  return {
    id,
    kind: 'container',
    tag: 'section',
    role: 'aside',
    box: box(),
    padding: ZERO_PADDING,
    ownText: '',
    text: '',
    parentId: 'body',
    ...overrides
  };
}

function makeEntry(nodes: GraphNode[], tokens: SpacingToken[] = TOKENS): LayoutEntry {
  return {
    route: '/',
    state: 'default',
    viewport: { width: 390, height: 844 },
    fingerprint: 'fingerprint',
    tokensFingerprint: 'tokens',
    tokens,
    nodes,
    anchors: []
  };
}

function prototypeNamed(entry: LayoutEntry, name: string): Prototype {
  const generated = generatePrototypes(entry);
  if (!generated.ok) throw new Error(generated.reason);
  const found = generated.prototypes.find((prototype) => prototype.name === name);
  if (found === undefined) throw new Error(`missing prototype ${name}`);
  return found;
}

describe('(behavior) entry and section branches', () => {
  it('when the entry has no visual object, should refuse to prototype it', () => {
    // given: an entry holding only the body container
    // when: when the entry has no visual object
    // then: the result should refuse to prototype it
    const entry = makeEntry([bodyNode()]);

    expect(generatePrototypes(entry)).toEqual({
      ok: false,
      reason: 'the entry has no visual object to prototype'
    });
  });

  it('when a non-flat section has no parent node, should use the default section value', () => {
    // given: a single root object with no parent and no body tag in the tree
    // when: when a non-flat section has no parent node
    // then: the result should use the default section value
    const entry = makeEntry([objectNode('solo', { parentId: null })]);

    const stack = prototypeNamed(entry, 'stack');

    expect(stack.section).toEqual({
      id: 'section:graph',
      value: DEFAULT_SECTION_VALUE,
      tokenName: null,
      flat: false
    });
  });

  it('when a flat entry has no body node, should fall back to the body section id', () => {
    // given: an object-only entry without a tag=body node
    // when: when a flat entry has no body node
    // then: the result should fall back to the body section id
    const entry = makeEntry([objectNode('solo', { parentId: null })]);

    const flat = prototypeNamed(entry, 'flat');

    expect(flat.section.id).toBe('body');
    expect(flat.section.flat).toBe(true);
    expect(flat.section.value).toBe('0px');
    expect(flat.blocks[0]?.sources.left.parentId).toBeNull();
  });

  it('when the first object has a parent, should derive the graph section value and prefixed section ids', () => {
    // given: a body with 16px left padding and one child object
    // when: when the first object has a parent
    // then: the result should derive the graph section value and prefixed section ids
    const entry = makeEntry([bodyNode(16), objectNode('card')]);

    const stack = prototypeNamed(entry, 'stack');
    const roomy = prototypeNamed(entry, 'roomy');
    const compact = prototypeNamed(entry, 'compact');
    const flat = prototypeNamed(entry, 'flat');

    expect(stack.section.value).toBe(`${formatNumber(16)}px`);
    expect(roomy.section).toMatchObject({
      id: 'roomy:section',
      value: '24px',
      tokenName: 'space.roomy',
      flat: false
    });
    expect(compact.section).toMatchObject({
      id: 'compact:section',
      value: '0px',
      tokenName: 'space.page'
    });
    expect(flat.section).toMatchObject({ id: 'body', flat: true, value: '0px' });
  });
});

describe('(behavior) violation branches', () => {
  it('when two object nodes share an id, should skip the self peer without throwing', () => {
    // given: duplicate object ids under the same body
    // when: when two object nodes share an id
    // then: the result should skip the self peer without throwing
    const entry = makeEntry([bodyNode(), objectNode('dup'), objectNode('dup', { text: 'other' })]);

    const stack = prototypeNamed(entry, 'stack');

    expect(stack.blocks).toHaveLength(2);
    expect(stack.blocks.map((block) => block.blockId)).toEqual(['dup', 'dup']);
  });

  it('when two objects overlap without sharing an edge, should skip the shared-edge check', () => {
    // given: two overlapping boxes in the same parent chain
    // when: when two objects overlap without sharing an edge
    // then: the result should skip the shared-edge check
    const entry = makeEntry([
      bodyNode(),
      objectNode('a', { box: box(0, 0, 100, 50) }),
      objectNode('b', { box: box(10, 10, 100, 50) })
    ]);

    const stack = prototypeNamed(entry, 'stack');

    expect(stack.violations).toEqual([]);
  });

  it('when a parent padding matches no declared token, should report a null-token violation', () => {
    // given: a body whose 16px padding is absent from the declared token list
    // when: when a parent padding matches no declared token
    // then: the result should report a null-token violation
    const entry = makeEntry(
      [bodyNode(16), objectNode('card')],
      [{ name: 'space.page', value: '0px', px: 0 }]
    );

    const stack = prototypeNamed(entry, 'stack');

    expect(stack.violations).toContainEqual({
      code: 'contract-violation',
      blockId: 'card',
      detail: 'block card uses undeclared spacing token none on padding-left'
    });
  });

  it('when a direction names a token the entry does not declare, should report the token name', () => {
    // given: a token list with no space.roomy entry
    // when: when a direction names a token the entry does not declare
    // then: the result should report the token name
    const entry = makeEntry(
      [bodyNode(16), objectNode('card')],
      [
        { name: 'space.page', value: '0px', px: 0 },
        { name: 'space.section', value: '16px', px: 16 }
      ]
    );

    const roomy = prototypeNamed(entry, 'roomy');

    expect(roomy.violations.some((violation) => violation.detail.includes('space.roomy'))).toBe(
      true
    );
  });

  it('when objects have different ancestor chains, should report parent-chain-broken with root fallback', () => {
    // given: one root object and one child under the body
    // when: when objects have different ancestor chains
    // then: the result should report parent-chain-broken with root fallback
    const entry = makeEntry([
      bodyNode(),
      objectNode('root', { parentId: null }),
      objectNode('child')
    ]);

    const stack = prototypeNamed(entry, 'stack');
    const broken = stack.violations.filter((violation) => violation.code === 'parent-chain-broken');

    expect(broken.map((violation) => violation.blockId)).toEqual(['root', 'child']);
    expect(broken[0]?.detail).toContain('(root)');
    expect(broken[0]?.detail).toContain('page');
    expect(broken[1]?.detail).toContain('(root)');
  });

  it('when two stacked blocks share an edge with different parents and values, should report self-contradiction', () => {
    // given: two stacked objects whose parents carry 0px and 24px left padding
    // when: when two stacked blocks share an edge with different parents and values
    // then: the result should report self-contradiction
    const alt = containerNode('alt', { padding: { ...ZERO_PADDING, left: 24 } });
    const entry = makeEntry([
      bodyNode(0),
      alt,
      objectNode('a', { parentId: 'body', box: box(0, 0, 50, 10) }),
      objectNode('b', { parentId: 'alt', box: box(0, 10, 50, 10) })
    ]);

    const stack = prototypeNamed(entry, 'stack');

    expect(
      stack.violations.some((violation) => violation.code === 'anchor-self-contradiction')
    ).toBe(true);
  });

  it('when two stacked blocks have different parents with the same value, should not report self-contradiction', () => {
    // given: two parents with the same 16px left padding and stacked objects
    // when: when two stacked blocks have different parents with the same value
    // then: the result should not report self-contradiction
    const alt = containerNode('alt', { padding: { ...ZERO_PADDING, left: 16 } });
    const entry = makeEntry([
      bodyNode(16),
      alt,
      objectNode('a', { parentId: 'body', box: box(0, 0, 50, 10) }),
      objectNode('b', { parentId: 'alt', box: box(0, 10, 50, 10) })
    ]);

    const stack = prototypeNamed(entry, 'stack');

    expect(
      stack.violations.some((violation) => violation.code === 'anchor-self-contradiction')
    ).toBe(false);
  });
});

describe('(render) component rejection and handoff filtering', () => {
  it('when every role resolves, should accept every direction without a rejection', () => {
    // given: a manifest whose Heading component declares the heading role
    // when: when every role resolves
    // then: the result should accept every direction without a rejection
    const capabilities: ComponentCapabilities = {
      Heading: {
        entrypoint: '@/components/ui/heading',
        props: { level: ['1', '2'] },
        roles: ['heading']
      }
    };

    const generated = generatePrototypes(makeEntry([bodyNode(), objectNode('card')]), capabilities);

    expect(generated.ok).toBe(true);
    if (generated.ok) {
      for (const prototype of generated.prototypes) {
        expect(prototype.rejection).toBeNull();
        expect(prototype.blocks[0]?.component?.name).toBe('Heading');
      }
    }
  });

  it('when two unresolved blocks share a role, should name the unique role and both block ids', () => {
    // given: a manifest declaring only a button while two heading blocks exist
    // when: when two unresolved blocks share a role
    // then: the result should name the unique role and both block ids
    const capabilities: ComponentCapabilities = {
      Button: {
        entrypoint: '@/components/ui/button',
        props: {},
        roles: ['button']
      }
    };

    const generated = generatePrototypes(
      makeEntry([bodyNode(), objectNode('a'), objectNode('b')]),
      capabilities
    );

    expect(generated.ok).toBe(true);
    if (generated.ok) {
      expect(generated.prototypes[0]?.rejection).toBe(
        'role(s) heading resolve no component declared in componentCapabilities (blocks a, b)'
      );
    }
  });

  it('when prototypes span every category, should keep two clean ones and report the rest', () => {
    // given: a rejected, a violating and three clean prototypes
    // when: when prototypes span every category
    // then: the result should keep two clean ones and report the rest
    const base = (name: string): Prototype => ({
      name,
      html: '',
      marker: 'marker',
      section: { id: 'section:graph', value: '16px', tokenName: null, flat: false },
      blocks: [],
      violations: [],
      rejection: null
    });
    const rejected = { ...base('rejected'), rejection: 'no component' };
    const dropped = {
      ...base('dropped'),
      violations: [{ code: 'missing-block' as const, blockId: 'x', detail: 'missing' }]
    };
    const clean = [base('one'), base('two'), base('three')];

    const filtered = filterPrototypes([rejected, dropped, ...clean]);

    expect(filtered.kept.map((prototype) => prototype.name)).toEqual(['one', 'two']);
    expect(filtered.rejected).toEqual([{ name: 'rejected', reason: 'no component' }]);
    expect(filtered.dropped).toEqual([{ name: 'dropped', violations: dropped.violations }]);
    expect(filtered.capped).toEqual([
      { name: 'three', reason: `handoff cap is ${String(PROTOTYPE_HANDOFF_LIMIT)}` }
    ]);
  });
});
