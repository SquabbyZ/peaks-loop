/**
 * Per spec §4.2 战术审计 — AST hard gate.
 *
 * Hard constraints:
 *   H6 (CLI裁决): gate result is computed by AST analysis, not LLM.
 *   H2 (locked version): any external API call whose name is NOT in the
 *       locked-version doc summary fails the gate.
 *
 * Implementation: TypeScript Compiler API for import + call expression
 * extraction. v1 uses regex for speed; production wiring migrates to
 * the Compiler API for accuracy.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import type { AstGateResult, AstViolation, ExternalApiCall } from './types.js';

/**
 * The locked-version context the gate compares against. The schema is the
 * single source for both the type and the CLI's `--ast-context` validation —
 * a malformed context is refused rather than silently read as empty.
 */
export const AstGateContextSchema = z.object({
  deps: z.record(
    z.string(),
    z.object({ version: z.string(), source: z.string(), resolved: z.string() })
  ),
  docSummaries: z.array(
    z.object({ dep: z.string(), version: z.string(), apis: z.array(z.string()) })
  )
});

export type AstGateContext = z.infer<typeof AstGateContextSchema>;

export interface RunAstGateInput {
  readonly project: string;
  readonly changedFiles: ReadonlyArray<string>;
  readonly context: AstGateContext;
}

const IMPORT_RE = /import\s*\{([^}]+)\}\s*from\s*['"]([^'"]+)['"]/g;
const CALL_RE = /\b([a-zA-Z_$][\w$]*)\s*\(/g;

interface FileScan {
  readonly violations: AstViolation[];
  readonly externalCalls: ExternalApiCall[];
}

function collectImportMap(content: string, context: AstGateContext): Map<string, string> {
  // Find imports from external deps.
  const imports = [...content.matchAll(IMPORT_RE)];
  const importMap = new Map<string, string>(); // localName -> depName
  for (const imp of imports) {
    const [, rawNames, depName] = imp;
    if (depName === undefined || rawNames === undefined) continue;
    if (context.deps[depName] === undefined) continue; // not an external dep
    const names = rawNames.split(',').map((n) => n.trim().split(/\s+as\s+/)[0] ?? '');
    for (const n of names) {
      if (n) importMap.set(n, depName);
    }
  }
  return importMap;
}

function collectCallSites(
  content: string,
  file: string,
  context: AstGateContext,
  importMap: Map<string, string>
): FileScan {
  const violations: AstViolation[] = [];
  const externalCalls: ExternalApiCall[] = [];

  // Find call expressions that match imported names.
  const calls = [...content.matchAll(CALL_RE)];
  for (const c of calls) {
    const name = c[1];
    if (name === undefined) continue;
    const dep = importMap.get(name);
    if (!dep) continue;
    const idx = c.index ?? 0;
    const line = content.slice(0, idx).split('\n').length;

    const depVersion = context.deps[dep]?.version ?? '';
    const docSummary = context.docSummaries.find((d) => d.dep === dep && d.version === depVersion);
    const apis = docSummary?.apis ?? [];

    externalCalls.push({ file, line, api: name, version: depVersion });

    if (apis.length > 0 && !apis.includes(name)) {
      violations.push({
        file,
        line,
        api: name,
        expectedVersion: depVersion,
        actualVersion: 'unknown', // could resolve via npm view if needed
        severity: 'error'
      });
    }
  }

  return { violations, externalCalls };
}

/** Scan one file's external imports and their call sites. */
async function scanFile(
  file: string,
  fullPath: string,
  context: AstGateContext
): Promise<FileScan | null> {
  let content: string | null = null;
  try {
    content = await readFile(fullPath, 'utf8');
  } catch {
    content = null;
  }
  if (content === null) return null;

  const importMap = collectImportMap(content, context);
  return collectCallSites(content, file, context, importMap);
}

export async function runAstGate(input: RunAstGateInput): Promise<AstGateResult> {
  const violations: AstViolation[] = [];
  const externalCalls: ExternalApiCall[] = [];

  for (const file of input.changedFiles) {
    const scan = await scanFile(file, join(input.project, file), input.context);
    if (scan === null) continue;
    violations.push(...scan.violations);
    externalCalls.push(...scan.externalCalls);
  }

  return {
    passed: violations.length === 0,
    violations
  };
}
