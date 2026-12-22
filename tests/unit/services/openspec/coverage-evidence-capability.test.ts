// tests/unit/services/openspec/coverage-evidence-capability.test.ts
//
// Direct coverage for capability-mapping parsing, directory resolution and
// per-capability coverage validation. The fenced-block case pins that table
// examples inside code fences are not mistaken for real mapping rows.
//
// Dimensions covered: behavior, integration, render, a11y.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  parseCapabilityMapping,
  resolveCapabilityFiles,
  validateCapabilityCoverage
} from '../../../../src/services/openspec/coverage-evidence-capability.js';
import type {
  CoverageFileEntry,
  CoverageSummary
} from '../../../../src/services/openspec/coverage-evidence-types.js';

declareDimensions('tests/unit/services/openspec/coverage-evidence-capability.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const roots: string[] = [];

function tempDir(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-capability-evidence-'));
  roots.push(root);
  return root;
}

function writeText(root: string, relativePath: string, content: string | null): string {
  const full = join(root, relativePath);
  mkdirSync(join(full, '..'), { recursive: true });
  if (content === null) mkdirSync(full, { recursive: true });
  else writeFileSync(full, content, 'utf8');
  return full;
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function metric(pct: number): { pct: number; covered: number; total: number } {
  return { pct, covered: pct, total: 100 };
}

function entry(
  relativePath: string,
  overrides: Partial<CoverageFileEntry> = {}
): CoverageFileEntry {
  return {
    path: `/project/${relativePath}`,
    relativePath,
    statements: metric(100),
    branches: metric(100),
    functions: metric(100),
    lines: metric(100),
    ...overrides
  };
}

function summaryOf(entries: readonly CoverageFileEntry[]): CoverageSummary {
  return {
    path: '/project/coverage-summary.json',
    capturedAt: '2026-12-22T00:00:00.000Z',
    files: new Map(entries.map((item) => [item.relativePath, item]))
  };
}

describe('behavior — capability mapping parser', () => {
  it('when the proposal file is missing or has no mapping heading, should report present false', async () => {
    // given: a missing file and a proposal without the mapping heading
    // when: parsed
    // then: both report present false with no rows
    const root = tempDir();
    expect(await parseCapabilityMapping(join(root, 'missing.md'))).toEqual({
      rows: [],
      present: false
    });
    const proposal = writeText(root, 'proposal.md', '# Change\n\n## Why\n\nText\n');
    expect(await parseCapabilityMapping(proposal)).toEqual({ rows: [], present: false });
  });

  it('when a mapping table has valid rows, should parse capability, source and optional anchor', async () => {
    // given: a proposal with a header, alignment row, two rows and a normalized source
    // when: parsed
    // then: non-data rows are skipped and sources are normalized
    const root = tempDir();
    const proposal = writeText(
      root,
      'proposal.md',
      [
        '# Change',
        '',
        '## Capability Mapping',
        '',
        '| capability | source | testAnchor |',
        '| --- | --- | --- |',
        '| caps | ./src/caps/ | tests/caps.test.ts |',
        '| plain | src/plain.ts |',
        '| empty-anchor | src/empty.ts |  |',
        'not a row',
        '| single |',
        '| capability | source |',
        '',
        '## Notes',
        '| after | src/after.ts |'
      ].join('\n')
    );
    const parsed = await parseCapabilityMapping(proposal);
    expect(parsed.present).toBe(true);
    expect(parsed.rows).toEqual([
      { capability: 'caps', source: 'src/caps', testAnchor: 'tests/caps.test.ts', line: 7 },
      { capability: 'plain', source: 'src/plain.ts', line: 8 },
      { capability: 'empty-anchor', source: 'src/empty.ts', line: 9 }
    ]);
  });

  it('when rows appear inside a fenced code block, should ignore them', async () => {
    // given: a mapping section with a fenced table example and a real row after it
    // when: parsed
    // then: the fenced row is skipped while the later real row is kept
    const root = tempDir();
    const proposal = writeText(
      root,
      'proposal.md',
      [
        '## Capability Mapping',
        '```md',
        '| capability | source |',
        '| --- | --- |',
        '| example | src/example.ts |',
        '```',
        '| real | src/real.ts |'
      ].join('\n')
    );
    const parsed = await parseCapabilityMapping(proposal);
    expect(parsed.rows).toEqual([{ capability: 'real', source: 'src/real.ts', line: 7 }]);
  });
});

describe('integration — capability source resolution', () => {
  it('when a row points at a file, should return that single relative path', async () => {
    // given: a project and a row naming one source file
    // when: resolveCapabilityFiles runs
    // then: the file is returned relative to the project root
    const root = tempDir();
    writeText(root, 'src/one.ts', 'export const one = 1;\n');
    const files = await resolveCapabilityFiles({
      projectRoot: root,
      row: { capability: 'one', source: 'src/one.ts', line: 1 }
    });
    expect(files).toEqual(['src/one.ts']);
  });

  it('when a row points at a directory, should walk TypeScript files recursively in sorted order', async () => {
    // given: a directory tree with .ts files, a nested .ts file and a non-ts file
    // when: resolveCapabilityFiles runs
    // then: only .ts files come back, sorted by relative path
    const root = tempDir();
    writeText(root, 'src/caps/z.ts', '');
    writeText(root, 'src/caps/a.ts', '');
    writeText(root, 'src/caps/nested/b.ts', '');
    writeText(root, 'src/caps/readme.md', '');
    writeText(root, 'src/caps/empty', null);
    const files = await resolveCapabilityFiles({
      projectRoot: root,
      row: { capability: 'caps', source: 'src/caps', line: 1 }
    });
    expect(files).toEqual(['src/caps/a.ts', 'src/caps/nested/b.ts', 'src/caps/z.ts']);
  });

  it('when a row points at a missing path, should return it as a relative file candidate', async () => {
    // given: a project without the named path
    // when: resolved
    // then: the normalized relative candidate is returned for the summary check
    const root = tempDir();
    const files = await resolveCapabilityFiles({
      projectRoot: root,
      row: { capability: 'ghost', source: 'src/ghost.ts', line: 1 }
    });
    expect(files).toEqual(['src/ghost.ts']);
  });
});

describe('render — coverage validation verdicts', () => {
  it('when every mapped file is fully covered, should return ok true', async () => {
    // given: rows for a file and a directory whose entries are all at 100%
    // when: validated
    // then: the verdict is ok with no mismatches
    const root = tempDir();
    writeText(root, 'src/caps/a.ts', '');
    writeText(root, 'src/caps/b.ts', '');
    const summary = summaryOf([entry('src/caps/a.ts'), entry('src/caps/b.ts')]);
    const result = await validateCapabilityCoverage({
      projectRoot: root,
      summary,
      rows: [
        { capability: 'file', source: 'src/caps/a.ts', line: 1 },
        { capability: 'dir', source: 'src/caps', line: 2 }
      ]
    });
    expect(result).toEqual({ ok: true });
    expect(await validateCapabilityCoverage({ projectRoot: root, summary, rows: [] })).toEqual({
      ok: true
    });
  });

  it('when a mapped file is missing from the summary, should report zeroed actuals', async () => {
    // given: a row whose file has no summary entry
    // when: validated
    // then: the mismatch carries reason missing-from-summary and zero metrics
    const root = tempDir();
    writeText(root, 'src/missing.ts', '');
    const result = await validateCapabilityCoverage({
      projectRoot: root,
      summary: summaryOf([]),
      rows: [{ capability: 'missing', source: 'src/missing.ts', line: 1 }]
    });
    expect(result).toEqual({
      ok: false,
      mismatches: [
        {
          capability: 'missing',
          source: 'src/missing.ts',
          failingFiles: [
            {
              path: 'src/missing.ts',
              actual: { statements: 0, branches: 0, functions: 0, lines: 0 },
              reason: 'missing-from-summary'
            }
          ]
        }
      ]
    });
  });

  it('when any of the four metrics is below 100, should report below-threshold with all actuals', async () => {
    // given: four files each failing exactly one metric
    // when: validated
    // then: each becomes a below-threshold mismatch carrying all four percentages
    const root = tempDir();
    for (const name of ['s', 'b', 'f', 'l']) writeText(root, `src/${name}.ts`, '');
    const summary = summaryOf([
      entry('src/s.ts', { statements: metric(90) }),
      entry('src/b.ts', { branches: metric(91) }),
      entry('src/f.ts', { functions: metric(92) }),
      entry('src/l.ts', { lines: metric(93) })
    ]);
    const result = await validateCapabilityCoverage({
      projectRoot: root,
      summary,
      rows: [
        { capability: 's', source: 'src/s.ts', line: 1 },
        { capability: 'b', source: 'src/b.ts', line: 2 },
        { capability: 'f', source: 'src/f.ts', line: 3 },
        { capability: 'l', source: 'src/l.ts', line: 4 }
      ]
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.mismatches).toHaveLength(4);
      expect(result.mismatches[0]?.failingFiles[0]?.actual).toEqual({
        statements: 90,
        branches: 100,
        functions: 100,
        lines: 100
      });
      expect(result.mismatches[1]?.failingFiles[0]?.actual.branches).toBe(91);
      expect(result.mismatches[2]?.failingFiles[0]?.actual.functions).toBe(92);
      expect(result.mismatches[3]?.failingFiles[0]?.actual.lines).toBe(93);
      expect(result.mismatches[0]?.failingFiles[0]?.reason).toBe('below-threshold');
    }
  });

  it('when a capability directory has one failing file, should name only the failure', async () => {
    // given: a directory with one full file and one partial file
    // when: validated
    // then: the mismatch lists just the partial file
    const root = tempDir();
    writeText(root, 'src/mix/good.ts', '');
    writeText(root, 'src/mix/partial.ts', '');
    const summary = summaryOf([
      entry('src/mix/good.ts'),
      entry('src/mix/partial.ts', { lines: metric(50) })
    ]);
    const result = await validateCapabilityCoverage({
      projectRoot: root,
      summary,
      rows: [{ capability: 'mix', source: 'src/mix', line: 1 }]
    });
    expect(result).toEqual({
      ok: false,
      mismatches: [
        {
          capability: 'mix',
          source: 'src/mix',
          failingFiles: [
            {
              path: 'src/mix/partial.ts',
              actual: { statements: 100, branches: 100, functions: 100, lines: 50 },
              reason: 'below-threshold'
            }
          ]
        }
      ]
    });
  });
});

describe('a11y — mismatch output names capability and file', () => {
  it('when validation fails, should keep the capability and source readable in the verdict', async () => {
    // given: a failing capability row
    // when: validated
    // then: the mismatch preserves the capability and source strings for display
    const root = tempDir();
    writeText(root, 'src/readable.ts', '');
    const result = await validateCapabilityCoverage({
      projectRoot: root,
      summary: summaryOf([entry('src/readable.ts', { branches: metric(0) })]),
      rows: [{ capability: 'quality-gates', source: 'src/readable.ts', line: 1 }]
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.mismatches[0]?.capability).toBe('quality-gates');
      expect(result.mismatches[0]?.source).toBe('src/readable.ts');
      expect(result.mismatches[0]?.failingFiles[0]?.path).toBe('src/readable.ts');
    }
  });
});
