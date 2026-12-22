// tests/unit/cli/commands/openspec-archive-command.test.ts
//
// `peaks openspec archive <changeId>`: dry-run and applied results, the
// --force bypass warnings for both coverage gates, change-not-found, the
// OpenSpecArchiveError catch and the generic error catch.
//
// Dimensions covered: behavior, integration, render, a11y.

import { Command } from 'commander';
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';
import { registerOpenSpecArchiveCommand } from '../../../../src/cli/commands/openspec-archive-command.js';

declareDimensions('tests/unit/cli/commands/openspec-archive-command.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

type Envelope = {
  ok: boolean;
  command: string;
  code?: string;
  message?: string;
  data?: Record<string, unknown>;
  warnings: string[];
  nextActions: string[];
};

const roots: string[] = [];
let savedExitCode: string | number | null | undefined;

const FORCE_PROPOSAL = [
  '# force change',
  '',
  '## Coverage Evidence',
  '',
  '| capability | requirement | status | testAnchor |',
  '| --- | --- | --- | --- |',
  '| cap | req-1 | partial | - |',
  '',
  '## Capability Mapping',
  '',
  '| capability | source | testAnchor |',
  '| --- | --- | --- |',
  '| cap | src/a.ts | - |'
].join('\n');

const PARTIAL_SUMMARY = {
  total: {
    lines: { total: 10, covered: 5, pct: 50 },
    statements: { total: 10, covered: 5, pct: 50 },
    functions: { total: 10, covered: 5, pct: 50 },
    branches: { total: 10, covered: 5, pct: 50 }
  },
  'src/a.ts': {
    lines: { total: 10, covered: 5, pct: 50 },
    statements: { total: 10, covered: 5, pct: 50 },
    functions: { total: 10, covered: 5, pct: 50 },
    branches: { total: 10, covered: 5, pct: 50 }
  }
};

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-openspec-archive-cmd-'));
  roots.push(root);
  return root;
}

function writeChange(root: string, changeId: string, files: Record<string, string>): string {
  const dir = join(root, 'openspec', 'changes', changeId);
  mkdirSync(dir, { recursive: true });
  for (const [relative, content] of Object.entries(files)) {
    const file = join(dir, relative);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content, 'utf8');
  }
  return dir;
}

function writeSummary(root: string): string {
  const path = join(root, 'coverage', 'coverage-summary.json');
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(PARTIAL_SUMMARY), 'utf8');
  const future = new Date(Date.now() + 10_000);
  utimesSync(path, future, future);
  return path;
}

async function runArchive(
  args: readonly string[]
): Promise<{ captured: CapturedIo; exitCode: number }> {
  process.exitCode = 0;
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  const openspec = program.command('openspec');
  registerOpenSpecArchiveCommand(openspec, io);
  await program.parseAsync(['openspec', 'archive', ...args], { from: 'user' });
  return {
    captured,
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0
  };
}

function parseJson(captured: CapturedIo): Envelope {
  return JSON.parse(captured.text()) as Envelope;
}

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

describe('(behavior) dry-run and spec-less archives', () => {
  it('when a change exists and --apply is absent, should return a dry-run plan with the re-run hint', async () => {
    // given: an openspec change directory on disk
    // when: archive runs without --apply
    // then: the envelope reports applied=false, no warnings and a re-run-with-apply next action
    const root = makeRoot();
    writeChange(root, 'chg-dry', {});

    const { captured, exitCode } = await runArchive(['chg-dry', '--project', root, '--json']);

    expect(exitCode).toBe(0);
    const envelope = parseJson(captured);
    expect(envelope).toMatchObject({
      ok: true,
      command: 'openspec.archive',
      warnings: []
    });
    expect(envelope.data?.['applied']).toBe(false);
    expect(String(envelope.data?.['from'])).toContain('chg-dry');
    expect(envelope.nextActions[0]).toMatch(/^Re-run with --apply to move/);
    expect(existsSync(join(root, 'openspec', 'changes', 'chg-dry'))).toBe(true);
  });

  it('when a spec-less change is applied, should move it with no gate warnings', async () => {
    // given: a change with a proposal but no specs directory
    // when: archive runs with --apply
    // then: the directory moves under archive/ and both warnings stay empty
    const root = makeRoot();
    writeChange(root, 'chg-plain', { 'proposal.md': '# plain change' });

    const { captured, exitCode } = await runArchive([
      'chg-plain',
      '--project',
      root,
      '--apply',
      '--json'
    ]);

    expect(exitCode).toBe(0);
    const envelope = parseJson(captured);
    expect(envelope).toMatchObject({
      ok: true,
      command: 'openspec.archive',
      warnings: [],
      nextActions: []
    });
    expect(envelope.data?.['applied']).toBe(true);
    expect(existsSync(join(root, 'openspec', 'changes', 'chg-plain'))).toBe(false);
    expect(existsSync(join(root, 'openspec', 'changes', 'archive', 'chg-plain'))).toBe(true);
  });

  it('when human output is requested for a dry run, should print the data JSON without --json', async () => {
    // given: an openspec change directory
    // when: archive runs without --apply and without --json
    // then: stdout is the pretty data object and the exit code is 0
    const root = makeRoot();
    writeChange(root, 'chg-human', {});

    const { captured, exitCode } = await runArchive(['chg-human', '--project', root]);

    expect(exitCode).toBe(0);
    expect(captured.stderrText()).toBe('');
    const data = JSON.parse(captured.text().split('\nnext:')[0] as string) as Record<
      string,
      unknown
    >;
    expect(data['applied']).toBe(false);
    expect(captured.text()).toContain('\n');
    expect(captured.text()).toContain('next: Re-run with --apply to move');
  });
});

