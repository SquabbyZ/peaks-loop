// tests/unit/services/openspec/openspec-archive-coverage-gate.test.ts
//
// Coverage gate for archiving openspec changes: apply guard, spec-less bypass,
// declarative Coverage Evidence checks, Capability Mapping requirement, summary
// discovery/malformed/stale errors, per-capability coverage validation and
// force-bypass flags. All fixtures live under os.tmpdir().
//
// Dimensions covered: behavior, integration, render, a11y.
// The a11y dimension covers structured error codes, reasons and messages
// asserted as data; the gate has no terminal or UI surface.

import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { evaluateCoverageGate } from '../../../../src/services/openspec/openspec-archive-coverage-gate.js';
import {
  OpenSpecArchiveError,
  type OpenSpecArchiveOptions
} from '../../../../src/services/openspec/openspec-archive-types.js';

declareDimensions('tests/unit/services/openspec/openspec-archive-coverage-gate.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const roots: string[] = [];

const COVERED_EVIDENCE = [
  '## Coverage Evidence',
  '',
  '| capability | requirement | status | testAnchor |',
  '| --- | --- | --- | --- |',
  '| core | requirement one | covered | tests/core.test.ts |',
  ''
];

const ONE_MAPPING = [
  '## Capability Mapping',
  '',
  '| capability | source | testAnchor |',
  '| --- | --- | --- |',
  '| core | src/foo.ts | tests/core.test.ts |',
  ''
];

type GateContext = {
  changeId: string;
  from: string;
  openspecRoot: string;
};

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-archive-gate-'));
  roots.push(root);
  return root;
}

function writeText(root: string, relativePath: string, content: string): string {
  const full = join(root, relativePath);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content, 'utf8');
  return full;
}

function proposalOf(...blocks: string[][]): string {
  return ['# Change', '', ...blocks.flat()].join('\n');
}

function makeChange(
  root: string,
  changeId: string,
  proposal: string,
  withSpecs = true
): GateContext {
  const openspecRoot = join(root, 'openspec');
  const from = join(openspecRoot, 'changes', changeId);
  mkdirSync(from, { recursive: true });
  writeFileSync(join(from, 'proposal.md'), proposal, 'utf8');
  if (withSpecs) {
    writeText(root, `openspec/changes/${changeId}/specs/main/spec.md`, '# Spec\n');
  }
  return { changeId, from, openspecRoot };
}

function metric(pct: number): Record<string, number> {
  return { pct, covered: pct, total: 100 };
}

function makeSummary(files: Record<string, number>): string {
  const summary: Record<string, unknown> = { total: metric(100) };
  for (const [file, pct] of Object.entries(files)) {
    summary[file] = {
      lines: metric(pct),
      statements: metric(pct),
      branches: metric(pct),
      functions: metric(pct)
    };
  }
  return JSON.stringify(summary);
}

function writeSummary(root: string, files: Record<string, number>): string {
  return writeText(root, 'coverage/coverage-summary.json', makeSummary(files));
}

function setMtime(path: string, offsetMs: number): void {
  const when = new Date(Date.now() + offsetMs);
  utimesSync(path, when, when);
}

function runGate(
  context: GateContext,
  options: OpenSpecArchiveOptions = {}
): ReturnType<typeof evaluateCoverageGate> {
  return evaluateCoverageGate({
    ...context,
    options: { apply: true, openspecRoot: context.openspecRoot, ...options }
  });
}

