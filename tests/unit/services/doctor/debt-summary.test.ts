// tests/unit/services/doctor/debt-summary.test.ts
//
// The `build:debt-summary` doctor check: artifact parsing, unmeasured versus
// zero, the live policy-scope walk, top over-cap ordering, gated ceilings and
// the warning/failure envelopes.
//
// Dimensions:
//   - behavior:    artifact fields, ratchet, warning and probe error branches
//   - integration: real gate-baseline and policy-scope files under temp roots
//   - render:      check envelope and one-line summary text
//   - a11y:        the message names unread numbers instead of printing 0

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  DEBT_ARTIFACT_REL,
  DEBT_SUMMARY_ID,
  check,
  readDebtSummary
} from '../../../../src/services/doctor/doctor-service/checks/debt-summary.js';
import type {
  DebtSummaryReading,
  DoctorContext,
  DoctorOptions
} from '../../../../src/services/doctor/doctor-service/types.js';

declareDimensions('tests/unit/services/doctor/debt-summary.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const roots: string[] = [];
afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-debt-summary-services-'));
  roots.push(root);
  return root;
}

function writeArtifact(root: string, doc: unknown): void {
  mkdirSync(join(root, '.peaks', 'lint'), { recursive: true });
  writeFileSync(
    join(root, DEBT_ARTIFACT_REL),
    typeof doc === 'string' ? doc : JSON.stringify(doc),
    'utf8'
  );
}

function writeLines(root: string, relative: string, lines: number): void {
  const path = join(root, relative);
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, Array.from({ length: lines }, () => 'x').join('\n'), 'utf8');
}

function reading(overrides: Partial<DebtSummaryReading> = {}): DebtSummaryReading {
  return {
    artifact: DEBT_ARTIFACT_REL,
    readable: true,
    fileSizeOverCap: 12,
    fileSizeExcessLines: 340,
    eslintFindings: 50,
    eslintErrors: 5,
    measuredFileSizeOverCap: 3,
    topOverCapPaths: [
      { path: 'src/a.ts', excessLines: 20 },
      { path: 'src/b.ts', excessLines: 5 }
    ],
    ceilings: {
      fileSizeOverCap: 3,
      fileSizeExcessLines: 300,
      eslintFindings: 50,
      eslintErrors: 5
    },
    ...overrides
  };
}

function context(options: DoctorOptions = {}, root = ''): DoctorContext {
  return {
    options,
    registry: { skills: [], failures: [] },
    skills: [],
    schemaRoot: '',
    presence: null,
    workspaceInitialized: false,
    statusLineInstalled: false,
    platform: process.platform,
    resolvedL3Root: root,
    projectRootResolver: () => null,
    isValidSessionId: () => true,
    accumulatedChecks: []
  };
}

function probe(readingValue: DebtSummaryReading): DoctorOptions {
  return { debtSummaryProbe: () => readingValue };
}

