// tests/unit/spawn-windows-hide-guard-bindings.ts
//
// Binding resolution and the per-call-site verdict for the windowsHide drift
// guard, split out of spawn-windows-hide-guard.test.ts (5.0.8). The detection
// semantics are unchanged.

import * as ts from 'typescript';
import {
  CHILD_PROCESS_ENTRY_POINTS,
  type Bindings,
  type ObjectLiterals,
  type SpawnSite,
  isChildProcessModuleValue,
  isChildProcessSpecifier,
  isEntryPointName,
  optionsArgumentOf
} from './_spawn-windows-hide-guard-ast.js';

function collectBindings(sourceFile: ts.SourceFile): Bindings {
  const named = new Set<string>();
  const namespaces = new Set<string>();
  const aliases = new Set<string>();
  const bindings: Bindings = { named, namespaces, aliases };

  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement)) continue;
    if (!isChildProcessSpecifier(statement.moduleSpecifier)) continue;
    if (statement.importClause?.isTypeOnly === true) continue;
    const clause = statement.importClause?.namedBindings;
    if (clause === undefined) continue;
    if (ts.isNamespaceImport(clause)) {
      namespaces.add(clause.name.text);
      continue;
    }
    for (const element of clause.elements) {
      // `import { spawn as nodeSpawn }` — the LOCAL name is what the call uses,
      // but the IMPORTED name is what says it is an entry point.
      if (element.isTypeOnly) continue;
      if (!isEntryPointName(element.propertyName ?? element.name)) continue;
      named.add(element.name.text);
    }
  }

  // Value bindings and aliases, in document order so `const a = spawn;` then
  // `const b = a;` both resolve, and so a `require`/dynamic-import namespace is
  // known before a later alias points at it.
  const visit = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && node.initializer !== undefined) {
      const initializer = node.initializer;
      if (isChildProcessModuleValue(initializer)) {
        if (ts.isIdentifier(node.name)) {
          namespaces.add(node.name.text);
        } else if (ts.isObjectBindingPattern(node.name)) {
          for (const element of node.name.elements) {
            if (!ts.isIdentifier(element.name)) continue;
            if (!isEntryPointName(element.propertyName ?? element.name)) continue;
            named.add(element.name.text);
          }
        }
      } else if (ts.isIdentifier(node.name) && isChildProcessRef(initializer, bindings)) {
        aliases.add(node.name.text);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return bindings;
}

/**
 * `const execFileAsync = promisify(execFile)` — the shape three files in this
 * repo use, and the one that hid two un-hidden spawns on the per-turn
 * `peaks code context-now` probe path until this pass. `promisify` returns a
 * function with the SAME parameter list, so a call through it is a call site.
 * Covers `promisify(x)` and `util.promisify(x)`.
 */
function isPromisifiedChildProcessRef(expression: ts.Expression, bindings: Bindings): boolean {
  if (!ts.isCallExpression(expression) || expression.arguments.length !== 1) return false;
  const callee = expression.expression;
  const isPromisify =
    (ts.isIdentifier(callee) && callee.text === 'promisify') ||
    (ts.isPropertyAccessExpression(callee) &&
      ts.isIdentifier(callee.name) &&
      callee.name.text === 'promisify');
  if (!isPromisify) return false;
  const argument = expression.arguments[0];
  return argument !== undefined && isChildProcessRef(argument, bindings);
}

function isChildProcessRef(expression: ts.Expression, bindings: Bindings): boolean {
  if (ts.isIdentifier(expression)) {
    return bindings.named.has(expression.text) || bindings.aliases.has(expression.text);
  }
  if (
    ts.isPropertyAccessExpression(expression) &&
    ts.isIdentifier(expression.expression) &&
    ts.isIdentifier(expression.name)
  ) {
    return (
      bindings.namespaces.has(expression.expression.text) &&
      CHILD_PROCESS_ENTRY_POINTS.has(expression.name.text)
    );
  }
  if (isPromisifiedChildProcessRef(expression, bindings)) return true;
  if (ts.isParenthesizedExpression(expression))
    return isChildProcessRef(expression.expression, bindings);
  if (ts.isBinaryExpression(expression)) {
    const kind = expression.operatorToken.kind;
    if (kind === ts.SyntaxKind.QuestionQuestionToken || kind === ts.SyntaxKind.BarBarToken) {
      return (
        isChildProcessRef(expression.left, bindings) ||
        isChildProcessRef(expression.right, bindings)
      );
    }
  }
  if (ts.isConditionalExpression(expression)) {
    return (
      isChildProcessRef(expression.whenTrue, bindings) ||
      isChildProcessRef(expression.whenFalse, bindings)
    );
  }
  return false;
}

/**
 * Same-file `const X = { … }` literals. `const` only: a `let` can be
 * reassigned, and resolving a reassigned binding to its initializer would
 * invent a verdict.
 */
function collectObjectLiterals(sourceFile: ts.SourceFile): Map<string, ts.ObjectLiteralExpression> {
  const literals = new Map<string, ts.ObjectLiteralExpression>();
  const visit = (node: ts.Node): void => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer !== undefined &&
      ts.isObjectLiteralExpression(node.initializer) &&
      ts.isVariableDeclarationList(node.parent) &&
      (node.parent.flags & ts.NodeFlags.Const) !== 0
    ) {
      literals.set(node.name.text, node.initializer);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return literals;
}

function callSiteIfChildProcess(
  node: ts.CallExpression,
  bindings: Bindings
): { callee: string; options: ts.Expression | undefined } | null {
  const callee = node.expression;
  if (ts.isIdentifier(callee)) {
    if (!bindings.named.has(callee.text) && !bindings.aliases.has(callee.text)) return null;
    return { callee: callee.text, options: optionsArgumentOf(node) };
  }
  if (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.name)) {
    if (!CHILD_PROCESS_ENTRY_POINTS.has(callee.name.text)) return null;
    const owner = callee.expression;
    const ownedByNamespace = ts.isIdentifier(owner) && bindings.namespaces.has(owner.text);
    if (!ownedByNamespace && !isChildProcessModuleValue(owner)) return null;
    return {
      callee: `${ts.isIdentifier(owner) ? owner.text : 'child_process'}.${callee.name.text}`,
      options: optionsArgumentOf(node)
    };
  }
  return null;
}

