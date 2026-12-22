// tests/unit/services/quality/quality-style-css.test.ts
//
// CSS / SCSS / LESS parsing through parseStyleSheet: the real PostCSS AST for
// each syntax, nested selectors, at-rule selectors, !important, source
// locations, the malformed-stylesheet refusal, and the defensive fallbacks
// when an AST node has unusual parents or missing source positions.
//
// Dimensions: behavior (declarations and refusals), render (flat declaration
// shape), a11y (the QUALITY_STYLE_PARSE_FAILED message).
// Omitted: integration — the parser is in-memory with no fs/env/clock boundary.

import { afterEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { QualityInputError } from '../../../../src/services/quality/quality-types.js';

const sandbox = vi.hoisted(() => ({
  fakeParse: null as null | ((css: string, opts?: { from?: string }) => unknown)
}));

vi.mock('postcss', async () => {
  const actual = await vi.importActual<typeof import('postcss')>('postcss');
  const real = actual.default;
  return {
    ...actual,
    default: {
      parse: (css: string, opts?: { from?: string }) =>
        sandbox.fakeParse === null ? real.parse(css, opts) : sandbox.fakeParse(css, opts)
    }
  };
});

import { parseStyleSheet } from '../../../../src/services/quality/quality-style-css.js';

declareDimensions(
  'tests/unit/services/quality/quality-style-css.test.ts',
  ['behavior', 'render', 'a11y'],
  [
    {
      dim: 'integration',
      reason: 'pure in-memory stylesheet parser; no fs/env/clock boundary'
    }
  ]
);

afterEach(() => {
  sandbox.fakeParse = null;
});

type FakeNode = {
  readonly type: string;
  readonly selector?: unknown;
  readonly name?: unknown;
  readonly params?: unknown;
  readonly parent?: FakeNode;
};

type FakeDecl = {
  readonly prop: string;
  readonly value: string;
  readonly important?: boolean;
  readonly source?: { readonly start?: { readonly line?: number; readonly column?: number } };
  readonly parent?: FakeNode;
};

function fakeRoot(decls: readonly FakeDecl[]): { walkDecls(cb: (decl: unknown) => void): void } {
  return {
    walkDecls: (cb) => {
      for (const decl of decls) cb(decl);
    }
  };
}

describe('(behavior) real stylesheets parse into flat declarations', () => {
  it('when a CSS rule declares values, should lowercase properties, trim values and keep important', () => {
    // given: a CSS file with mixed-case property, spaced value and !important
    // when: parseStyleSheet parses it as CSS
    // then: declarations carry the rule selector, trimmed values and exact positions
    const declarations = parseStyleSheet(
      'src/Button.css',
      '.button {\n  COLOR: red !important;\n  padding:  8px  ;\n}\n'
    );
    expect(declarations).toEqual([
      {
        selector: '.button',
        property: 'color',
        value: 'red',
        important: true,
        line: 2,
        column: 3
      },
      {
        selector: '.button',
        property: 'padding',
        value: '8px',
        important: false,
        line: 3,
        column: 3
      }
    ]);
  });

  it('when an uppercase SCSS extension holds nested rules, should use the SCSS parser and join selectors', () => {
    // given: an .SCSS file with a variable and a nested rule
    // when: parseStyleSheet parses it
    // then: the nested declaration selector is the parent selector plus the child selector
    const declarations = parseStyleSheet(
      'src/Card.SCSS',
      '$gap: 4px;\n.card {\n  color: $gap;\n  .title { font-size: 12px; }\n}\n'
    );
    expect(declarations).toContainEqual({
      selector: '.card',
      property: 'color',
      value: '$gap',
      important: false,
      line: 3,
      column: 3
    });
    expect(declarations).toContainEqual({
      selector: '.card .title',
      property: 'font-size',
      value: '12px',
      important: false,
      line: 4,
      column: 12
    });
  });

  it('when a LESS file holds nested rules, should use the LESS parser and join selectors', () => {
    // given: a .less file with a variable and a nested rule
    // when: parseStyleSheet parses it
    // then: the nested declaration keeps both selectors
    const declarations = parseStyleSheet(
      'src/Widget.less',
      '@base: 4px;\n.widget {\n  .inner { padding: @base; }\n  color: red;\n}\n'
    );
    expect(declarations).toContainEqual({
      selector: '.widget .inner',
      property: 'padding',
      value: '@base',
      important: false,
      line: 3,
      column: 12
    });
    expect(declarations).toContainEqual({
      selector: '.widget',
      property: 'color',
      value: 'red',
      important: false,
      line: 4,
      column: 3
    });
  });

  it('when declarations sit inside at-rules, should prefix each at-rule selector and omit empty params', () => {
    // given: a media query wrapping a rule and an @font-face at-rule
    // when: parseStyleSheet parses the stylesheet
    // then: selectors carry "@media (min-width: 600px) .a" and bare "@font-face"
    const declarations = parseStyleSheet(
      'src/AtRules.css',
      '@media (min-width: 600px) {\n  .a { color: red; }\n}\n@font-face {\n  font-family: "X";\n}\n'
    );
    expect(declarations.map((decl) => decl.selector)).toEqual([
      '@media (min-width: 600px) .a',
      '@font-face'
    ]);
  });

  it('when a stylesheet is malformed, should throw QualityInputError naming the file and parser message', () => {
    // given: a CSS file with an unclosed block
    // when: parseStyleSheet parses it
    // then: it throws the parse-failure QualityInputError with the file prefix
    let caught: unknown;
    try {
      parseStyleSheet('src/Broken.css', '.a { color: red;');
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(QualityInputError);
    const typed = caught as QualityInputError;
    expect(typed.code).toBe('QUALITY_STYLE_PARSE_FAILED');
    expect(typed.message.startsWith('src/Broken.css: ')).toBe(true);
  });
});

describe('(render) unusual AST shapes fall back without crashing', () => {
  it('when a declaration has missing parents or source positions, should default selector and location', () => {
    // given: declarations with a root parent, no parent and partial or missing source starts
    // when: parseStyleSheet walks the mocked AST
    // then: each selector and line/column falls back exactly where the field is missing
    const root: FakeNode = { type: 'root' };
    sandbox.fakeParse = () =>
      fakeRoot([
        { prop: 'Color', value: ' red ', parent: root },
        { prop: 'a', value: '1', source: { start: {} }, parent: root },
        { prop: 'b', value: '2', source: { start: { line: 7 } }, parent: root },
        { prop: 'c', value: '3', source: { start: { column: 4 } }, parent: root },
        {
          prop: 'd',
          value: '4',
          important: true,
          source: { start: { line: 9, column: 6 } },
          parent: root
        }
      ]);
    const declarations = parseStyleSheet('fake.css', 'ignored');
    expect(declarations).toEqual([
      { selector: '(root)', property: 'color', value: 'red', important: false, line: 1, column: 1 },
      { selector: '(root)', property: 'a', value: '1', important: false, line: 1, column: 1 },
      { selector: '(root)', property: 'b', value: '2', important: false, line: 7, column: 1 },
      { selector: '(root)', property: 'c', value: '3', important: false, line: 1, column: 4 },
      {
        selector: '(root)',
        property: 'd',
        value: '4',
        important: true,
        line: 9,
        column: 6
      }
    ]);
  });

  it('when a declaration has no parent at all, should use the root selector', () => {
    // given: a declaration whose parent is undefined
    // when: selectorFor walks upward
    // then: the loop never runs and the root selector is returned
    sandbox.fakeParse = () => fakeRoot([{ prop: 'gap', value: '1px' }]);
    expect(parseStyleSheet('fake.css', 'ignored')[0]?.selector).toBe('(root)');
  });

  it('when parent nodes carry non-string selector, name or params, should skip those nodes', () => {
    // given: a chain with a non-string rule selector, an at-rule with no params, a comment and an at-rule with a non-string name
    // when: parseStyleSheet builds selectors
    // then: only the valid at-rule name is kept and the other declaration falls back to root
    const root: FakeNode = { type: 'root' };
    const unknown: FakeNode = { type: 'comment', parent: root };
    const noParams: FakeNode = { type: 'atrule', name: 'supports', params: 42, parent: unknown };
    const badRule: FakeNode = { type: 'rule', selector: 42, parent: noParams };
    const badName: FakeNode = { type: 'atrule', name: 7, params: 'x', parent: root };
    sandbox.fakeParse = () =>
      fakeRoot([
        { prop: 'a', value: '1', parent: badRule },
        { prop: 'b', value: '2', parent: badName }
      ]);
    const declarations = parseStyleSheet('fake.css', 'ignored');
    expect(declarations.map((decl) => decl.selector)).toEqual(['@supports', '(root)']);
  });

  it('when a rule ends at an undefined parent, should stop after collecting the selector', () => {
    // given: a declaration inside a rule whose parent is undefined
    // when: selectorFor walks upward
    // then: the rule selector is returned without a crash
    const rule: FakeNode = { type: 'rule', selector: '.alone' };
    sandbox.fakeParse = () => fakeRoot([{ prop: 'a', value: '1', parent: rule }]);
    expect(parseStyleSheet('fake.css', 'ignored')[0]?.selector).toBe('.alone');
  });
});
