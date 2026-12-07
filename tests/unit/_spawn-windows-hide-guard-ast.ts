// tests/unit/spawn-windows-hide-guard-ast.ts
//
// AST primitives for the windowsHide drift guard, split out of
// spawn-windows-hide-guard.test.ts (5.0.8) to keep every file under the cap.
// The detection semantics are unchanged; read that test file's header for the
// guard's contract and its documented limits.

import { sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as ts from 'typescript';

export const PROJECT_ROOT = fileURLToPath(new URL('../..', import.meta.url));

/** Roots scanned for `child_process` importers. */
export const SCAN_ROOTS = ['src', 'tests', 'scripts', 'packages'] as const;

/**
 * Directory names never descended into, pruned by NAME only. This set is
 * consulted in the walk's per-entry loop; no file is opened to decide it.
 */
export const PRUNED_DIRECTORY_NAMES = new Set([
  'node_modules',
  'dist',
  '.git',
  'coverage',
  '.peaks',
  '.turbo',
  'build',
  'out',
  '.next'
]);

export const SCANNED_EXTENSIONS = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.mjs', '.cjs']);

const CHILD_PROCESS_SPECIFIERS = new Set(['child_process', 'node:child_process']);

export const CHILD_PROCESS_ENTRY_POINTS = new Set([
  'spawn',
  'spawnSync',
  'execFile',
  'execFileSync',
  'exec',
  'execSync',
  // `fork` is a window source too — it is `spawn` plus an IPC channel, and the
  // detached cron daemon in `cron-scheduler-commands.ts` is exactly the shape
  // that otherwise leaves a console window behind.
  'fork'
]);

export type Bindings = {
  /** Local names bound to one of CHILD_PROCESS_ENTRY_POINTS — `import { spawn as
   *  nodeSpawn }` binds `nodeSpawn`, which is what a call site uses. */
  readonly named: Set<string>;
  /** `import * as cp` / `const cp = require(…)` / `const cp = await import(…)`. */
  readonly namespaces: Set<string>;
  /** same-file aliases, e.g. `const spawnFn = deps.spawnFn ?? spawn`. */
  readonly aliases: Set<string>;
};

/** Same-file `const X = { … }` literals, so `{ ...X, env }` can be resolved. */
export type ObjectLiterals = ReadonlyMap<string, ts.ObjectLiteralExpression>;

export type SpawnSite = {
  readonly line: number;
  readonly callee: string;
  readonly ok: boolean;
  readonly why: string;
};

export function toPosix(path: string): string {
  return path.split(sep).join('/');
}

export function parseSource(source: string, fileName: string): ts.SourceFile {
  const scriptKind = fileName.endsWith('.tsx')
    ? ts.ScriptKind.TSX
    : /\.(js|mjs|cjs)$/.test(fileName)
      ? ts.ScriptKind.JS
      : ts.ScriptKind.TS;
  return ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, scriptKind);
}
// ---------------------------------------------------------------------------
// Discovery — part 2: per-file AST verdict. No file's result can affect another.
// ---------------------------------------------------------------------------

function unwrap(expression: ts.Expression): ts.Expression {
  let current = expression;
  for (;;) {
    if (ts.isParenthesizedExpression(current)) {
      current = current.expression;
      continue;
    }
    if (ts.isAsExpression(current) || ts.isTypeAssertionExpression(current)) {
      current = current.expression;
      continue;
    }
    if (ts.isNonNullExpression(current)) {
      current = current.expression;
      continue;
    }
    if (ts.isAwaitExpression(current)) {
      current = current.expression;
      continue;
    }
    return current;
  }
}

export function isChildProcessSpecifier(node: ts.Node | undefined): boolean {
  return node !== undefined && ts.isStringLiteral(node) && CHILD_PROCESS_SPECIFIERS.has(node.text);
}

/** `import('node:child_process')` — the CALL form, not the `import('…')` TYPE. */
function isDynamicImportOfChildProcess(expression: ts.Expression): boolean {
  return (
    ts.isCallExpression(expression) &&
    expression.expression.kind === ts.SyntaxKind.ImportKeyword &&
    isChildProcessSpecifier(expression.arguments[0])
  );
}

/** `require('node:child_process')` */
function isRequireOfChildProcess(expression: ts.Expression): boolean {
  return (
    ts.isCallExpression(expression) &&
    ts.isIdentifier(expression.expression) &&
    expression.expression.text === 'require' &&
    isChildProcessSpecifier(expression.arguments[0])
  );
}

/** The expression evaluates to the `child_process` MODULE OBJECT. */
export function isChildProcessModuleValue(expression: ts.Expression): boolean {
  const inner = unwrap(expression);
  return isDynamicImportOfChildProcess(inner) || isRequireOfChildProcess(inner);
}

/** Bound to the `child_process` entry point named `importedName`? */
export function isEntryPointName(node: ts.Node | undefined): boolean {
  return node !== undefined && ts.isIdentifier(node) && CHILD_PROCESS_ENTRY_POINTS.has(node.text);
}

/**
 * A declaration that cannot spawn: `import type { ChildProcess } from
 * 'node:child_process'` and `import { type ChildProcess } from …` name the
 * module but bind nothing callable, so they must not put a file in scope.
 */
function isTypeOnlyChildProcessImport(statement: ts.ImportDeclaration): boolean {
  const clause = statement.importClause;
  if (clause === undefined) return false;
  if (clause.isTypeOnly) return true;
  const bindings = clause.namedBindings;
  if (bindings === undefined || ts.isNamespaceImport(bindings)) return false;
  return bindings.elements.length > 0 && bindings.elements.every((element) => element.isTypeOnly);
}

/**
 * Does this file introduce `child_process` at all? Static ESM import, `import x
 * = require(…)`, CJS `require(<literal>)`, or dynamic `import(<literal>)`.
 */
export function importsChildProcess(sourceFile: ts.SourceFile): boolean {
  let hit = false;
  const visit = (node: ts.Node): void => {
    if (
      ts.isImportDeclaration(node) &&
      isChildProcessSpecifier(node.moduleSpecifier) &&
      !isTypeOnlyChildProcessImport(node)
    ) {
      hit = true;
    }
    if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference) &&
      isChildProcessSpecifier(node.moduleReference.expression)
    ) {
      hit = true;
    }
    if (ts.isCallExpression(node)) {
      if (isDynamicImportOfChildProcess(node) || isRequireOfChildProcess(node)) hit = true;
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return hit;
}

/**
 * Which argument is the options object? Not simply the last one:
 * `execFile(cmd, args, opts, cb)` and `exec(cmd, opts, cb)` put a CALLBACK last,
 * and the first version of this guard read that callback as the options — so
 * `src/shared/process.ts` and `packages/…/vendor/detect-binary.ts`, which both
 * pass a real options object WITHOUT `windowsHide`, were reported as
 * "not statically visible" instead of as the violations they are.
 *
 * Steps over trailing function literals. `execFile(cmd, args, cb)` then yields
 * the args array, which is correctly reported as "not an options object" — the
 * call really does pass none, and the window really does pop.
 */
export function optionsArgumentOf(node: ts.CallExpression): ts.Expression | undefined {
  let index = node.arguments.length - 1;
  while (index >= 0) {
    const argument = node.arguments[index];
    if (argument === undefined) return undefined;
    if (ts.isArrowFunction(argument) || ts.isFunctionExpression(argument)) {
      index -= 1;
      continue;
    }
    return argument;
  }
  return undefined;
}
