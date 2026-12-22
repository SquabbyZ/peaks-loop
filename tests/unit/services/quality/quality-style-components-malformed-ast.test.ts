// tests/unit/services/quality/quality-style-components-malformed-ast.test.ts
//
// Defensive parsing paths of parseComponent when the parser yields unusual or
// incomplete AST shapes: missing source locations, malformed literal nodes,
// malformed template quasis, non-node keys/values, non-array properties and
// nested assertion/parenthesised wrappers. The parser is mocked so each shape
// can be exercised in isolation.
//
// Dimensions covered: behavior, render.
// Omitted: integration (no fs/env/clock) and a11y (structured output only).

import { describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';

const sandbox = vi.hoisted(() => ({ ast: null as unknown }));

vi.mock('@babel/parser', () => ({
  parse: () => sandbox.ast
}));

import { parseComponent } from '../../../../src/services/quality/quality-style-components.js';

declareDimensions(
  'tests/unit/services/quality/quality-style-components-malformed-ast.test.ts',
  ['behavior', 'render'],
  [
    { dim: 'integration', reason: 'pure AST walk over mocked parser output; no fs/env/clock' },
    { dim: 'a11y', reason: 'returns structured declarations only, no terminal surface' }
  ]
);

type JsonObject = Record<string, unknown>;

function astWithProperties(properties: unknown): JsonObject {
  return {
    type: 'Program',
    body: [
      {
        type: 'JSXAttribute',
        name: { type: 'JSXIdentifier', name: 'style' },
        value: {
          type: 'JSXExpressionContainer',
          expression: { type: 'ObjectExpression', properties }
        }
      }
    ]
  };
}

function property(key: unknown, value: unknown, loc?: unknown): JsonObject {
  const node: JsonObject = { type: 'ObjectProperty', key, value };
  if (loc !== undefined) node['loc'] = loc;
  return node;
}

function identifier(name: unknown): JsonObject {
  return { type: 'Identifier', name };
}

function literal(value: unknown): JsonObject {
  return value === undefined ? { type: 'StringLiteral' } : { type: 'StringLiteral', value };
}

describe('behavior — defensive location and literal handling', () => {
  it('when a property has no location, should fall back to line 1 column 1', () => {
    // given: a style property whose AST node lacks loc entirely
    // when: parseComponent extracts the declaration
    // then: the default 1:1 location is used
    sandbox.ast = astWithProperties([property(identifier('color'), literal('red'))]);

    expect(parseComponent('src/NoLoc.tsx', '')).toEqual([
      { property: 'color', value: 'red', numeric: false, line: 1, column: 1 }
    ]);
  });

  it('when a property location has a null start, should fall back to line 1 column 1', () => {
    // given: a property loc object with start set to null
    // when: parseComponent extracts the declaration
    // then: the default 1:1 location is used
    sandbox.ast = astWithProperties([
      property(identifier('color'), literal('red'), { start: null })
    ]);

    expect(parseComponent('src/NullStart.tsx', '')[0]).toMatchObject({
      line: 1,
      column: 1
    });
  });

  it('when start line or column is not a number, should fall back field by field', () => {
    // given: three properties with missing, partial and non-numeric start fields
    // when: parseComponent extracts each declaration
    // then: numeric fields are kept and non-numeric fields default to 1
    sandbox.ast = astWithProperties([
      property(identifier('a'), literal('one'), { start: {} }),
      property(identifier('b'), literal('two'), { start: { line: 4 } }),
      property(identifier('c'), literal('three'), { start: { line: 'x', column: 2 } })
    ]);

    expect(parseComponent('src/PartialLoc.tsx', '')).toEqual([
      { property: 'a', value: 'one', numeric: false, line: 1, column: 1 },
      { property: 'b', value: 'two', numeric: false, line: 4, column: 1 },
      { property: 'c', value: 'three', numeric: false, line: 1, column: 3 }
    ]);
  });

  it('when string or numeric literal nodes lack their value field, should skip them', () => {
    // given: StringLiteral and NumericLiteral nodes with no value plus a valid one
    // when: parseComponent extracts the style object
    // then: only the valid literal is reported
    sandbox.ast = astWithProperties([
      property(identifier('bad-string'), { type: 'StringLiteral' }),
      property(identifier('bad-number'), { type: 'NumericLiteral' }),
      property(identifier('good'), { type: 'StringLiteral', value: 'ok' })
    ]);

    expect(parseComponent('src/EmptyLiterals.tsx', '')).toEqual([
      { property: 'good', value: 'ok', numeric: false, line: 1, column: 1 }
    ]);
  });

  it('when template literal AST shapes are malformed, should reject them and keep a valid template', () => {
    // given: template nodes with missing quasis, wrong length, non-node quasi, bad value and bad cooked
    // when: parseComponent extracts the style object
    // then: all malformed templates are skipped and only the valid cooked template survives
    sandbox.ast = astWithProperties([
      property(identifier('missing'), { type: 'TemplateLiteral', expressions: [], quasis: 'nope' }),
      property(identifier('empty'), { type: 'TemplateLiteral', expressions: [], quasis: [] }),
      property(identifier('textual'), { type: 'TemplateLiteral', expressions: [], quasis: ['x'] }),
      property(identifier('null-value'), {
        type: 'TemplateLiteral',
        expressions: [],
        quasis: [{ type: 'TemplateElement', value: null }]
      }),
      property(identifier('number-cooked'), {
        type: 'TemplateLiteral',
        expressions: [],
        quasis: [{ type: 'TemplateElement', value: { cooked: 7 } }]
      }),
      property(identifier('valid'), {
        type: 'TemplateLiteral',
        expressions: [],
        quasis: [{ type: 'TemplateElement', value: { raw: 'ok', cooked: 'ok' } }]
      })
    ]);

    expect(parseComponent('src/BadTemplates.tsx', '')).toEqual([
      { property: 'valid', value: 'ok', numeric: false, line: 1, column: 1 }
    ]);
  });
});

describe('render — non-node keys, values and wrappers', () => {
  it('when property keys or values are not AST nodes, should skip those properties', () => {
    // given: properties with a null key, a primitive value and a non-string key name
    // when: parseComponent walks the style object
    // then: none of the malformed properties produce declarations
    sandbox.ast = astWithProperties([
      property(null, literal('red')),
      property('not-a-node', literal('red')),
      property({ type: 'Identifier', name: 5 }, literal('red')),
      property({ type: 'StringLiteral', value: 5 }, literal('red')),
      property(identifier('valid'), null),
      property(identifier('primitive'), 'text')
    ]);

    expect(parseComponent('src/BadNodes.tsx', '')).toEqual([]);
  });

  it('when an object expression has non-array properties, should return no declarations', () => {
    // given: an ObjectExpression whose properties field is a string
    // when: parseComponent walks the style attribute
    // then: the extraction safely returns an empty list
    sandbox.ast = astWithProperties('not-an-array');

    expect(parseComponent('src/BadProperties.tsx', '')).toEqual([]);
  });

  it('when the style expression is wrapped in type assertion and parentheses nodes, should unwrap both', () => {
    // given: a style expression with ParenthesizedExpression inside TSTypeAssertion
    // when: parseComponent resolves the object expression
    // then: the inner literal property is extracted
    const object = {
      type: 'ObjectExpression',
      properties: [property(identifier('color'), literal('green'))]
    };
    sandbox.ast = {
      type: 'Program',
      body: [
        {
          type: 'JSXAttribute',
          name: { type: 'JSXIdentifier', name: 'style' },
          value: {
            type: 'JSXExpressionContainer',
            expression: {
              type: 'TSTypeAssertion',
              expression: { type: 'ParenthesizedExpression', expression: object }
            }
          }
        }
      ]
    };

    expect(parseComponent('src/Wrapped.tsx', '')).toEqual([
      { property: 'color', value: 'green', numeric: false, line: 1, column: 1 }
    ]);
  });
});
