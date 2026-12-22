// tests/unit/cli/commands/scan-structural-commands.test.ts
//
// `peaks scan orphan` and `peaks scan karpathy` through the registered
// Commander tree: zero and non-zero orphan reports, all three Karpathy gate
// actions (block / warn / pass), markdown and JSON output modes, and both
// caught-error and rethrown-InvalidArgumentError paths.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Command, InvalidArgumentError } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';

const control = vi.hoisted(() => ({
  orphanError: null as null | Error,
  karpathyError: null as null | Error
}));

vi.mock('../../../../src/services/scan/orphan-service.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/scan/orphan-service.js')>();
  return {
    ...actual,
    scanOrphans: async (
      options: Parameters<typeof actual.scanOrphans>[0]
    ): ReturnType<typeof actual.scanOrphans> => {
      if (control.orphanError !== null) throw control.orphanError;
      return actual.scanOrphans(options);
    }
  };
});

vi.mock('../../../../src/services/scan/karpathy-service.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/scan/karpathy-service.js')>();
  return {
    ...actual,
    scanKarpathy: async (
      options: Parameters<typeof actual.scanKarpathy>[0]
    ): ReturnType<typeof actual.scanKarpathy> => {
      if (control.karpathyError !== null) throw control.karpathyError;
      return actual.scanKarpathy(options);
    }
  };
});

import { registerScanStructuralCommands } from '../../../../src/cli/commands/scan-structural-commands.js';

declareDimensions('tests/unit/cli/commands/scan-structural-commands.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

type Envelope = {
  ok: boolean;
  command?: string;
  code?: string;
  message?: string;
  data: Record<string, unknown>;
  nextActions?: string[];
  warnings?: string[];
};

type OrphanReport = {
  scope: string;
  strict: boolean;
  counts: { export: number; import: number; cliSubcommand: number; docEndpoint: number };
};

type KarpathyReport = {
  present: boolean;
  gateAction: string;
  totalViolations: number;
  warnings?: string[];
};

const ws = withTmpWorkspacePerTest('peaks-scan-structural-');
let savedExitCode: typeof process.exitCode;

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  control.orphanError = null;
  control.karpathyError = null;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  control.orphanError = null;
  control.karpathyError = null;
  vi.restoreAllMocks();
});

async function runCli(args: readonly string[]): Promise<CapturedIo> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  registerScanStructuralCommands(program, io);
  await program.parseAsync([...args], { from: 'user' });
  return captured;
}

function envelopeOf(captured: CapturedIo): Envelope {
  return JSON.parse(captured.text()) as Envelope;
}

function writeFile(relativePath: string, content: string): void {
  const path = join(ws().path, relativePath);
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, content, 'utf8');
}

function spyStdout(): string[] {
  const chunks: string[] = [];
  vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: unknown) => {
    chunks.push(String(chunk));
    return true;
  }) as never);
  return chunks;
}