describe('(behavior) reading the gate artifact', () => {
  it('when the artifact is missing or not JSON, should return the unmeasured reading', () => {
    // given: a root without the artifact and one holding invalid JSON
    // when: readDebtSummary runs on each
    // then: readable is false and every count is the literal unmeasured
    const missingRoot = makeRoot();
    const missing = readDebtSummary(missingRoot);
    expect(missing.readable).toBe(false);
    expect(missing.fileSizeOverCap).toBe('unmeasured');
    expect(missing.topOverCapPaths).toBe('unmeasured');
    expect(missing.ceilings.fileSizeOverCap).toBe('unmeasured');

    const badRoot = makeRoot();
    writeArtifact(badRoot, '{bad');
    expect(readDebtSummary(badRoot)).toEqual(missing);
  });

  it('when artifact fields are non-objects or non-integers, should mark them unmeasured', () => {
    // given: an artifact whose shadow is not an object, ceiling is an array,
    //        integer and fractional values mixed, and one invalid JSON primitive
    // when: each is read
    // then: only integer fields survive and every other metric stays unmeasured
    const root = makeRoot();
    writeArtifact(root, null);
    const fromNull = readDebtSummary(root);
    expect(fromNull.readable).toBe(true);
    expect(fromNull.eslintFindings).toBe('unmeasured');
    expect(fromNull.fileSizeOverCap).toBe('unmeasured');

    writeArtifact(root, {
      shadow: 7,
      ceilings: {
        fileSizeOverCap: 1.5,
        fileSizeExcessLines: 'ten',
        eslintFindings: 9,
        eslintErrors: 4
      }
    });
    const mixed = readDebtSummary(root);
    expect(mixed.fileSizeOverCap).toBe('unmeasured');
    expect(mixed.fileSizeExcessLines).toBe('unmeasured');
    expect(mixed.eslintFindings).toBe(9);
    expect(mixed.eslintErrors).toBe(4);
    expect(mixed.ceilings).toEqual({
      fileSizeOverCap: 'unmeasured',
      fileSizeExcessLines: 'unmeasured',
      eslintFindings: 9,
      eslintErrors: 4
    });
  });

  it('when ceiling and shadow cover opposite counts, should still require both sides', () => {
    // given: shadow carrying only fileSizeOverCap and ceilings carrying only fileSizeExcessLines
    // when: the artifact is read
    // then: both sums are unmeasured, never half a total
    const root = makeRoot();
    writeArtifact(root, {
      shadow: { fileSizeOverCap: 4 },
      ceilings: {
        fileSizeExcessLines: 100,
        eslintFindings: 2,
        eslintErrors: 1
      }
    });
    const result = readDebtSummary(root);
    expect(result.fileSizeOverCap).toBe('unmeasured');
    expect(result.fileSizeExcessLines).toBe('unmeasured');
    expect(result.ceilings.fileSizeOverCap).toBe('unmeasured');
    expect(result.ceilings.fileSizeExcessLines).toBe(100);
  });

  it('when both sides are integers, should sum shadow and ceilings for file-size totals', () => {
    // given: numeric shadow and ceiling values
    // when: the artifact is read
    // then: file-size totals are the sums while ESLint reads only ceilings
    const root = makeRoot();
    writeArtifact(root, {
      shadow: { fileSizeOverCap: 2, fileSizeExcessLines: 40 },
      ceilings: {
        fileSizeOverCap: 5,
        fileSizeExcessLines: 100,
        eslintFindings: 14,
        eslintErrors: 3
      }
    });
    const result = readDebtSummary(root);
    expect(result.fileSizeOverCap).toBe(7);
    expect(result.fileSizeExcessLines).toBe(140);
    expect(result.eslintFindings).toBe(14);
    expect(result.eslintErrors).toBe(3);
  });
});

