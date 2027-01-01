/**
 * API surface scan service.
 *
 * Walks the project for CLI subcommands, service-level public exports,
 * public types, and module-level constants. Output feeds the tech-doc
 * "Existing API / Component Inventory" section. Read-only — no writes.
 *
 * Pattern follows `libraries-service.ts` (readFileSync + readdir; pure
 * data shape; no AST parsing). karpathy §2: minimum code, no abstractions.
 */

import type { Dirent } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { lineOf, parseIncludeDirs, uniqueByName } from './api-surface-helpers.js';
import type {
  ApiSurfaceOptions,
  ApiSurfaceReport,
  CliEntry,
  ConstantEntry,
  ServiceEntry,
  TypeEntry
} from './api-surface-types.js';

// Re-exported so every importer keeps resolving these names from THIS path
// (300-line cap split; the declarations live in `api-surface-types.ts`).
export type {
  ApiSurfaceOptions,
  CliEntry,
  ServiceEntry,
  TypeEntry,
  ConstantEntry,
  ApiSurfaceReport
};

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'coverage']);
const CLI_DESCRIPTION_MAX_CHARS = 120;
const ASYNC_LOOKBEHIND_CHARS = 10;
const ASYNC_LOOKAHEAD_CHARS = 30;

const COMMAND_RE = /\.command\(\s*['"]([^'"]+)['"]\s*\)\s*\.description\(\s*['"]([^'"]+)['"]/g;
const EXPORT_FUNCTION_RE = /^export\s+(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/gm;
const EXPORT_CLASS_RE = /^export\s+class\s+([A-Za-z_$][\w$]*)/gm;
const EXPORT_CONST_RE = /^export\s+const\s+([A-Za-z_$][\w$]*)/gm;
const EXPORT_INTERFACE_RE = /^export\s+interface\s+([A-Za-z_$][\w$]*)/gm;
const EXPORT_TYPE_RE = /^export\s+type\s+([A-Za-z_$][\w$]*)/gm;
const EXPORT_ENUM_RE = /^export\s+enum\s+([A-Za-z_$][\w$]*)/gm;

async function walkProject(projectRoot: string, includeDirs: string[]): Promise<string[]> {
  const files: string[] = [];
  for (const rel of includeDirs) {
    const abs = join(projectRoot, rel);
    if (!(await isDir(abs))) continue;
    await walkDir(abs, projectRoot, files);
  }
  return files;
}

async function walkDir(dir: string, projectRoot: string, out: string[]): Promise<void> {
  let entries: Dirent[];
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      await walkDir(full, projectRoot, out);
    } else if (entry.isFile() && entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts')) {
      // Normalize to POSIX separators: downstream filters below
      // (`rel.startsWith('src/cli/commands/')` / `'src/services/'`) expect
      // forward slashes regardless of host OS. Without this, Windows hosts
      // report zero counts because `path.relative` returns `\`-separated paths.
      out.push(relative(projectRoot, full).split(sep).join('/'));
    }
  }
}

