/**
 * CSS / SCSS / LESS parsing for the style check.
 *
 * PostCSS is the AST. A syntax error is not-run; there is no regex fallback that
 * could report a pass on a file the parser could not read.
 */

import postcss, { type ChildNode, type Node, type Root } from 'postcss';
import postcssLess from 'postcss-less';
import postcssScss from 'postcss-scss';

import { QualityInputError } from './quality-types.js';

export type CssDeclaration = {
  readonly selector: string;
  readonly property: string;
  readonly value: string;
  readonly important: boolean;
  readonly line: number;
  readonly column: number;
};

function syntaxFor(file: string): { parse: (css: string, opts?: { from?: string }) => Root } {
  if (file.toLowerCase().endsWith('.scss')) return postcssScss;
  if (file.toLowerCase().endsWith('.less')) return postcssLess;
  return postcss;
}

function selectorFor(node: ChildNode): string {
  const parts: string[] = [];
  let current: Node | undefined = node.parent;
  while (current !== undefined && current.type !== 'root') {
    const record = current as unknown as Record<string, unknown>;
    if (current.type === 'rule' && typeof record['selector'] === 'string') {
      parts.unshift(record['selector']);
    } else if (current.type === 'atrule' && typeof record['name'] === 'string') {
      const params = typeof record['params'] === 'string' ? record['params'] : '';
      parts.unshift(`@${record['name']} ${params}`.trim());
    }
    current = current.parent;
  }
  return parts.length === 0 ? '(root)' : parts.join(' ');
}

/** Parse one stylesheet into a flat declaration list. */
export function parseStyleSheet(file: string, text: string): CssDeclaration[] {
  const declarations: CssDeclaration[] = [];
  try {
    const root = syntaxFor(file).parse(text, { from: file });
    root.walkDecls((decl) => {
      declarations.push({
        selector: selectorFor(decl),
        property: decl.prop.toLowerCase(),
        value: decl.value.trim(),
        important: decl.important === true,
        line: decl.source?.start?.line ?? 1,
        column: decl.source?.start?.column ?? 1
      });
    });
  } catch (error) {
    throw new QualityInputError(
      'QUALITY_STYLE_PARSE_FAILED',
      `${file}: ${(error as Error).message}`
    );
  }
  return declarations;
}
