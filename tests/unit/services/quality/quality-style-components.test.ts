// tests/unit/services/quality/quality-style-components.test.ts
//
// Component inline-style extraction via the Babel AST: literal values, numeric
// vs string flags, 1-based locations, supported expressions, skipped syntax
// and parse-failure refusal.
//
// Dimensions covered: behavior, render.
// Omitted: integration (pure string parsing, no fs/env/clock) and a11y (returns
// structured declarations or a typed input error, no terminal surface).

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  parseComponent,
  type InlineStyleDeclaration
} from '../../../../src/services/quality/quality-style-components.js';
import { QualityInputError } from '../../../../src/services/quality/quality-types.js';

declareDimensions(
  'tests/unit/services/quality/quality-style-components.test.ts',
  ['behavior', 'render'],
  [
    { dim: 'integration', reason: 'pure Babel parsing over an in-memory string' },
    { dim: 'a11y', reason: 'returns structured declarations or a typed error, no terminal surface' }
  ]
);

function summary(rows: readonly InlineStyleDeclaration[]): Array<{
  property: string;
  value: string;
  numeric: boolean;
}> {
  return rows.map(({ property, value, numeric }) => ({ property, value, numeric }));
}

describe('behavior — literal extraction and syntax handling', () => {
  it('when a TSX component has string, numeric, template and multiple styles, should report each literal with a 1-based location', () => {
    // given: a component with four inline literals on one object plus a second element
    // when: parseComponent parses the TSX source
    // then: values, numeric flags, line numbers and increasing columns are reported
    const source = [
      'export function Card() {',
      '  return (',
      '    <div className="card" style={{ color: \'red\', opacity: 0.5, content: `plain`, gap: 8 }} />',
      '  );',
      '}',
      'export function Empty() {',
      "  return <span style={{ display: 'block' }} />;",
      '}'
    ].join('\n');

    const rows = parseComponent('src/Card.tsx', source);

    expect(summary(rows)).toEqual([
      { property: 'color', value: 'red', numeric: false },
      { property: 'opacity', value: '0.5', numeric: true },
      { property: 'content', value: 'plain', numeric: false },
      { property: 'gap', value: '8', numeric: true },
      { property: 'display', value: 'block', numeric: false }
    ]);
    expect(rows.slice(0, 4).every((row) => row.line === 3)).toBe(true);
    expect(rows[4]?.line).toBe(7);
    const columns = rows.slice(0, 4).map((row) => row.column);
    expect(columns.every((column) => column > 0)).toBe(true);
    expect(columns).toEqual([...columns].sort((a, b) => a - b));
  });

  it('when a style expression is wrapped in a TypeScript as-expression, should unwrap it', () => {
    // given: a TSX style attribute cast to React.CSSProperties
    // when: parseComponent parses the file
    // then: the inner object literal is still extracted
    const source =
      'export const C = () => <div style={{ color: "blue" } as React.CSSProperties} />;';

    expect(summary(parseComponent('src/Casting.tsx', source))).toEqual([
      { property: 'color', value: 'blue', numeric: false }
    ]);
  });

  it('when a .jsx or .js file contains JSX styles, should parse with the JSX plugin', () => {
    // given: equivalent JSX components stored with .jsx and .js extensions
    // when: parseComponent parses each file
    // then: both extract the literal
    const jsx = 'export const A = () => <div style={{ color: "teal" }} />;';
    const js = 'export const B = () => <div style={{ margin: 4 }} />;';

    expect(summary(parseComponent('src/A.jsx', jsx))).toEqual([
      { property: 'color', value: 'teal', numeric: false }
    ]);
    expect(summary(parseComponent('src/B.js', js))).toEqual([
      { property: 'margin', value: '4', numeric: true }
    ]);
  });

  it('when the extension is uppercase TSX, should lower-case it when choosing plugins', () => {
    // given: a TSX file path spelled with an uppercase extension
    // when: parseComponent parses a style attribute in it
    // then: the jsx/typescript plugins are still selected
    const source = 'export const A = () => <div style={{ color: "navy" }} />;';

    expect(summary(parseComponent('src/Upper.TSX', source))).toEqual([
      { property: 'color', value: 'navy', numeric: false }
    ]);
  });

  it('when a .ts file has TypeScript but no JSX, should parse and return no declarations', () => {
    // given: a plain TypeScript module with an annotated constant
    // when: parseComponent parses it with the typescript plugin
    // then: the AST walks cleanly and yields an empty list
    const source = 'export const answer: number = 42;';

    expect(parseComponent('src/util.ts', source)).toEqual([]);
  });

  it('when style objects mix literals with unsupported properties, should keep only literal object properties', () => {
    // given: a style object with spread, method, computed/numeric keys, variables
    // when: parseComponent parses the component
    // then: only string, numeric and expression-free template literals survive
    const source = [
      'export const Box = () => (',
      '  <div',
      '    style={{',
      '      color: token,',
      '      ...base,',
      "      'padding-top': '4px',",
      "      12: 'twelve',",
      "      [1 + 2]: 'sum',",
      '      gap: 8,',
      '      margin: `2px`,',
      '      template: `x${token}`,',
      '      nothing: null,',
      '      shown: true,',
      "      nested: { inner: 'ignored' },",
      '      method() {',
      '        return 1;',
      '      }',
      '    }}',
      '  />',
      ');'
    ].join('\n');

    expect(summary(parseComponent('src/Box.tsx', source))).toEqual([
      { property: 'padding-top', value: '4px', numeric: false },
      { property: 'gap', value: '8', numeric: true },
      { property: 'margin', value: '2px', numeric: false }
    ]);
  });

  it('when style attributes have non-expression or non-object values, should ignore them while still walking nested elements', () => {
    // given: shorthand, string, call, namespace, non-style and JSX-element attributes
    // when: parseComponent walks the AST
    // then: unsupported outer shapes are skipped and a nested span style is still found
    const flat = [
      'export const A = () => <div style />;',
      'export const B = () => <div style="color: red" />;',
      'export const C = () => <div style={getStyle()} />;',
      'export const D = () => <svg a:b="c" />;',
      "export const E = () => <div data-style={{ color: 'red' }} />;"
    ].join('\n');
    const nested = "export const F = () => <div style={<span style={{ color: 'red' }} />} />;";

    expect(parseComponent('src/Ignored.tsx', flat)).toEqual([]);
    expect(summary(parseComponent('src/Nested.tsx', nested))).toEqual([
      { property: 'color', value: 'red', numeric: false }
    ]);
  });
});

describe('render — parse failure refusal', () => {
  it('when a TSX file has a syntax error, should throw QualityInputError with its file and code', () => {
    // given: malformed JSX that Babel cannot parse
    // when: parseComponent parses it
    // then: a QualityInputError carries the file name and parse-failed code
    let caught: unknown;
    try {
      parseComponent('src/Broken.tsx', 'export const X = () => <div style={{');
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(QualityInputError);
    const typed = caught as QualityInputError;
    expect(typed.code).toBe('QUALITY_STYLE_PARSE_FAILED');
    expect(typed.message).toContain('src/Broken.tsx');
    expect(typed.message.length).toBeGreaterThan('src/Broken.tsx: '.length);
  });

  it('when a .ts file contains JSX, should refuse because the typescript-only plugin rejects it', () => {
    // given: JSX markup stored in a .ts path
    // when: parseComponent selects only the typescript plugin and parses
    // then: parsing fails with the typed input error
    expect(() =>
      parseComponent('src/WrongExtension.ts', 'export const X = () => <div />;')
    ).toThrow(QualityInputError);
  });
});