async function isDir(p: string): Promise<boolean> {
  try {
    return (await stat(p)).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Scan the project for API surfaces. Read-only. Never throws; failures
 * surface as warnings in the report.
 */
export async function scanApiSurface(options: ApiSurfaceOptions): Promise<ApiSurfaceReport> {
  const includeDirs = parseIncludeDirs(options.includeDirs);
  const maxPerKind = options.maxPerKind ?? Number.POSITIVE_INFINITY;
  const warnings: string[] = [];

  const files = await walkProject(options.projectRoot, includeDirs);

  const cli: CliEntry[] = [];
  const service: ServiceEntry[] = [];
  const types: TypeEntry[] = [];
  const constants: ConstantEntry[] = [];

  for (const rel of files) {
    const full = join(options.projectRoot, rel);
    let content: string;
    try {
      content = await readFile(full, 'utf8');
    } catch (error) {
      warnings.push(`unreadable: ${rel}: ${(error as Error).message}`);
      continue;
    }

    if (rel.startsWith('src/cli/commands/')) {
      collectCliEntries(content, rel, cli);
    }

    if (rel.startsWith('src/services/')) {
      resetExportRegexes();
      collectServiceEntries(content, rel, service);
      collectTypeAndConstantEntries(content, rel, types, constants);
    }
  }

  const cliUnique = uniqueByName(cli).sort((a, b) => a.name.localeCompare(b.name));
  const serviceUnique = uniqueByName(service).sort(
    (a, b) => a.sourceFile.localeCompare(b.sourceFile) || a.name.localeCompare(b.name)
  );
  const typeUnique = uniqueByName(types).sort((a, b) => a.name.localeCompare(b.name));
  const constantUnique = uniqueByName(constants).sort((a, b) => a.name.localeCompare(b.name));

  return {
    projectRoot: options.projectRoot,
    scannedAt: new Date().toISOString(),
    counts: {
      cli: cliUnique.length,
      service: serviceUnique.length,
      type: typeUnique.length,
      constant: constantUnique.length
    },
    cli: Number.isFinite(maxPerKind) ? cliUnique.slice(0, maxPerKind) : cliUnique,
    service: Number.isFinite(maxPerKind) ? serviceUnique.slice(0, maxPerKind) : serviceUnique,
    type: Number.isFinite(maxPerKind) ? typeUnique.slice(0, maxPerKind) : typeUnique,
    constant: Number.isFinite(maxPerKind) ? constantUnique.slice(0, maxPerKind) : constantUnique,
    warnings
  };
}

function collectCliEntries(content: string, rel: string, out: CliEntry[]): void {
  let m: RegExpExecArray | null;
  COMMAND_RE.lastIndex = 0;
  while ((m = COMMAND_RE.exec(content)) !== null) {
    out.push({
      name: m[1] as string,
      description: (m[2] as string).slice(0, CLI_DESCRIPTION_MAX_CHARS),
      sourceFile: rel
    });
  }
}

function resetExportRegexes(): void {
  for (const re of [
    EXPORT_FUNCTION_RE,
    EXPORT_CLASS_RE,
    EXPORT_CONST_RE,
    EXPORT_INTERFACE_RE,
    EXPORT_TYPE_RE,
    EXPORT_ENUM_RE
  ]) {
    re.lastIndex = 0;
  }
}

function collectServiceEntries(content: string, rel: string, out: ServiceEntry[]): void {
  let m: RegExpExecArray | null;
  while ((m = EXPORT_FUNCTION_RE.exec(content)) !== null) {
    out.push({
      name: m[1] as string,
      kind: 'function',
      isAsync: /export\s+async\s+function/.test(
        content.slice(
          Math.max(0, m.index - ASYNC_LOOKBEHIND_CHARS),
          m.index + ASYNC_LOOKAHEAD_CHARS
        )
      ),
      sourceFile: rel,
      line: lineOf(content, m.index)
    });
  }
  while ((m = EXPORT_CLASS_RE.exec(content)) !== null) {
    out.push({
      name: m[1] as string,
      kind: 'class',
      isAsync: false,
      sourceFile: rel,
      line: lineOf(content, m.index)
    });
  }
}

function collectTypeAndConstantEntries(
  content: string,
  rel: string,
  types: TypeEntry[],
  constants: ConstantEntry[]
): void {
  let m: RegExpExecArray | null;
  while ((m = EXPORT_INTERFACE_RE.exec(content)) !== null) {
    types.push({
      name: m[1] as string,
      kind: 'interface',
      sourceFile: rel,
      line: lineOf(content, m.index)
    });
  }
  while ((m = EXPORT_TYPE_RE.exec(content)) !== null) {
    types.push({
      name: m[1] as string,
      kind: 'type',
      sourceFile: rel,
      line: lineOf(content, m.index)
    });
  }
  while ((m = EXPORT_ENUM_RE.exec(content)) !== null) {
    types.push({
      name: m[1] as string,
      kind: 'enum',
      sourceFile: rel,
      line: lineOf(content, m.index)
    });
  }
  while ((m = EXPORT_CONST_RE.exec(content)) !== null) {
    constants.push({
      name: m[1] as string,
      sourceFile: rel,
      line: lineOf(content, m.index)
    });
  }
}

export { formatApiSurfaceMarkdown } from './api-surface-format.js';
