/**
 * Component inline-style extraction for the style check.
 *
 * Babel parses TS / TSX / JS / JSX. Only literal values visible to the AST are
 * reported; an unsupported component syntax or a parse failure is not-run.
 */

import { parse } from '@babel/parser';

import { QualityInputError } from './quality-types.js';

export type InlineStyleDeclaration = {
  readonly property: string;
  readonly value: string;
  readonly numeric: boolean;
  readonly line: number;
  readonly column: number;
};

type AstNode = { readonly type?: unknown; readonly [key: string]: unknown };

function isNode(value: unknown): value is AstNode {
  return value !== null && typeof value === 'object' && typeof (value as AstNode).type === 'string';
}

function walk(value: unknown, visit: (node: AstNode) => void): void {
  if (Array.isArray(value)) {
    for (const child of value) walk(child, visit);
    return;
  }
  if (!isNode(value)) return;
  visit(value);
  for (const key of Object.keys(value)) {
    if (key === 'loc' || key === 'start' || key === 'end') continue;
    walk(value[key], visit);
  }
}

function pluginFor(file: string): ('typescript' | 'jsx')[] {
  const lower = file.toLowerCase();
  if (lower.endsWith('.tsx') || lower.endsWith('.jsx')) return ['typescript', 'jsx'];
  if (lower.endsWith('.ts')) return ['typescript'];
  return ['jsx'];
}

function locOf(node: AstNode): { line: number; column: number } {
  const loc = node['loc'];
  if (!isNode(loc) && (loc === null || typeof loc !== 'object')) return { line: 1, column: 1 };
  const start = (loc as Record<string, unknown>)['start'];
  if (start === null || typeof start !== 'object') return { line: 1, column: 1 };
  const line = (start as Record<string, unknown>)['line'];
  const column = (start as Record<string, unknown>)['column'];
  return {
    line: typeof line === 'number' ? line : 1,
    column: typeof column === 'number' ? column + 1 : 1
  };
}

function stringLiteral(value: AstNode): string | null {
  return typeof value['value'] === 'string' ? value['value'] : null;
}

function numericLiteral(value: AstNode): string | null {
  return typeof value['value'] === 'number' ? String(value['value']) : null;
}

function templateLiteral(value: AstNode): string | null {
  const expressions = value['expressions'];
  if (Array.isArray(expressions) && expressions.length > 0) return null;
  const quasis = value['quasis'];
  if (!Array.isArray(quasis) || quasis.length !== 1) return null;
  const first: unknown = quasis[0];
  if (!isNode(first)) return null;
  const cooked = first['value'];
  if (cooked === null || typeof cooked !== 'object') return null;
  const cookedValue = (cooked as Record<string, unknown>)['cooked'];
  return typeof cookedValue === 'string' ? cookedValue : null;
}

type Literal = {
  readonly value: string;
  readonly numeric: boolean;
};

function literalValue(value: unknown): Literal | null {
  if (!isNode(value)) return null;
  if (value['type'] === 'StringLiteral') {
    const text = stringLiteral(value);
    return text === null ? null : { value: text, numeric: false };
  }
  if (value['type'] === 'NumericLiteral') {
    const text = numericLiteral(value);
    return text === null ? null : { value: text, numeric: true };
  }
  if (value['type'] === 'TemplateLiteral') {
    const text = templateLiteral(value);
    return text === null ? null : { value: text, numeric: false };
  }
  return null;
}

function propertyName(key: unknown): string | null {
  if (!isNode(key)) return null;
  if (key['type'] === 'Identifier' && typeof key['name'] === 'string') return key['name'];
  if (key['type'] === 'StringLiteral' && typeof key['value'] === 'string') return key['value'];
  return null;
}

function objectExpression(expression: unknown): AstNode | null {
  let current = expression;
  while (
    isNode(current) &&
    (current['type'] === 'TSAsExpression' ||
      current['type'] === 'TSTypeAssertion' ||
      current['type'] === 'ParenthesizedExpression')
  ) {
    current = current['expression'];
  }
  return isNode(current) && current['type'] === 'ObjectExpression' ? current : null;
}

function inlineDeclarations(expression: unknown): InlineStyleDeclaration[] {
  const object = objectExpression(expression);
  if (object === null) return [];
  const properties = object['properties'];
  if (!Array.isArray(properties)) return [];
  const declarations: InlineStyleDeclaration[] = [];
  for (const property of properties) {
    if (!isNode(property) || property['type'] !== 'ObjectProperty') continue;
    const name = propertyName(property['key']);
    const value = literalValue(property['value']);
    if (name === null || value === null) continue;
    const loc = locOf(property);
    declarations.push({
      property: name,
      value: value.value,
      numeric: value.numeric,
      line: loc.line,
      column: loc.column
    });
  }
  return declarations;
}

function isStyleAttribute(node: AstNode): boolean {
  if (node['type'] !== 'JSXAttribute') return false;
  const name = node['name'];
  return isNode(name) && name['type'] === 'JSXIdentifier' && name['name'] === 'style';
}

/** Parse one component file and return its inline style literals. */
export function parseComponent(file: string, text: string): InlineStyleDeclaration[] {
  let ast: unknown;
  try {
    ast = parse(text, {
      sourceType: 'module',
      errorRecovery: false,
      plugins: pluginFor(file)
    });
  } catch (error) {
    throw new QualityInputError(
      'QUALITY_STYLE_PARSE_FAILED',
      `${file}: ${(error as Error).message}`
    );
  }
  const declarations: InlineStyleDeclaration[] = [];
  walk(ast, (node) => {
    if (!isStyleAttribute(node)) return;
    const value = node['value'];
    if (!isNode(value) || value['type'] !== 'JSXExpressionContainer') return;
    declarations.push(...inlineDeclarations(value['expression']));
  });
  return declarations;
}