/**
 * Same-file `X.windowsHide = true` assignments, so an options object built in a
 * literal and then flag-set conditionally still counts as hidden.
 *
 * Why this exists: `packages/peaks-loop-internal-runtime/src/process-supervisor.ts`
 * sets `windowsHide` only on win32 and pins that split in
 * `tests/unit/runtime/process-supervisor-in-shell.test.ts` cases 1a/1b — POSIX
 * must NOT get the flag, Windows must. Demanding it in the literal would mean
 * deleting a deliberate, separately-tested platform contract to satisfy a
 * syntax preference. So the guard asks the property instead: *is this object
 * given the flag?* It does NOT verify that the assignment is unconditional or
 * reachable — that is the business of the test that owns the platform split.
 */
function collectWindowsHideAssignments(sourceFile: ts.SourceFile): Set<string> {
  const assigned = new Set<string>();
  const visit = (node: ts.Node): void => {
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isPropertyAccessExpression(node.left) &&
      ts.isIdentifier(node.left.expression) &&
      ts.isIdentifier(node.left.name) &&
      node.left.name.text === 'windowsHide' &&
      node.right.kind === ts.SyntaxKind.TrueKeyword
    ) {
      assigned.add(node.left.expression.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return assigned;
}

function propertyNameOf(property: ts.ObjectLiteralElementLike): string | null {
  if (!ts.isPropertyAssignment(property) && !ts.isShorthandPropertyAssignment(property))
    return null;
  const key = property.name;
  if (ts.isIdentifier(key) || ts.isStringLiteral(key)) return key.text;
  return null;
}

function hasWindowsHideTrue(
  options: ts.Expression | undefined,
  literals: ObjectLiterals,
  assigned: ReadonlySet<string>,
  visited: ReadonlySet<string>
): { ok: boolean; why: string } {
  if (options === undefined) {
    return {
      ok: false,
      why: 'no options argument at all — `windowsHide` cannot be set, the window will pop'
    };
  }
  // `spawn(cmd, args, OPTS)` where `const OPTS = { … }` in this file: resolve to
  // the literal. Without this, `ocr-18-acquire.ts` (which DOES set
  // `windowsHide: true`, in a shared `options` const) reads as a defect.
  if (ts.isIdentifier(options) && !visited.has(options.text)) {
    const next = new Set(visited);
    next.add(options.text);
    if (assigned.has(options.text)) return { ok: true, why: '' };
    const inlined = literals.get(options.text);
    if (inlined !== undefined) return hasWindowsHideTrue(inlined, literals, assigned, next);
  }
  if (!ts.isObjectLiteralExpression(options)) {
    // The argument found is an argv array or a bare argument, not an options
    // object: `spawn('c')`, `execFileSync('tar', ['-xzf', t])`. That call passes
    // no options at all, and saying so is more useful than "not an object
    // literal", which reads as if an options object were being hidden.
    const looksLikeArgv =
      ts.isArrayLiteralExpression(options) ||
      ts.isStringLiteralLike(options) ||
      ts.isNumericLiteral(options);
    return {
      ok: false,
      why: looksLikeArgv
        ? 'no options argument at all — `windowsHide` cannot be set, the window will pop'
        : 'options are not an object literal here; `windowsHide` is not statically visible'
    };
  }
  let sawInlinedLiteral = false;
  for (const property of options.properties) {
    if (ts.isSpreadAssignment(property)) {
      const target = property.expression;
      if (ts.isIdentifier(target) && !visited.has(target.text)) {
        const inlined = literals.get(target.text);
        if (inlined !== undefined) {
          sawInlinedLiteral = true;
          const next = new Set(visited);
          next.add(target.text);
          const verdict = hasWindowsHideTrue(inlined, literals, assigned, next);
          if (verdict.ok) return verdict;
        }
      }
      continue;
    }
    if (propertyNameOf(property) !== 'windowsHide') continue;
    if (ts.isShorthandPropertyAssignment(property)) {
      return { ok: false, why: '`windowsHide` is present but not the literal `true`' };
    }
    if (
      ts.isPropertyAssignment(property) &&
      property.initializer.kind === ts.SyntaxKind.TrueKeyword
    ) {
      return { ok: true, why: '' };
    }
    return { ok: false, why: '`windowsHide` is present but not the literal `true`' };
  }
  return {
    ok: false,
    why: sawInlinedLiteral
      ? 'object literal options with a spread whose source object also lacks `windowsHide`'
      : 'object literal options without a `windowsHide` property'
  };
}

export function sitesOfSourceFile(sourceFile: ts.SourceFile): readonly SpawnSite[] {
  const bindings = collectBindings(sourceFile);
  const literals = collectObjectLiterals(sourceFile);
  const assigned = collectWindowsHideAssignments(sourceFile);
  const sites: SpawnSite[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const hit = callSiteIfChildProcess(node, bindings);
      if (hit !== null) {
        const verdict = hasWindowsHideTrue(hit.options, literals, assigned, new Set<string>());
        const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
        sites.push({ line: line + 1, callee: hit.callee, ok: verdict.ok, why: verdict.why });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return sites;
}

/**
 * `vi.mock('node:child_process')` matches. Call sites in such a file target the
 * mock, so no process is created and no window can pop — `windowsHide` there is
 * noise, and pinning it as debt would claim a defect that does not exist.
 */
export function mocksChildProcess(sourceFile: ts.SourceFile): boolean {
  let hit = false;
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      ts.isIdentifier(node.expression.name) &&
      node.expression.name.text === 'mock' &&
      isChildProcessSpecifier(node.arguments[0])
    ) {
      hit = true;
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return hit;
}
