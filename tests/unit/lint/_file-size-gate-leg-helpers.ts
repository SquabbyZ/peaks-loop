// tests/unit/lint/_file-size-gate-leg-helpers.ts
//
// The machinery both halves of the file-size gate-leg guard share after the split
// that keeps each collected `.test.ts` under the 500-line cap
// (`file-size-gate-leg.test.ts` and `file-size-gate-leg-named-subset.test.ts`).
// The `_` prefix keeps vitest from collecting this module as a suite. Every
// function body here is the one the pre-split file carried verbatim; no test or
// assertion lives here.

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { BASELINE_PATH, REPO_ROOT, overCapFixture } from '../standards/_file-size-cap-scan.js';
import { FILE_SIZE_CAP_DEFAULT } from '../../../src/services/scan/file-size-policy.js';

export const GATE = join('.husky', 'peaks-gate.mjs');
export const SHARED_LEG = join('.husky', 'peaks-gate-file-size.mjs');
export const ROW = 'file-size over cap';
export const CEILING_KEY = 'fileSizeOverCap';
export const CONTROL_ARM = '--control-arm';

export const SCRATCH = mkdtempSync(join(tmpdir(), 'peaks-file-size-gate-leg-'));

/** Remove the scratch tree; each collected file calls this in `afterAll`. */
export function cleanupScratch(): void {
  rmSync(SCRATCH, { recursive: true, force: true });
}

/** The published artifact, read once per arm — the gate's own input, not a copy. */
export type BaselineArtifact = {
  ceilings: Record<string, unknown>;
  fileSizePolicyInputs?: unknown;
  fileSizeLineConvention?: string;
};

export function publishedArtifact(): BaselineArtifact {
  return JSON.parse(readFileSync(BASELINE_PATH, 'utf8')) as BaselineArtifact;
}

/** The ceiling the gate itself compares against, read off the artifact. */
export function publishedCeiling(): number {
  const value = publishedArtifact().ceilings[CEILING_KEY];
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    throw new Error(
      `the baseline has no integer ceiling at "${CEILING_KEY}": run node .husky/peaks-gate-baseline.mjs`
    );
  }
  return value;
}

export type LegRun = { readonly code: number; readonly out: string };

export function runLeg(fileArgs: readonly string[] = [], controlArm = false): LegRun {
  const argv = controlArm ? [CONTROL_ARM, ...fileArgs] : fileArgs;
  try {
    const out = execFileSync('node', [GATE, 'file-size', ...argv], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true
    });
    return { code: 0, out };
  } catch (err) {
    const e = err as { status?: number; stdout?: string; stderr?: string };
    return { code: e.status ?? 1, out: `${e.stdout ?? ''}${e.stderr ?? ''}` };
  }
}

export function rowFor(out: string): { mark: string; actual: number; ceiling: number } {
  const hit = new RegExp(`^\\s+(✓|✗)\\s+${ROW}\\s+(\\d+)\\s+\\(ceiling (\\d+)\\)`, 'm').exec(out);
  if (hit === null) throw new Error(`no '${ROW}' row in the leg output:\n${out}`);
  return { mark: hit[1] ?? '?', actual: Number(hit[2]), ceiling: Number(hit[3]) };
}

/**
 * One UNDER-cap file in OS tmp. A held control arm at the published ceiling 0 is a
 * named list with ZERO over-cap files, and an empty path list is not a subset: the
 * leg reads it as "use the census's own scope". Naming this file keeps the list
 * non-empty while still measuring a count of 0.
 */
export function underCapPath(): string {
  const path = join(SCRATCH, 'under-cap.ts');
  writeFileSync(path, 'export const underCap = 1;\n', 'utf8');
  return path;
}

/** `count` over-cap files in OS tmp, as the leg's explicit path list. */
export function overCapPaths(count: number): string[] {
  const paths: string[] = [];
  for (let i = 0; i < count; i++) {
    const path = join(SCRATCH, `over-${String(i).padStart(4, '0')}.ts`);
    writeFileSync(path, overCapFixture(FILE_SIZE_CAP_DEFAULT), 'utf8');
    paths.push(path);
  }
  return paths;
}