describe('(render) force-bypass warnings and failure envelopes', () => {
  it('when --force bypasses both gates, should warn in fixed order and archive', async () => {
    // given: a spec-backed change with partial evidence and a partial coverage summary
    // when: archive runs with --apply --force
    // then: both bypass warnings print in order and the change moves
    const root = makeRoot();
    writeChange(root, 'chg-force', {
      'specs/cap/spec.md': '# spec',
      'proposal.md': FORCE_PROPOSAL
    });
    writeSummary(root);

    const { captured, exitCode } = await runArchive([
      'chg-force',
      '--project',
      root,
      '--apply',
      '--force',
      '--json'
    ]);

    expect(exitCode).toBe(0);
    const envelope = parseJson(captured);
    expect(envelope).toMatchObject({
      ok: true,
      command: 'openspec.archive',
      nextActions: []
    });
    expect(envelope.warnings).toEqual([
      'Coverage gate bypassed via --force; archived with at least one uncovered requirement.',
      'Coverage summary mismatch bypassed via --force; archived with at least one capability below 100%.'
    ]);
    expect(envelope.data).toMatchObject({
      applied: true,
      coverageGateBypassed: true,
      coverageMismatchBypassed: true
    });
    expect(existsSync(join(root, 'openspec', 'changes', 'archive', 'chg-force'))).toBe(true);
  });

  it('when the change directory is absent, should print OPENSPEC_CHANGE_NOT_FOUND', async () => {
    // given: an openspec root with no matching change directory
    // when: archive targets a missing change id with --json
    // then: the envelope names the change-not-found code and exits 1
    const root = makeRoot();

    const { captured, exitCode } = await runArchive(['missing', '--project', root, '--json']);

    expect(exitCode).toBe(1);
    expect(parseJson(captured)).toMatchObject({
      ok: false,
      command: 'openspec.archive',
      code: 'OPENSPEC_CHANGE_NOT_FOUND',
      data: { changeId: 'missing' },
      nextActions: ['Verify openspec/changes/missing/ exists']
    });
  });

  it('when the coverage gate throws a typed error, should print the archive-error envelope', async () => {
    // given: a spec-backed change whose proposal has no Coverage Evidence block
    // when: archive runs with --apply and --json
    // then: the typed OpenSpecArchiveError becomes OPENSPEC_COVERAGE_GATE_FAILED and exits 1
    const root = makeRoot();
    writeChange(root, 'chg-nogate', {
      'specs/cap/spec.md': '# spec',
      'proposal.md': '# no coverage evidence here'
    });

    const { captured, exitCode } = await runArchive([
      'chg-nogate',
      '--project',
      root,
      '--apply',
      '--json'
    ]);

    expect(exitCode).toBe(1);
    const envelope = parseJson(captured);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'openspec.archive',
      code: 'OPENSPEC_COVERAGE_GATE_FAILED'
    });
    expect(envelope.nextActions[0]).toContain('Coverage Evidence');
    expect(envelope.data).toMatchObject({ reason: 'no-coverage-evidence-block' });
  });

  it('when the change id is malformed, should print the generic archive failure', async () => {
    // given: a change id that fails the id pattern
    // when: archive runs with --project and --json
    // then: the thrown error becomes OPENSPEC_ARCHIVE_FAILED with the path hint and exits 1
    const root = makeRoot();

    const { captured, exitCode } = await runArchive(['bad id!', '--project', root, '--json']);

    expect(exitCode).toBe(1);
    expect(parseJson(captured)).toMatchObject({
      ok: false,
      command: 'openspec.archive',
      code: 'OPENSPEC_ARCHIVE_FAILED',
      data: { changeId: 'bad id!' },
      nextActions: ['Check the project path and openspec/ layout before retrying']
    });
  });
});

describe('(a11y) human-mode failure reporting', () => {
  it('when the coverage gate fails in human mode, should write the code and hints to stderr', async () => {
    // given: a spec-backed change with no coverage evidence
    // when: archive runs with --apply and without --json
    // then: stdout stays empty, stderr names the code and exit code is 1
    const root = makeRoot();
    writeChange(root, 'chg-human-fail', {
      'specs/cap/spec.md': '# spec',
      'proposal.md': '# no gate block'
    });

    const { captured, exitCode } = await runArchive([
      'chg-human-fail',
      '--project',
      root,
      '--apply'
    ]);

    expect(exitCode).toBe(1);
    expect(captured.text()).toBe('');
    expect(captured.stderrText()).toContain('OPENSPEC_COVERAGE_GATE_FAILED:');
    expect(captured.stderrText()).toContain('- Add the missing Coverage Evidence');
  });
});
