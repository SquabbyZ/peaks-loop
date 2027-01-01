import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { isDirectory } from 'peaks-loop-shared/fs';

import {
  OpenSpecArchiveError,
  type CoverageEvidence,
  type CoverageRequirementRow
} from './openspec-archive-types.js';

/** A markdown table row needs at least capability, requirement and status. */
const MIN_EVIDENCE_CELLS = 3;

function emptyEvidence(): CoverageEvidence {
  return {
    rows: [],
    present: false,
    capabilityRows: [],
    summaryStatus: 'unavailable',
    capabilityValidation: 'not-enforced',
    staleFiles: [],
    mismatches: []
  };
}

/** Every table row below the heading, stopping at the next `##` heading. */
function parseTableRows(lines: string[], headingIdx: number): CoverageRequirementRow[] {
  const rows: CoverageRequirementRow[] = [];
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
    const parsed = parseTableRow(line);
    if (parsed !== null) {
      rows.push({ ...parsed, line: i + 1 });
    }
    i += 1;
  }
  return rows;
}

/**
 * Parse the `## Coverage Evidence` block out of a proposal.md.
 *
 * Accepted shape (markdown table):
 *
 *     ## Coverage Evidence
 *
 *     | capability | requirement | status | testAnchor |
 *     | --- | --- | --- | --- |
 *     | quality-gates | 100% coverage for included modules | covered | tests/unit/quality-gates.test.ts |
 *
 * Returns `{ present: false }` when the heading is missing. Throws
 * `OpenSpecArchiveError` with `code: 'OPENSPEC_COVERAGE_EVIDENCE_MALFORMED'`
 * when the heading is present but no parsable rows are extracted.
 */
export async function parseCoverageEvidence(proposalPath: string): Promise<CoverageEvidence> {
  let raw: string;
  try {
    raw = await readFile(proposalPath, 'utf8');
  } catch {
    return emptyEvidence();
  }

  const lines = raw.split(/\r?\n/);
  const headingIdx = lines.findIndex((line) => /^##\s+Coverage\s+Evidence\s*$/.test(line));
  if (headingIdx === -1) {
    return emptyEvidence();
  }

  const rows = parseTableRows(lines, headingIdx);
  if (rows.length === 0) {
    throw new OpenSpecArchiveError(
      'OPENSPEC_COVERAGE_EVIDENCE_MALFORMED',
      `proposal.md contains a "## Coverage Evidence" heading but no parsable requirement rows`,
      { proposalPath }
    );
  }

  return {
    ...emptyEvidence(),
    rows,
    present: true
  };
}

type RawEvidenceCells = {
  capability: string;
  requirement: string;
  statusRaw: string;
  testAnchor: string | undefined;
};

/** The trimmed cells of one markdown table row, or `null` when it is not a row. */
function parseEvidenceCells(line: string): RawEvidenceCells | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith('|')) return null;
  const cells = trimmed
    .split('|')
    .slice(1, -1)
    .map((c) => c.trim());
  if (cells.length < MIN_EVIDENCE_CELLS) return null;
  const [capability, requirement, statusRaw, testAnchor] = cells;
  if (capability === undefined || requirement === undefined || statusRaw === undefined) return null;
  return { capability, requirement, statusRaw, testAnchor };
}

function isTableHeader(capability: string, requirement: string): boolean {
  return capability.toLowerCase() === 'capability' && requirement.toLowerCase() === 'requirement';
}

function isSeparatorRow(capability: string): boolean {
  return /^-+$/.test(capability.replace(/\s+/g, ''));
}

function normalizeStatus(raw: string): CoverageRequirementRow['status'] | null {
  const status = raw.toLowerCase();
  return status === 'covered' || status === 'partial' || status === 'uncovered' ? status : null;
}

function parseTableRow(line: string): Omit<CoverageRequirementRow, 'line'> | null {
  const cells = parseEvidenceCells(line);
  if (cells === null) return null;
  const { capability, requirement, statusRaw, testAnchor } = cells;
  if (isTableHeader(capability, requirement)) return null;
  if (isSeparatorRow(capability)) return null;
  const status = normalizeStatus(statusRaw);
  if (status === null) return null;
  const row: Omit<CoverageRequirementRow, 'line'> = {
    capability,
    requirement,
    status: status
  };
  if (testAnchor !== undefined && testAnchor !== '') {
    row.testAnchor = testAnchor;
  }
  return row;
}

/**
 * Determine whether the change has any spec files (specs/<capability>/spec.md).
 * When the change has zero spec files, there are no requirements to enforce,
 * and the Pre-cond 2 gate is skipped — backward-compat for legacy spec-less
 * changes (e.g. design-only or doc-only changes).
 */
export async function changeHasSpecs(changeRoot: string): Promise<boolean> {
  const specsRoot = join(changeRoot, 'specs');
  if (!(await isDirectory(specsRoot))) return false;
  const entries = await readdir(specsRoot);
  for (const entry of entries) {
    const specPath = join(specsRoot, entry, 'spec.md');
    if (await isDirectory(join(specsRoot, entry))) {
      try {
        await readFile(specPath, 'utf8');
        return true;
      } catch (error: unknown) {
        void error; // missing spec.md; keep scanning siblings
      }
    }
  }
  return false;
}

export function evaluateGate(
  evidence: CoverageEvidence
): { ok: true } | { ok: false; reason: string; failing: CoverageRequirementRow[] } {
  const failing = evidence.rows.filter((r) => r.status !== 'covered');
  if (failing.length > 0) {
    return {
      ok: false,
      reason: 'requirement-not-fully-covered',
      failing
    };
  }
  if (evidence.rows.length === 0) {
    return {
      ok: false,
      reason: 'no-coverage-evidence-block',
      failing: []
    };
  }
  return { ok: true };
}
