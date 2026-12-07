// src/services/scan/hook-convention-declarations.ts
//
// Finds a hook file's exported declarations and reads each one's own return
// shape. Bodies are located from the PARAMETER LIST, never by scanning for the
// next `(`, so an `if (`, `for (`, `switch (` or nested arrow inside the body
// cannot be mistaken for the hook's signature.

import type { HookObservation, HookReturnShape } from './scan-types.js';
import {
  findBlockBody,
  matchParen,
  readExpression,
  scanBlockBody,
  skipSpace
} from './hook-convention-text-scan.js';
import { classifyReturn, type ClassifiedReturn } from './hook-convention-return.js';
import { strictDominantOf } from './hook-convention-dominant.js';

const USE_PREFIX_RE = /^use[A-Z0-9_]/;
const MAPPER_PATH_RE = /mapper/i;

/**
 * How many characters precede a declaration's parameter list, which decides
 * where its body starts:
 *  - `function`: the head ends after `function`/the name, params follow.
 *  - `paren`:    the head ends just past the params' opening `(`.
 *  - `wrapper`:  the head ends just past a `useX(` call's opening `(`; the
 *                hook body is the first argument's body.
 */
type DeclarationForm = 'function' | 'paren' | 'wrapper';

const EXPORTED_DECL_PATTERNS: { pattern: RegExp; form: DeclarationForm }[] = [
  { pattern: /export\s+default\s+(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/g, form: 'function' },
  { pattern: /export\s+(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/g, form: 'function' },
  {
    pattern:
      /export\s+const\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s+)?(?:function\b|(?:<[^<>]*>\s*)?\()/g,
    form: 'paren'
  },
  {
    pattern: /export\s+const\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s+)?use[A-Z0-9_][\w$]*\s*\(/g,
    form: 'wrapper'
  }
];
const IMPORT_SPECIFIER_RE = /^([ \t]*)import\s+(?:[\s\S]{0,500}?\sfrom\s+)?['"]([^'"]+)['"]/gm;

type ExportedDeclaration = {
  name: string;
  form: DeclarationForm;
  /** Index one past the matched declaration head. */
  headEnd: number;
  /** Index one past this declaration's region (the next declaration, or EOF). */
  limit: number;
};

type BodyLocation = { kind: 'block'; openBrace: number } | { kind: 'expression'; from: number };

export function findExportedDeclarations(masked: string): ExportedDeclaration[] {
  const heads: { name: string; start: number; headEnd: number; form: DeclarationForm }[] = [];
  for (const entry of EXPORTED_DECL_PATTERNS) {
    entry.pattern.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = entry.pattern.exec(masked)) !== null) {
      const name = match[1];
      if (name !== undefined) {
        const raw = match[0];
        heads.push({
          name,
          start: match.index,
          headEnd: match.index + raw.length,
          // `export const x = function (…)` ends on the keyword, not on a `(`.
          form: raw.endsWith('function') ? 'function' : entry.form
        });
      }
    }
  }
  heads.sort((a, b) => a.start - b.start);
  const declarations: ExportedDeclaration[] = [];
  for (const [index, head] of heads.entries()) {
    const next = heads[index + 1];
    declarations.push({
      name: head.name,
      form: head.form,
      headEnd: head.headEnd,
      limit: next === undefined ? masked.length : next.start
    });
  }
  return declarations;
}

function locateBody(text: string, declaration: ExportedDeclaration): BodyLocation | null {
  const { form, headEnd, limit } = declaration;
  let paramsOpen: number;
  if (form === 'paren') {
    paramsOpen = headEnd - 1; // the head ends on the params' opening paren
  } else {
    // `function name(…)` / `= function (…)`: the next `(` is the params.
    // Wrapper form `= useX(…)`: the next `(` is the callback's params.
    const found = text.indexOf('(', headEnd);
    if (found === -1 || found >= limit) return null;
    paramsOpen = found;
  }
  const paramsClose = matchParen(text, paramsOpen, limit);
  if (paramsClose === -1) return null;
  const block = findBlockBody(text, paramsClose + 1, limit);
  if (block !== -1) return { kind: 'block', openBrace: block };
  const afterParams = skipSpace(text, paramsClose + 1, limit);
  if (text.startsWith('=>', afterParams)) {
    return { kind: 'expression', from: skipSpace(text, afterParams + 2, limit) };
  }
  return null;
}

export function readReturnShape(
  masked: string,
  declaration: ExportedDeclaration
): ClassifiedReturn {
  const body = locateBody(masked, declaration);
  if (body === null) return { shape: 'other', signature: null };
  const expressions =
    body.kind === 'expression'
      ? [masked.slice(body.from, readExpression(masked, body.from, declaration.limit).next)]
      : scanBlockBody(masked, body.openBrace);
  if (expressions.length === 0) return { shape: 'other', signature: null };

  const classified = expressions.map(classifyReturn);
  const shape: HookReturnShape =
    strictDominantOf(classified.map((entry) => entry.shape)) ?? 'other';
  if (shape !== 'object') return { shape, signature: null };
  const signatures: string[] = [];
  for (const entry of classified) {
    if (entry.shape === 'object' && entry.signature !== null) signatures.push(entry.signature);
  }
  return { shape, signature: strictDominantOf(signatures) };
}

/**
 * True when the file imports a module whose PATH matches /mapper/i. Reads the
 * RAW text (a specifier is itself a string literal, which the mask would
 * blank) and cross-checks against the masked text so a commented-out import
 * does not count: the mask leaves spaces where a real `import` keyword was.
 */
export function fileImportsMapper(raw: string, masked: string): boolean {
  IMPORT_SPECIFIER_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = IMPORT_SPECIFIER_RE.exec(raw)) !== null) {
    const indentation = match[1];
    const specifier = match[2];
    if (indentation === undefined || specifier === undefined) continue;
    if (!MAPPER_PATH_RE.test(specifier)) continue;
    if (masked.startsWith('import', match.index + indentation.length)) return true;
  }
  return false;
}

export function readHooksFromMasked(masked: string, file: string): HookObservation[] {
  return findExportedDeclarations(masked).map((declaration) => {
    const classified = readReturnShape(masked, declaration);
    return {
      file,
      name: declaration.name,
      usePrefix: USE_PREFIX_RE.test(declaration.name),
      returnShape: classified.shape,
      returnSignature: classified.signature
    };
  });
}

export type { ExportedDeclaration };