describe('(behavior) scan orphan reports and next actions', () => {
  it('when the project has no orphan symbols, should report zero orphans', async () => {
    // given: an empty temp project scanned with default scope and strict
    // when: scan orphan runs with --json and --format json
    // then: the report counts are all zero and the next action says RD may proceed
    const captured = await runCli(['orphan', '--project', ws().path, '--format', 'json', '--json']);
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('scan.orphan');
    const report = envelope.data as unknown as OrphanReport;
    expect(report.counts).toEqual({ export: 0, import: 0, cliSubcommand: 0, docEndpoint: 0 });
    expect(report.scope).toBe('working-tree');
    expect(report.strict).toBe(false);
    expect(envelope.nextActions).toEqual([
      'No orphans detected in the requested scope. RD may proceed to commit.'
    ]);
  });

  it('when a temp project has an unused export and --scope all --strict, should report it', async () => {
    // given: a temp project with one exported function that nobody imports
    // when: scan orphan runs with --scope all --strict
    // then: the counts show one export orphan and all three cleanup next actions
    writeFile(
      'src/services/sample.ts',
      'export function lonelyHelper(): number {\n  return 1;\n}\n'
    );
    const captured = await runCli([
      'orphan',
      '--project',
      ws().path,
      '--scope',
      'all',
      '--strict',
      '--format',
      'json',
      '--json'
    ]);
    const envelope = envelopeOf(captured);
    const report = envelope.data as unknown as OrphanReport;
    expect(envelope.ok).toBe(true);
    expect(report.scope).toBe('all');
    expect(report.strict).toBe(true);
    expect(report.counts.export).toBe(1);
    expect(envelope.nextActions?.[0]).toBe(
      'Found 1 orphan(s): export=1 import=0 cliSubcommand=0 docEndpoint=0.'
    );
    expect(envelope.nextActions?.[1]).toContain('Clean up before commit');
    expect(envelope.nextActions?.[2]).toBe(
      'Re-run `peaks scan orphan --project <path>` after cleanup to confirm zero.'
    );
  });

  it('when --format json is passed without --json, should write the raw report to stdout', async () => {
    // given: an empty temp project and a stdout write spy
    // when: scan orphan runs with --format json only
    // then: the raw report JSON lands on process.stdout
    const chunks = spyStdout();
    await runCli(['orphan', '--project', ws().path, '--format', 'json']);
    const report = JSON.parse(chunks.join('')) as OrphanReport;
    expect(report.scope).toBe('working-tree');
    expect(report.counts.export).toBe(0);
  });

  it('when markdown output is requested without --json, should print markdown and next actions', async () => {
    // given: an empty temp project and stdout/stderr write spies
    // when: scan orphan runs in the default markdown human mode
    // then: the markdown report and the Next actions tail are written
    const chunks = spyStdout();
    const errChunks: string[] = [];
    vi.spyOn(process.stderr, 'write').mockImplementation(((chunk: unknown) => {
      errChunks.push(String(chunk));
      return true;
    }) as never);
    await runCli(['orphan', '--project', ws().path]);
    expect(chunks.join('')).toContain('## Orphan inventory');
    expect(errChunks.join('')).toContain('Next actions:');
    expect(errChunks.join('')).toContain(
      'No orphans detected in the requested scope. RD may proceed to commit.'
    );
  });

  it('when markdown output is wrapped with --json, should include markdown and report', async () => {
    // given: an empty temp project
    // when: scan orphan runs without --format but with --json
    // then: the envelope data carries both markdown and report
    const captured = await runCli(['orphan', '--project', ws().path, '--json']);
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    const data = envelope.data as { markdown: string; report: OrphanReport };
    expect(data.markdown).toContain('## Orphan inventory');
    expect(data.report.counts.export).toBe(0);
  });
});

describe('(render) scan karpathy gate actions', () => {
  it('when the review file is missing under scope all, should block with the scope-all warning', async () => {
    // given: an empty temp project scanned with --scope all
    // when: scan karpathy runs with --json
    // then: gateAction is block and the next action names the hard gate
    const captured = await runCli(['karpathy', '--project', ws().path, '--scope', 'all', '--json']);
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('scan.karpathy');
    const data = envelope.data as unknown as { markdown: string; report: KarpathyReport };
    expect(data.markdown.length).toBeGreaterThan(0);
    expect(data.report.present).toBe(false);
    expect(data.report.gateAction).toBe('block');
    expect(envelope.nextActions?.[0]).toContain('Karpathy review file missing under scope=all');
    expect(data.report.warnings?.join(' ')).toContain('Karpathy review file missing');
  });

  it('when the review file is missing under the default scope, should warn without blocking', async () => {
    // given: an empty temp project and no --scope flag
    // when: scan karpathy runs with --json
    // then: gateAction is warn and the next action reports zero violations
    const captured = await runCli([
      'karpathy',
      '--project',
      ws().path,
      '--format',
      'json',
      '--json'
    ]);
    const envelope = envelopeOf(captured);
    const report = envelope.data as unknown as KarpathyReport;
    expect(report.present).toBe(false);
    expect(report.gateAction).toBe('warn');
    expect(envelope.nextActions).toEqual([
      'Karpathy review emitted 0 violation(s). Review the warnings and re-run after cleanup (karpathy §3 Surgical Changes).'
    ]);
  });

  it('when the review file has all four guideline headings and no anti-patterns, should pass', async () => {
    // given: a review file with the four guideline headings and clean prose
    // when: scan karpathy runs with --format json --json
    // then: gateAction is pass and the next action says the gate passes
    writeFile(
      'rd/karpathy-review.md',
      [
        '# Think Before Coding',
        '# Simplicity First',
        '# Surgical Changes',
        '# Goal-Driven Execution',
        '',
        'Plan is verified and scoped.'
      ].join('\n')
    );
    const captured = await runCli([
      'karpathy',
      '--project',
      ws().path,
      '--format',
      'json',
      '--json'
    ]);
    const envelope = envelopeOf(captured);
    const report = envelope.data as unknown as KarpathyReport;
    expect(report.present).toBe(true);
    expect(report.gateAction).toBe('pass');
    expect(report.totalViolations).toBe(0);
    expect(envelope.nextActions).toEqual([
      'Karpathy-Gate passes. All 4 guideline sections present and no anti-patterns detected.'
    ]);
  });

  it('when the review file contains an anti-pattern, should warn with the violation count', async () => {
    // given: a review file with all headings and a TODO marker
    // when: scan karpathy runs with --json
    // then: gateAction is warn and the next action names one violation
    writeFile(
      'rd/karpathy-review.md',
      [
        '# Think Before Coding',
        '# Simplicity First',
        '# Surgical Changes',
        '# Goal-Driven Execution',
        'TODO finish this later'
      ].join('\n')
    );
    const captured = await runCli([
      'karpathy',
      '--project',
      ws().path,
      '--format',
      'json',
      '--json'
    ]);
    const envelope = envelopeOf(captured);
    const report = envelope.data as unknown as KarpathyReport;
    expect(report.gateAction).toBe('warn');
    expect(report.totalViolations).toBe(1);
    expect(envelope.nextActions?.[0]).toBe(
      'Karpathy review emitted 1 violation(s). Review the warnings and re-run after cleanup (karpathy §3 Surgical Changes).'
    );
  });
});

