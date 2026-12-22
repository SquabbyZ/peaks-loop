// tests/unit/services/openspec/openspec-archive-service.test.ts
//
// Archive verb coverage: change-id validation, missing change directories,
// dry-run shape, the real rename on apply, target-exists refusal, custom
// openspec root/archive directory, the default cwd root, and both force-bypass
// flags surfaced by the coverage gate. All fixtures live under os.tmpdir().
//
// Dimensions covered: behavior, integration, render, a11y.

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  archiveOpenSpecChange,
  OpenSpecArchiveError,
  parseCoverageEvidence
} from '../../../../src/services/openspec/openspec-archive-service.js';

declareDimensions('tests/unit/services/openspec/openspec-archive-service.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const roots: string[] = [];

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-archive-service-'));
  roots.push(root);
  return root;
}

function writeText(root: string, relativePath: string, content: string): string {
  const full = join(root, relativePath);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content, 'utf8');
  return full;
}

const COVERED_EVIDENCE = [
  '## Coverage Evidence',
  '',
  '| capability | requirement | status | testAnchor |',
  '| --- | --- | --- | --- |',
  '| core | requirement one | covered | tests/core.test.ts |',
  ''
];

const PARTIAL_EVIDENCE = [
  '## Coverage Evidence',
  '',
  '| capability | requirement | status | testAnchor |',
  '| --- | --- | --- | --- |',
  '| core | requirement one | partial | tests/core.test.ts |',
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

function proposalOf(...blocks: string[][]): string {
  return ['# Change', '', ...blocks.flat()].join('\n');
}

function makeChange(
  root: string,
  changeId: string,
  proposal: string,
  withSpecs: boolean
): { from: string; openspecRoot: string } {
  const openspecRoot = join(root, 'openspec');
  const from = join(openspecRoot, 'changes', changeId);
  mkdirSync(from, { recursive: true });
  writeFileSync(join(from, 'proposal.md'), proposal, 'utf8');
  if (withSpecs) writeText(root, `openspec/changes/${changeId}/specs/main/spec.md`, '# Spec\n');
  return { from, openspecRoot };
}

function metric(pct: number): Record<string, number> {
  return { pct, covered: pct, total: 100 };
}

function writeFreshSummary(root: string, files: Record<string, number>): string {
  const summary: Record<string, unknown> = { total: metric(100) };
  for (const [file, pct] of Object.entries(files)) {
    summary[file] = {
      lines: metric(pct),
      statements: metric(pct),
      branches: metric(pct),
      functions: metric(pct)
    };
  }
  const path = writeText(root, 'coverage/coverage-summary.json', JSON.stringify(summary));
  const future = new Date(Date.now() + 120_000);
  utimesSync(path, future, future);
  return path;
}

afterEach(() => {
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('(behavior) validation and dry-run', () => {
  it('when changeId is malformed, should throw the format error', async () => {
    // given: a change id that escapes the allowed alphabet
    // when: archive is invoked
    // then: it refuses with the stable format message
    await expect(archiveOpenSpecChange('../evil', { openspecRoot: makeRoot() })).rejects.toThrow(
      'changeId ../evil does not match [A-Za-z0-9][A-Za-z0-9._-]*'
    );
  });

  it('when the change directory does not exist, should return null', async () => {
    // given: an openspec root with no matching change
    // when: archive is invoked
    // then: it resolves null instead of throwing
    const root = makeRoot();
    await expect(
      archiveOpenSpecChange('absent', { openspecRoot: join(root, 'openspec') })
    ).resolves.toBeNull();
  });

  it('when apply is not true, should describe the planned move with default archive dir', async () => {
    // given: an existing change directory
    // when: archive runs as a dry-run
    // then: it reports applied false and omits coverage because the gate short-circuits
    const root = makeRoot();
    const { from, openspecRoot } = makeChange(root, 'dry-run', '# Change\n', true);
    const result = await archiveOpenSpecChange('dry-run', { openspecRoot });
    expect(result).toEqual({
      changeId: 'dry-run',
      from,
      to: join(openspecRoot, 'changes', 'archive', 'dry-run'),
      applied: false
    });
    expect(result !== null && 'coverage' in result).toBe(false);
    expect(existsSync(from)).toBe(true);
  });

  it('when archiveDirName is given, should place the target under that directory', async () => {
    // given: an existing change and a custom archive directory name
    // when: archive runs as a dry-run with that option
    // then: the planned target uses the custom directory
    const root = makeRoot();
    const { from, openspecRoot } = makeChange(root, 'custom-dir', '# Change\n', false);
    const result = await archiveOpenSpecChange('custom-dir', {
      openspecRoot,
      archiveDirName: 'archived'
    });
    expect(result).toEqual({
      changeId: 'custom-dir',
      from,
      to: join(openspecRoot, 'changes', 'archived', 'custom-dir'),
      applied: false
    });
  });

  it('when options are omitted, should resolve the openspec root from process.cwd', async () => {
    // given: a temp project used as cwd with an openspec change beneath it
    // when: archive is called with no options object
    // then: the planned paths derive from cwd and the default archive directory
    const root = makeRoot();
    const { from } = makeChange(root, 'cwd-change', '# Change\n', false);
    vi.spyOn(process, 'cwd').mockReturnValue(root);
    const result = await archiveOpenSpecChange('cwd-change');
    expect(result).toEqual({
      changeId: 'cwd-change',
      from,
      to: join(root, 'openspec', 'changes', 'archive', 'cwd-change'),
      applied: false
    });
  });

  it('when the service exports its helpers, should re-export the error and evidence parser', () => {
    // given: the published module surface
    // when: the re-exported bindings are inspected
    // then: both are usable functions/classes
    expect(typeof parseCoverageEvidence).toBe('function');
    expect(new OpenSpecArchiveError('OPENSPEC_COVERAGE_GATE_FAILED', 'x')).toBeInstanceOf(Error);
  });
});

describe('(integration) applying the archive', () => {
  it('when applying a spec-less change, should move the directory and surface coverage', async () => {
    // given: an existing spec-less change with a plain proposal
    // when: archive runs with apply true
    // then: the folder is renamed under archive and coverage is reported without bypass flags
    const root = makeRoot();
    const { from, openspecRoot } = makeChange(root, 'spec-less', '# Change\n', false);
    const result = await archiveOpenSpecChange('spec-less', { openspecRoot, apply: true });
    const to = join(openspecRoot, 'changes', 'archive', 'spec-less');
    expect(result).toMatchObject({ changeId: 'spec-less', from, to, applied: true });
    expect(result?.coverage?.present).toBe(false);
    expect(result !== null && 'coverageGateBypassed' in result).toBe(false);
    expect(result !== null && 'coverageMismatchBypassed' in result).toBe(false);
    expect(existsSync(from)).toBe(false);
    expect(readFileSync(join(to, 'proposal.md'), 'utf8')).toBe('# Change\n');
  });

  it('when a custom archive directory is absent, should create it recursively', async () => {
    // given: a spec-less change and a nested custom archive directory name
    // when: archive runs with apply true
    // then: missing parents are created and the change lands there
    const root = makeRoot();
    const { openspecRoot } = makeChange(root, 'nested', '# Change\n', false);
    const result = await archiveOpenSpecChange('nested', {
      openspecRoot,
      apply: true,
      archiveDirName: join('old', '2026')
    });
    const to = join(openspecRoot, 'changes', 'old', '2026', 'nested');
    expect(result?.to).toBe(to);
    expect(result?.applied).toBe(true);
    expect(existsSync(join(to, 'proposal.md'))).toBe(true);
  });

  it('when the target archive directory already exists, should refuse without moving', async () => {
    // given: a spec-less change whose archive target already exists
    // when: archive runs with apply true
    // then: it throws the target-exists refusal and the source stays in place
    const root = makeRoot();
    const { from, openspecRoot } = makeChange(root, 'collision', '# Change\n', false);
    const to = join(openspecRoot, 'changes', 'archive', 'collision');
    mkdirSync(to, { recursive: true });
    await expect(archiveOpenSpecChange('collision', { openspecRoot, apply: true })).rejects.toThrow(
      `Refusing to archive: target already exists at ${to}`
    );
    expect(existsSync(from)).toBe(true);
  });

  it('when evidence is covered and summary is fresh, should apply without bypass flags', async () => {
    // given: covered evidence, a mapping and a fresh 100% summary
    // when: archive runs with apply true
    // then: the change is moved and neither bypass flag is set
    const root = makeRoot();
    writeText(root, 'src/foo.ts', 'export const x = 1;\n');
    writeFreshSummary(root, { 'src/foo.ts': 100 });
    const { openspecRoot } = makeChange(
      root,
      'all-green',
      proposalOf(COVERED_EVIDENCE, ONE_MAPPING),
      true
    );
    const result = await archiveOpenSpecChange('all-green', { openspecRoot, apply: true });
    expect(result?.applied).toBe(true);
    expect(result?.coverage?.summaryStatus).toBe('fresh');
    expect(result?.coverage?.capabilityValidation).toBe('ok');
    expect(result !== null && 'coverageGateBypassed' in result).toBe(false);
    expect(result !== null && 'coverageMismatchBypassed' in result).toBe(false);
  });

  it('when partial evidence is forced with an all-green summary, should set only the gate bypass', async () => {
    // given: partial evidence, mapping, fresh 100% summary and force true
    // when: archive runs with apply true
    // then: coverageGateBypassed is true while mismatch bypass is absent
    const root = makeRoot();
    writeText(root, 'src/foo.ts', 'export const x = 1;\n');
    writeFreshSummary(root, { 'src/foo.ts': 100 });
    const { openspecRoot } = makeChange(
      root,
      'force-evidence',
      proposalOf(PARTIAL_EVIDENCE, ONE_MAPPING),
      true
    );
    const result = await archiveOpenSpecChange('force-evidence', {
      openspecRoot,
      apply: true,
      force: true
    });
    expect(result?.coverageGateBypassed).toBe(true);
    expect(result !== null && 'coverageMismatchBypassed' in result).toBe(false);
    expect(result?.coverage?.capabilityValidation).toBe('ok');
    expect(result?.applied).toBe(true);
  });

  it('when covered evidence is forced against a low summary, should set only the mismatch bypass', async () => {
    // given: covered evidence, mapping, fresh 80% summary and force true
    // when: archive runs with apply true
    // then: coverageMismatchBypassed is true while the evidence gate bypass is absent
    const root = makeRoot();
    writeText(root, 'src/foo.ts', 'export const x = 1;\n');
    writeFreshSummary(root, { 'src/foo.ts': 80 });
    const { openspecRoot } = makeChange(
      root,
      'force-mismatch',
      proposalOf(COVERED_EVIDENCE, ONE_MAPPING),
      true
    );
    const result = await archiveOpenSpecChange('force-mismatch', {
      openspecRoot,
      apply: true,
      force: true
    });
    expect(result?.coverageMismatchBypassed).toBe(true);
    expect(result !== null && 'coverageGateBypassed' in result).toBe(false);
    expect(result?.coverage?.capabilityValidation).toBe('mismatch');
    expect(result?.applied).toBe(true);
  });

  it('when both gates fail under force, should report both bypass flags and move the change', async () => {
    // given: partial evidence and a fresh 50% summary with force true
    // when: archive runs with apply true
    // then: both bypass flags are set and the source directory is gone
    const root = makeRoot();
    writeText(root, 'src/foo.ts', 'export const x = 1;\n');
    writeFreshSummary(root, { 'src/foo.ts': 50 });
    const { from, openspecRoot } = makeChange(
      root,
      'force-both',
      proposalOf(PARTIAL_EVIDENCE, ONE_MAPPING),
      true
    );
    const result = await archiveOpenSpecChange('force-both', {
      openspecRoot,
      apply: true,
      force: true
    });
    expect(result?.coverageGateBypassed).toBe(true);
    expect(result?.coverageMismatchBypassed).toBe(true);
    expect(result?.applied).toBe(true);
    expect(existsSync(from)).toBe(false);
  });
});