describe('(integration) live policy-scope walk', () => {
  it('when the scope has over-cap files, should rank the top five and count only gated paths', () => {
    // given: over-cap files across src, packages, scripts and tests plus skipped directories
    // when: the artifact is read
    // then: top five sort by excess and only src/ and packages/*/src/ count as gated
    const root = makeRoot();
    writeArtifact(root, {
      shadow: { fileSizeOverCap: 0, fileSizeExcessLines: 0 },
      ceilings: { fileSizeOverCap: 0, fileSizeExcessLines: 0, eslintFindings: 0, eslintErrors: 0 }
    });
    writeLines(root, 'src/a.ts', 305);
    writeLines(root, 'src/b.ts', 310);
    writeLines(root, 'packages/pkg/src/c.ts', 320);
    writeLines(root, 'packages/pkg/tests/f.ts', 315);
    writeLines(root, 'scripts/d.ts', 330);
    writeLines(root, 'tests/e.test.ts', 550);
    writeLines(root, 'src/exact.ts', 300);
    writeLines(root, 'src/readme.md', 900);
    writeLines(root, 'src/.hidden/over.ts', 900);
    writeLines(root, 'src/node_modules/over.ts', 900);
    writeLines(root, 'src/dist/over.ts', 900);
    writeLines(root, 'src/coverage/over.ts', 900);

    const result = readDebtSummary(root);
    expect(result.measuredFileSizeOverCap).toBe(3);
    expect(result.topOverCapPaths).toEqual([
      { path: 'tests/e.test.ts', excessLines: 50 },
      { path: 'scripts/d.ts', excessLines: 30 },
      { path: 'packages/pkg/src/c.ts', excessLines: 20 },
      { path: 'packages/pkg/tests/f.ts', excessLines: 15 },
      { path: 'src/b.ts', excessLines: 10 }
    ]);
  });

  it('when a scope directory is a file, should mark the live walk unmeasured', () => {
    // given: a project whose src path is a file instead of a directory
    // when: readDebtSummary walks the scope
    // then: the live count and top list become unmeasured rather than zero
    const root = makeRoot();
    writeArtifact(root, {
      shadow: { fileSizeOverCap: 1, fileSizeExcessLines: 2 },
      ceilings: {
        fileSizeOverCap: 3,
        fileSizeExcessLines: 4,
        eslintFindings: 5,
        eslintErrors: 6
      }
    });
    writeFileSync(join(root, 'src'), 'not a directory', 'utf8');
    const result = readDebtSummary(root);
    expect(result.measuredFileSizeOverCap).toBe('unmeasured');
    expect(result.topOverCapPaths).toBe('unmeasured');
    expect(result.fileSizeOverCap).toBe(4);
  });

  it('when no scope directory exists, should report zero measured paths and an empty top list', () => {
    // given: a root with only the gate artifact
    // when: readDebtSummary runs
    // then: the live walk is measured as zero with no over-cap paths
    const root = makeRoot();
    writeArtifact(root, {
      shadow: { fileSizeOverCap: 0, fileSizeExcessLines: 0 },
      ceilings: { fileSizeOverCap: 0, fileSizeExcessLines: 0, eslintFindings: 0, eslintErrors: 0 }
    });
    const result = readDebtSummary(root);
    expect(result.measuredFileSizeOverCap).toBe(0);
    expect(result.topOverCapPaths).toEqual([]);
  });
});