describe('(a11y) scan failures and rethrown invalid arguments', () => {
  it('when scanOrphans throws a plain error, should fail SCAN_ORPHAN_FAILED and exit 1', async () => {
    // given: the orphan service throwing an ordinary Error
    // when: scan orphan runs
    // then: the failure envelope carries the code, message and path suggestions
    control.orphanError = new Error('orphan exploded');
    const captured = await runCli(['orphan', '--project', ws().path, '--json']);
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('SCAN_ORPHAN_FAILED');
    expect(envelope.message).toBe('orphan exploded');
    expect(envelope.data).toEqual({ projectRoot: ws().path });
    expect(envelope.nextActions).toEqual([
      'Verify the project path exists and is readable',
      'Verify the project is a git repository (working-tree scope)'
    ]);
    expect(process.exitCode).toBe(1);
  });

  it('when scanKarpathy throws a plain error, should fail SCAN_KARPATHY_FAILED and exit 1', async () => {
    // given: the karpathy service throwing an ordinary Error
    // when: scan karpathy runs
    // then: the failure envelope carries the code, message and directory suggestions
    control.karpathyError = new Error('karpathy exploded');
    const captured = await runCli(['karpathy', '--project', ws().path, '--json']);
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('SCAN_KARPATHY_FAILED');
    expect(envelope.message).toBe('karpathy exploded');
    expect(envelope.data).toEqual({ projectRoot: ws().path });
    expect(envelope.nextActions).toEqual([
      'Verify the project path exists and is readable',
      'Verify the project is a readable directory'
    ]);
    expect(process.exitCode).toBe(1);
  });

  it('when scanOrphans throws InvalidArgumentError, should rethrow instead of enveloping', async () => {
    // given: the orphan service throwing Commander's InvalidArgumentError
    // when: scan orphan runs
    // then: the error escapes the catch branch
    control.orphanError = new InvalidArgumentError('bad orphan argument');
    await expect(runCli(['orphan', '--project', ws().path, '--json'])).rejects.toThrow(
      InvalidArgumentError
    );
  });

  it('when scanKarpathy throws InvalidArgumentError, should rethrow instead of enveloping', async () => {
    // given: the karpathy service throwing Commander's InvalidArgumentError
    // when: scan karpathy runs
    // then: the error escapes the catch branch
    control.karpathyError = new InvalidArgumentError('bad karpathy argument');
    await expect(runCli(['karpathy', '--project', ws().path, '--json'])).rejects.toThrow(
      InvalidArgumentError
    );
  });
});
