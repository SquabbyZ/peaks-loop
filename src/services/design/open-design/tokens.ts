/**
 * The semantic tokens of an OpenDesign `tokens.css`.
 *
 * Only root definitions are read, so a `[data-theme="dark"]` override cannot
 * make a base token state-dependent. A bare `var(--x)` resolves recursively; a
 * `color-mix()`, a `calc()` or any other expression is kept as written and named
 * in `unresolvedExpressions` rather than invented as a literal.
 */
import { parseCss } from '../audit/css-blocks.js';
import {
  buildVariableTable,
  resolveVariable,
  type CssVariableTable
} from '../audit/css-variables.js';

/** A small required set, not the full upstream schema. */
export const REQUIRED_TOKENS: readonly string[] = [
  '--bg',
  '--surface',
  '--fg',
  '--muted',
  '--border',
  '--accent',
  '--accent-on',
  '--success',
  '--warn',
  '--danger',
  '--font-display',
  '--font-body',
  '--text-xs',
  '--text-sm',
  '--text-base',
  '--text-lg',
  '--text-xl',
  '--text-2xl',
  '--text-3xl',
  '--text-4xl',
  '--space-1',
  '--space-2',
  '--space-3',
  '--space-4',
  '--space-5',
  '--space-6',
  '--radius-sm',
  '--radius-md'
];

export type OpenDesignTokens = {
  tokens: Record<string, string>;
  unresolvedExpressions: string[];
  missingRequiredTokens: string[];
};

const BARE_VARIABLE = /^var\(\s*(--[\w-]+)\s*\)$/;
const EXPRESSION = /(?:var|color-mix|calc|clamp|min|max)\(/i;

type Resolved = { ok: true; value: string } | { ok: false };

function resolveValue(name: string, table: CssVariableTable, seen: ReadonlySet<string>): Resolved {
  if (seen.has(name)) return { ok: false };
  const resolution = resolveVariable(table, name);
  if (resolution.kind !== 'resolved') return { ok: false };
  const raw = resolution.value.trim();
  const reference = BARE_VARIABLE.exec(raw)?.[1];
  if (reference !== undefined) {
    return resolveValue(reference, table, new Set([...seen, name]));
  }
  if (EXPRESSION.test(raw)) return { ok: false };
  return { ok: true, value: raw };
}

/** Read the root tokens, resolve aliases and report what could not be resolved. */
export function readOpenDesignTokens(css: string): OpenDesignTokens {
  const parsed = parseCss('tokens.css', css);
  const rootDefinitions = parsed.variables.filter((definition) => definition.state === null);
  const table = buildVariableTable(rootDefinitions);
  const tokens: Record<string, string> = {};
  const unresolvedExpressions: string[] = [];
  for (const [name, definitions] of table) {
    const raw = definitions[definitions.length - 1]?.value ?? '';
    const resolved = resolveValue(name, table, new Set());
    tokens[name] = resolved.ok ? resolved.value : raw.trim();
    if (!resolved.ok) unresolvedExpressions.push(name);
  }
  const missingRequiredTokens = REQUIRED_TOKENS.filter((token) => !(token in tokens));
  return { tokens, unresolvedExpressions, missingRequiredTokens };
}