describe('(behavior) the doctor check envelope', () => {
  it('when the probe throws an Error or a string, should report unmeasured and keep ok', async () => {
    // given: probes throwing an Error and a bare string
    // when: the check runs
    // then: both rows are ok and include the failure text
    const fromError = await check.run(
      context({
        debtSummaryProbe: () => {
          throw new Error('boom');
        }
      })
    );
    expect(fromError).toEqual([
      {
        id: DEBT_SUMMARY_ID,
        ok: true,
        message:
          'Debt budget unmeasured: the probe failed (boom); no count is reported as 0 for a number nobody read.'
      }
    ]);
    const fromString = await check.run(
      context({
        debtSummaryProbe: () => {
          throw 'plain';
        }
      })
    );
    expect(fromString[0]?.message).toContain('the probe failed (plain)');
  });

  it('when the reading is not readable, should report the artifact path as unmeasured', async () => {
    // given: a probe returning the unmeasured reading
    // when: the check runs
    // then: the row is ok and names the artifact as absent or unreadable
    const missing = readDebtSummary(makeRoot());
    const [row] = await check.run(context(probe(missing)));
    expect(row).toEqual({
      id: DEBT_SUMMARY_ID,
      ok: true,
      message:
        'Debt budget unmeasured: .peaks/lint/gate-baseline.json is absent or unreadable; no count is reported as 0 for a number nobody read.'
    });
  });

  it('when every metric is within the ceiling, should warn and include every measured field', async () => {
    // given: a fully measured warning reading with two top over-cap paths
    // when: the check runs
    // then: the row warns and narrates counts and top paths in order
    const [row] = await check.run(context(probe(reading())));
    expect(row?.ok).toBe(false);
    expect(row?.severity).toBe('warning');
    expect(row?.message).toContain('12 file(s) over cap / 340 excess lines');
    expect(row?.message).toContain('ESLint 50 findings / 5 errors tolerated');
    expect(row?.message).toContain('gated over-cap 3 vs ceiling 3');
    expect(row?.message).toContain('top over-cap: src/a.ts (+20), src/b.ts (+5)');
    expect(check.name).toBe('debt-summary');
  });

  it('when the top list is empty or the reading has unmeasured fields, should say so', async () => {
    // given: one warning reading with no top paths, and one with unmeasured fields
    // when: each check runs
    // then: empty becomes no paths measured and unmeasured labels each missing value
    const emptyTop = await check.run(context(probe(reading({ topOverCapPaths: [] }))));
    expect(emptyTop[0]?.message).toContain('no over-cap paths measured');
    const partial = reading({
      fileSizeOverCap: 'unmeasured',
      fileSizeExcessLines: 'unmeasured',
      eslintFindings: 'unmeasured',
      eslintErrors: 'unmeasured',
      measuredFileSizeOverCap: 'unmeasured',
      topOverCapPaths: 'unmeasured',
      ceilings: {
        fileSizeOverCap: 'unmeasured',
        fileSizeExcessLines: 0,
        eslintFindings: 0,
        eslintErrors: 0
      }
    });
    const [row] = await check.run(context(probe(partial)));
    expect(row?.message).toContain('file-size over-cap unmeasured');
    expect(row?.message).toContain('excess lines unmeasured');
    expect(row?.message).toContain('ESLint findings unmeasured');
    expect(row?.message).toContain('errors unmeasured');
    expect(row?.message).toContain('gated over-cap count unmeasured');
    expect(row?.message).toContain('vs ceiling file-size unmeasured');
    expect(row?.message).toContain('top over-cap paths unmeasured');
  });

  it('when the live gated count exceeds its ceiling, should fail without a warning severity', async () => {
    // given: measured gated count 9 above ceiling 3
    // when: the check runs
    // then: ok is false without severity and the message names both numbers
    const [row] = await check.run(context(probe(reading({ measuredFileSizeOverCap: 9 }))));
    expect(row?.ok).toBe(false);
    expect(row?.severity).toBeUndefined();
    expect(row?.message).toMatch(/^Debt ceiling raised: file-size over-cap 9 > ceiling 3\./);
  });

  it('when either side of the ceiling is unmeasured, should stay a warning', async () => {
    // given: readings with unmeasured current count or unmeasured ceiling
    // when: each check runs
    // then: neither is treated as a raised ceiling
    for (const current of ['unmeasured', 3] as const) {
      const value = reading({
        measuredFileSizeOverCap: current,
        ceilings: {
          ...reading().ceilings,
          fileSizeOverCap: current === 'unmeasured' ? 3 : 'unmeasured'
        }
      });
      const [row] = await check.run(context(probe(value)));
      expect(row?.ok).toBe(false);
      expect(row?.severity).toBe('warning');
      expect(row?.message).not.toContain('Debt ceiling raised');
    }
  });

  it('when no probe is injected, should read the artifact under the resolved root', async () => {
    // given: a resolved root holding a numeric artifact and no scope dirs
    // when: the check runs with an empty options object
    // then: the default probe narrates those numbers
    const root = makeRoot();
    writeArtifact(root, {
      shadow: { fileSizeOverCap: 1, fileSizeExcessLines: 7 },
      ceilings: {
        fileSizeOverCap: 3,
        fileSizeExcessLines: 20,
        eslintFindings: 11,
        eslintErrors: 2
      }
    });
    const [row] = await check.run(context({}, root));
    expect(row?.message).toContain('4 file(s) over cap / 27 excess lines');
    expect(row?.message).toContain('ESLint 11 findings / 2 errors tolerated');
    expect(row?.message).toContain('gated over-cap 0 vs ceiling 3');
  });
});
