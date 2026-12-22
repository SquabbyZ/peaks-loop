import type { Dirent } from 'node:fs';
import { relative, resolve } from 'node:path';
import { readFile } from 'node:fs/promises';
import { isDirectory } from 'peaks-loop-shared/fs';

import { normalizePath } from '../../shared/path-utils.js';
import type {
  CapabilityCoverageMismatch,
  CapabilityMappingRow,
  CoverageSummary,
  CoverageValidation
} from './coverage-evidence-types.js';

/**
 * Parse the `## Capability Mapping` block out of a proposal.md.
 *
 * Accepted shape (markdown table):
 *
 *     ## Capability Mapping
 *
 *     | capability | source | testAnchor |
 *     | --- | --- | --- |
 *     | quality-gates | src/services/openspec/openspec-archive-service.ts | tests/unit/openspec-archive-service.test.ts |
 *     | artifact-workspace | src/services/openspec/artifact-boundary.ts | tests/unit/services/openspec/artifact-boundary.test.ts |
 *
 * Returns `{ present: false }` when the heading is missing (Fix-6B back-compat:
 * the change does not declare a mapping, so no per-capability check is possible
 * and the gate stays at Fix-6A's declarative level).
 */
export async function parseCapabilityMapping(proposalPath: string): Promise<{
  rows: ReadonlyArray<CapabilityMappingRow>;
  present: boolean;
}> {
  let raw: string;
  try {
    raw = await readFile(proposalPath, 'utf8');
  } catch {
    return { rows: [], present: false };
  }

  const lines = raw.split(/\r?\n/);
  const headingIdx = lines.findIndex((line) => /^##\s+Capability\s+Mapping\s*$/.test(line));
  if (headingIdx === -1) {
    return { rows: [], present: false };
  }

  const rows: CapabilityMappingRow[] = [];
  let i = headingIdx + 1;
  let inFence = false;
  while (i < lines.length) {
    const line = lines[i];
    if (line === undefined) break;
    if (!inFence && /^##\s+/.test(line)) break;
    if (/^```/.test(line.trim())) {
      inFence = !inFence;
      i += 1;
      continue;
    }
    if (inFence) {
      i += 1;
      continue;
    }
    const parsed = parseCapabilityRow(line);
    if (parsed !== null) {
      rows.push({ ...parsed, line: i + 1 });
    }
    i += 1;
  }

  return { rows, present: true };
}

function parseCapabilityRow(line: string): Omit<CapabilityMappingRow, 'line'> | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith('|')) return null;
  const cells = trimmed
    .split('|')
    .slice(1, -1)
    .map((c) => c.trim());
  if (cells.length < 2) return null;
  const capability = cells[0];
  const source = cells[1];
  const testAnchor = cells[2];
  if (capability === undefined || source === undefined) return null;
  if (capability.toLowerCase() === 'capability' && source.toLowerCase() === 'source') return null;
  if (/^-+$/.test(capability.replace(/\s+/g, ''))) return null;
  const row: Omit<CapabilityMappingRow, 'line'> = {
    capability,
    source: normalizePath(source).replace(/^\.\//, '').replace(/\/$/, '')
  };
  if (testAnchor !== undefined && testAnchor !== '') {
    row.testAnchor = testAnchor;
  }
  return row;
}

/**
 * Resolve the source files that a capability row covers.
 *
 * - File path: returns `[file]`.
 * - Directory path: returns every `*.ts` file recursively under it (relative
 *   to `projectRoot`, POSIX separators). Non-TS files are excluded because
 *   the summary only carries TS source modules.
 */
export async function resolveCapabilityFiles(input: {
  projectRoot: string;
  row: CapabilityMappingRow;
}): Promise<ReadonlyArray<string>> {
  const abs = resolve(input.projectRoot, input.row.source);
  if (!(await isDirectory(abs))) {
    const rel = normalizePath(relative(input.projectRoot, abs));
    return [rel];
  }
  return await walkTsFiles(abs, input.projectRoot);
}

async function walkTsFiles(absRoot: string, projectRoot: string): Promise<string[]> {
  // Lightweight walk; avoids pulling in fast-glob for one offscreen consumer.
  const { readdir } = await import('node:fs/promises');
  const out: string[] = [];
  const stack = [absRoot];
  while (stack.length > 0) {
    const dir = stack.pop() as string;
    let entries: Dirent[];
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = `${dir}/${entry.name}`;
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile() && entry.name.endsWith('.ts')) {
        const rel = normalizePath(relative(projectRoot, full));
        out.push(rel);
      }
    }
  }
  return out.sort();
}

type FailingFile = {
  path: string;
  actual: { statements: number; branches: number; functions: number; lines: number };
  reason: 'below-threshold' | 'missing-from-summary';
};

/** One file's verdict against the summary: `null` when it is at 100% on all four metrics. */
function evaluateFile(summary: CoverageSummary, file: string): FailingFile | null {
  const entry = summary.files.get(file);
  if (entry === undefined) {
    return {
      path: file,
      actual: { statements: 0, branches: 0, functions: 0, lines: 0 },
      reason: 'missing-from-summary'
    };
  }
  if (
    entry.statements.pct !== 100 ||
    entry.branches.pct !== 100 ||
    entry.functions.pct !== 100 ||
    entry.lines.pct !== 100
  ) {
    return {
      path: file,
      actual: {
        statements: entry.statements.pct,
        branches: entry.branches.pct,
        functions: entry.functions.pct,
        lines: entry.lines.pct
      },
      reason: 'below-threshold'
    };
  }
  return null;
}

/**
 * Validate per-capability coverage. Each capability row's `source` is resolved
 * to one or more files; each file must appear in the summary with all four
 * metrics at exactly 100%.
 *
 * Returns `{ ok: true }` when every capability passes; `{ ok: false, mismatches }`
 * otherwise. The caller is responsible for rendering the mismatches into the
 * `OPENSPEC_COVERAGE_EVIDENCE_MISMATCH` error envelope.
 */
export async function validateCapabilityCoverage(input: {
  projectRoot: string;
  summary: CoverageSummary;
  rows: ReadonlyArray<CapabilityMappingRow>;
}): Promise<CoverageValidation> {
  const mismatches: CapabilityCoverageMismatch[] = [];

  for (const row of input.rows) {
    const files = await resolveCapabilityFiles({ projectRoot: input.projectRoot, row });
    const failing: FailingFile[] = [];
    for (const file of files) {
      const verdict = evaluateFile(input.summary, file);
      if (verdict !== null) {
        failing.push(verdict);
      }
    }

    if (failing.length > 0) {
      mismatches.push({
        capability: row.capability,
        source: row.source,
        failingFiles: failing
      });
    }
  }

  if (mismatches.length === 0) {
    return { ok: true };
  }
  return { ok: false, mismatches };
}