async function expectArchiveError(
  promise: Promise<unknown>,
  code: OpenSpecArchiveError['code']
): Promise<OpenSpecArchiveError> {
  let caught: unknown;
  try {
    await promise;
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(OpenSpecArchiveError);
  const archiveError = caught as OpenSpecArchiveError;
  expect(archiveError.code).toBe(code);
  return archiveError;
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('behavior — apply guard and spec-less changes', () => {
  it('when apply is not true, should return an empty gate state without touching files', async () => {
    // given: a project path with no change directory at all
    // when: the gate runs with apply false and with no options
    // then: both calls resolve to an empty state
    const root = makeRoot();
    const base = {
      changeId: 'absent',
      from: join(root, 'nowhere'),
      openspecRoot: join(root, 'openspec')
    };
    expect(await evaluateCoverageGate({ ...base, options: { apply: false } })).toEqual({});
    expect(await evaluateCoverageGate({ ...base, options: {} })).toEqual({});
  });

  it('when the change has no specs, should surface parsed coverage evidence without failing', async () => {
    // given: spec-less changes with a missing heading and with a partial row
    // when: the gate runs with apply true
    // then: neither throws and coverage evidence is returned without bypass flags
    const root = makeRoot();
    const plain = makeChange(root, 'no-specs-plain', proposalOf(), false);
    const partial = makeChange(
      root,
      'no-specs-partial',
      proposalOf([
        '## Coverage Evidence',
        '',
        '| capability | requirement | status |',
        '| --- | --- | --- |',
        '| core | req | partial |',
        ''
      ]),
      false
    );
    const plainResult = await runGate(plain);
    const partialResult = await runGate(partial);
    expect(plainResult.coverage?.present).toBe(false);
    expect('coverageGateBypassed' in plainResult).toBe(false);
    expect(partialResult.coverage?.present).toBe(true);
    expect(partialResult.coverage?.rows).toHaveLength(1);
    expect(partialResult.coverage?.rows[0]?.status).toBe('partial');
    expect('coverageGateBypassed' in partialResult).toBe(false);
  });
});

describe('behavior — declarative evidence and capability mapping', () => {
  it('when proposal.md lacks a Coverage Evidence heading, should refuse with gate failed', async () => {
    // given: a spec-bearing change whose proposal has no evidence block
    // when: the gate runs
    // then: the no-block error carries the coverage evidence detail
    const root = makeRoot();
    const context = makeChange(root, 'no-evidence', proposalOf());
    const error = await expectArchiveError(runGate(context), 'OPENSPEC_COVERAGE_GATE_FAILED');
    expect(error.message).toContain('missing a "## Coverage Evidence" block');
    expect(error.detail.changeId).toBe('no-evidence');
    expect(error.detail.reason).toBe('no-coverage-evidence-block');
    expect((error.detail.coverage as { present: boolean }).present).toBe(false);
  });

  it('when a missing proposal sits under an existing change directory, should still report the missing evidence block', async () => {
    // given: a spec-bearing change directory with proposal.md deleted
    // when: the gate runs
    // then: the missing block error is raised from the empty evidence result
    const root = makeRoot();
    const context = makeChange(root, 'deleted-proposal', proposalOf([], ONE_MAPPING));
    rmSync(join(context.from, 'proposal.md'));
    const error = await expectArchiveError(runGate(context), 'OPENSPEC_COVERAGE_GATE_FAILED');
    expect(error.detail.reason).toBe('no-coverage-evidence-block');
  });

  it('when the Coverage Evidence heading has no parsable rows, should propagate the malformed error', async () => {
    // given: a proposal whose Coverage Evidence block contains no table rows
    // when: the gate runs
    // then: the malformed evidence error escapes with the proposal path in detail
    const root = makeRoot();
    const context = makeChange(
      root,
      'malformed-evidence',
      proposalOf(['## Coverage Evidence', '', 'not a table', ''])
    );
    const error = await expectArchiveError(
      runGate(context),
      'OPENSPEC_COVERAGE_EVIDENCE_MALFORMED'
    );
    expect(error.message).toContain('no parsable requirement rows');
    expect(String(error.detail.proposalPath)).toContain('proposal.md');
  });

  it('when uncovered requirements exist and force is not set, should refuse with gate partial detail', async () => {
    // given: evidence rows covering one, partially covering one, and leaving one uncovered
    // when: the gate runs without force and with a mapping present
    // then: both failing rows are reported with mapped diagnostics
    const root = makeRoot();
    const context = makeChange(
      root,
      'partial-evidence',
      [
        '# Change',
        '',
        '## Coverage Evidence',
        '',
        '| capability | requirement | status | testAnchor |',
        '| --- | --- | --- | --- |',
        '| core | req one | covered | tests/a.test.ts |',
        '| core | req two | partial | tests/b.test.ts |',
        '| core | req three | uncovered |',
        '',
        ...ONE_MAPPING
      ].join('\n')
    );
    const error = await expectArchiveError(runGate(context), 'OPENSPEC_COVERAGE_GATE_PARTIAL');
    expect(error.message).toContain('2 requirement(s) not fully covered');
    const failing = error.detail.failing as Array<Record<string, unknown>>;
    expect(failing).toHaveLength(2);
    expect(failing[0]).toMatchObject({
      capability: 'core',
      requirement: 'req two',
      status: 'partial',
      testAnchor: 'tests/b.test.ts',
      line: 8
    });
    expect(failing[1]).toMatchObject({
      capability: 'core',
      requirement: 'req three',
      status: 'uncovered',
      line: 9
    });
    expect(failing[1]?.testAnchor).toBeUndefined();
  });

  it('when the Capability Mapping block is missing, should refuse with the missing mapping reason', async () => {
    // given: covered evidence but no Capability Mapping heading
    // when: the gate runs
    // then: the gate fails with the no-capability-mapping-block reason
    const root = makeRoot();
    const context = makeChange(root, 'no-mapping', proposalOf(COVERED_EVIDENCE));
    const error = await expectArchiveError(runGate(context), 'OPENSPEC_COVERAGE_GATE_FAILED');
    expect(error.message).toContain('missing a "## Capability Mapping" block');
    expect(error.detail.reason).toBe('no-capability-mapping-block');
    expect((error.detail.coverage as { capabilityRows: unknown[] }).capabilityRows).toEqual([]);
  });

  it('when the Capability Mapping heading has only header rows, should refuse as missing mapping', async () => {
    // given: a Capability Mapping block that parses to zero data rows
    // when: the gate runs
    // then: the same missing-mapping refusal is raised
    const root = makeRoot();
    const headerOnly = [
      '## Capability Mapping',
      '',
      '| capability | source |',
      '| --- | --- |',
      ''
    ];
    const context = makeChange(root, 'empty-mapping', proposalOf(COVERED_EVIDENCE, headerOnly));
    const error = await expectArchiveError(runGate(context), 'OPENSPEC_COVERAGE_GATE_FAILED');
    expect(error.detail.reason).toBe('no-capability-mapping-block');
  });

  it('when evidence fails but force is true and mapping is absent, should still refuse for the mapping', async () => {
    // given: partial evidence, force true, and no Capability Mapping block
    // when: the gate runs
    // then: the declarative gate is bypassed but the mapping gate still refuses
    const root = makeRoot();
    const partial = [
      '## Coverage Evidence',
      '',
      '| capability | requirement | status |',
      '| --- | --- | --- |',
      '| core | req | partial |',
      ''
    ];
    const context = makeChange(root, 'force-no-mapping', proposalOf(partial));
    const error = await expectArchiveError(
      runGate(context, { force: true }),
      'OPENSPEC_COVERAGE_GATE_FAILED'
    );
    expect(error.detail.reason).toBe('no-capability-mapping-block');
  });
});

describe('behavior — coverage summary discovery and freshness', () => {
  it('when no coverage summary exists, should refuse with discovered triedPaths', async () => {
    // given: a valid proposal/mapping and no summary at either default location
    // when: the gate runs with default discovery
    // then: both default paths are reported in the error detail
    const root = makeRoot();
    writeText(root, 'src/foo.ts', 'export const x = 1;\n');
    const context = makeChange(root, 'no-summary', proposalOf(COVERED_EVIDENCE, ONE_MAPPING));
    const error = await expectArchiveError(runGate(context), 'OPENSPEC_COVERAGE_EVIDENCE_MISSING');
    const tried = error.detail.triedPaths as string[];
    expect(tried).toHaveLength(2);
    expect(tried[0]).toMatch(/coverage\/coverage-summary\.json$/);
    expect(tried[1]).toMatch(/openspec\/coverage-summary\.json$/);
    expect(error.message).toContain('no coverage-summary.json found at any of');
  });

  it('when an explicit summary path is unreadable, should report that single resolved path', async () => {
    // given: a valid proposal/mapping and an explicit summary path that does not exist
    // when: the gate runs with coverageSummaryPath set
    // then: triedPaths contains only the resolved explicit path
    const root = makeRoot();
    const context = makeChange(root, 'explicit-missing', proposalOf(COVERED_EVIDENCE, ONE_MAPPING));
    const missing = join(root, 'missing', 'summary.json');
    const error = await expectArchiveError(
      runGate(context, { coverageSummaryPath: missing }),
      'OPENSPEC_COVERAGE_EVIDENCE_MISSING'
    );
    expect(error.detail.triedPaths).toEqual([resolve(missing)]);
  });

  it('when coverage-summary.json is malformed, should refuse with the malformed summary message', async () => {
    // given: a summary file containing invalid JSON
    // when: the gate runs
    // then: the evidence-missing error names the summary path and malformed text
    const root = makeRoot();
    writeText(root, 'src/foo.ts', 'export const x = 1;\n');
    writeText(root, 'coverage/coverage-summary.json', '{not json');
    const context = makeChange(root, 'bad-summary', proposalOf(COVERED_EVIDENCE, ONE_MAPPING));
    const error = await expectArchiveError(runGate(context), 'OPENSPEC_COVERAGE_EVIDENCE_MISSING');
    expect(error.message).toContain('is malformed');
    expect(String(error.detail.path)).toMatch(/coverage\/coverage-summary\.json$/);
  });

  it('when coverage-summary.json is non-object JSON, should refuse as malformed', async () => {
    // given: a summary file containing a JSON array
    // when: the gate runs
    // then: the malformed-summary refusal is raised
    const root = makeRoot();
    writeText(root, 'src/foo.ts', 'export const x = 1;\n');
    writeText(root, 'coverage/coverage-summary.json', '[]');
    const context = makeChange(root, 'array-summary', proposalOf(COVERED_EVIDENCE, ONE_MAPPING));
    const error = await expectArchiveError(runGate(context), 'OPENSPEC_COVERAGE_EVIDENCE_MISSING');
    expect(error.message).toContain('not a JSON object');
  });

  it('when the summary is older than a change file, should refuse as stale', async () => {
    // given: a fresh-looking summary whose mtime is older than the proposal/spec files
    // when: the gate runs
    // then: stale evidence is reported with the stale files and summary path
    const root = makeRoot();
    writeText(root, 'src/foo.ts', 'export const x = 1;\n');
    const summaryPath = writeSummary(root, { 'src/foo.ts': 100 });
    setMtime(summaryPath, -120_000);
    const context = makeChange(root, 'stale-summary', proposalOf(COVERED_EVIDENCE, ONE_MAPPING));
    const error = await expectArchiveError(runGate(context), 'OPENSPEC_COVERAGE_EVIDENCE_STALE');
    expect(error.message).toContain('older than');
    expect(error.detail.staleFiles).toContain('openspec/changes/stale-summary/proposal.md');
    expect(String(error.detail.summaryPath)).toMatch(/coverage\/coverage-summary\.json$/);
    expect((error.detail.coverage as { summaryStatus: string }).summaryStatus).toBe('stale');
  });
});

describe('behavior — capability coverage and bypass flags', () => {
  it('when every mapped source is at 100 percent and summary is fresh, should pass with ok statuses', async () => {
    // given: a fresh summary covering the mapped file at 100% on all metrics
    // when: the gate runs
    // then: coverage reports fresh and ok with no bypass keys
    const root = makeRoot();
    writeText(root, 'src/foo.ts', 'export const x = 1;\n');
    const summaryPath = writeSummary(root, { 'src/foo.ts': 100 });
    setMtime(summaryPath, 120_000);
    const context = makeChange(root, 'all-green', proposalOf(COVERED_EVIDENCE, ONE_MAPPING));
    const result = await runGate(context);
    expect(result.coverage?.present).toBe(true);
    expect(result.coverage?.rows).toHaveLength(1);
    expect(result.coverage?.capabilityRows).toHaveLength(1);
    expect(result.coverage?.summaryStatus).toBe('fresh');
    expect(result.coverage?.capabilityValidation).toBe('ok');
    expect(result.coverage?.staleFiles).toEqual([]);
    expect(result.coverage?.mismatches).toEqual([]);
    expect(String(result.coverage?.summaryPath)).toMatch(/coverage\/coverage-summary\.json$/);
    expect(Object.keys(result)).toEqual(['coverage']);
  });

  it('when a mapped source is below 100 percent, should refuse with mismatch detail', async () => {
    // given: a fresh summary reporting the mapped file at 80% on every metric
    // when: the gate runs without force
    // then: mismatch evidence names the capability, source, failing file and reason
    const root = makeRoot();
    writeText(root, 'src/foo.ts', 'export const x = 1;\n');
    const summaryPath = writeSummary(root, { 'src/foo.ts': 80 });
    setMtime(summaryPath, 120_000);
    const context = makeChange(root, 'below-threshold', proposalOf(COVERED_EVIDENCE, ONE_MAPPING));
    const error = await expectArchiveError(runGate(context), 'OPENSPEC_COVERAGE_EVIDENCE_MISMATCH');
    expect(error.message).toContain('1 capability row(s) claim "covered"');
    const mismatches = error.detail.mismatches as Array<Record<string, unknown>>;
    expect(mismatches).toHaveLength(1);
    expect(mismatches[0]).toMatchObject({
      capability: 'core',
      source: 'src/foo.ts',
      failingFiles: [
        {
          path: 'src/foo.ts',
          reason: 'below-threshold',
          actual: { statements: 80, branches: 80, functions: 80, lines: 80 }
        }
      ]
    });
    expect((error.detail.coverage as { capabilityValidation: string }).capabilityValidation).toBe(
      'mismatch'
    );
  });

  it('when a mapped source is absent from the summary, should refuse with mismatch detail', async () => {
    // given: a fresh summary that does not contain the mapped file entry
    // when: the gate runs without force
    // then: the mismatch reason is missing-from-summary with zeroed actuals
    const root = makeRoot();
    writeText(root, 'src/foo.ts', 'export const x = 1;\n');
    const summaryPath = writeSummary(root, {});
    setMtime(summaryPath, 120_000);
    const context = makeChange(root, 'missing-entry', proposalOf(COVERED_EVIDENCE, ONE_MAPPING));
    const error = await expectArchiveError(runGate(context), 'OPENSPEC_COVERAGE_EVIDENCE_MISMATCH');
    const mismatches = error.detail.mismatches as Array<{
      failingFiles: Array<Record<string, unknown>>;
    }>;
    expect(mismatches[0]?.failingFiles[0]).toMatchObject({
      path: 'src/foo.ts',
      reason: 'missing-from-summary',
      actual: { statements: 0, branches: 0, functions: 0, lines: 0 }
    });
  });

  it('when both gates fail but force is true, should report both bypass flags', async () => {
    // given: partial evidence and a below-threshold summary with force true
    // when: the gate runs
    // then: coverage retains mismatch evidence and both bypass flags are set
    const root = makeRoot();
    writeText(root, 'src/foo.ts', 'export const x = 1;\n');
    const summaryPath = writeSummary(root, { 'src/foo.ts': 50 });
    setMtime(summaryPath, 120_000);
    const partial = [
      '## Coverage Evidence',
      '',
      '| capability | requirement | status | testAnchor |',
      '| --- | --- | --- | --- |',
      '| core | req | partial | tests/core.test.ts |',
      ''
    ];
    const context = makeChange(root, 'force-both', proposalOf(partial, ONE_MAPPING));
    const result = await runGate(context, { force: true });
    expect(result.coverageGateBypassed).toBe(true);
    expect(result.coverageMismatchBypassed).toBe(true);
    expect(result.coverage?.summaryStatus).toBe('fresh');
    expect(result.coverage?.capabilityValidation).toBe('mismatch');
    expect(result.coverage?.mismatches).toHaveLength(1);
    expect(result.coverage?.rows[0]?.status).toBe('partial');
  });
});
