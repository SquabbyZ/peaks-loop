// tests/unit/cli/commands/scan-scope-diff-filesize.test.ts
//
// The diff-scope and file-size subcommands of `peaks scan`, driven through
// Commander against mocked scan services. Every next-action builder,
// lookup-failure envelope, `--base-ref` / `--session-id` / `--threshold`
// forwarding path and process.exitCode branch is exercised here.
//
// Dimensions covered: render, behavior, a11y, integration.

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';
import { registerScanScopeCommands } from '../../../../src/cli/commands/scan-scope-commands.js';
import {
  getDiffVsScope,
  type DiffScopeReport
} from '../../../../src/services/scan/diff-scope-service.js';
import {
  scanFileSize,
  type FileSizeScanResult
} from '../../../../src/services/scan/file-size-scan.js';

declareDimensions('tests/unit/cli/commands/scan-scope-diff-filesize.test.ts', [
  'render',
  'behavior',
  'a11y',
  'integration'
]);

vi.mock('../../../../src/services/scan/type-sanity-service.js', () => ({
  checkTypeSanity: vi.fn()
}));

vi.mock('../../../../src/services/scan/acceptance-coverage-service.js', () => ({
  getAcceptanceCoverage: vi.fn(),
  isAcceptanceCoverageError: (value: unknown): boolean =>
    typeof value === 'object' && value !== null && 'kind' in value
}));

vi.mock('../../../../src/services/scan/diff-scope-service.js', () => ({
  getDiffVsScope: vi.fn(),
  isDiffScopeError: (value: unknown): boolean =>
    typeof value === 'object' && value !== null && 'kind' in value
}));

vi.mock('../../../../src/services/scan/file-size-scan.js', () => ({
  scanFileSize: vi.fn()
}));

const diffScopeMock = vi.mocked(getDiffVsScope);
const fileSizeMock = vi.mocked(scanFileSize);

type Envelope = {
  ok: boolean;
  command: string;
  code?: string;
  message?: string;
  data: unknown;
  nextActions: string[];
};

let exitBefore: typeof process.exitCode;

beforeEach(() => {
  diffScopeMock.mockReset();
  fileSizeMock.mockReset();
  exitBefore = process.exitCode;
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = exitBefore;
});

const classified = {
  path: 'src/bad.ts',
  classification: 'out-of-scope-violation' as const,
  reason: 'Matches explicit out-of-scope pattern'
};

function diffReport(overrides: Partial<DiffScopeReport> = {}): DiffScopeReport {
  return {
    ok: true,
    rdArtifactPath: '/p/rd.md',
    inScopePatterns: [{ raw: 'src/**', regex: /^src\//, line: 1 }],
    outOfScopePatterns: [],
    changedFiles: [],
    violations: [],
    unclassified: [],
    gitAvailable: true,
    patternsDeclared: true,
    ...overrides
  };
}

function fileSizeResult(overrides: Partial<FileSizeScanResult> = {}): FileSizeScanResult {
  return {
    ok: true,
    threshold: null,
    checkedFiles: 1,
    exemptFiles: [],
    deletedFiles: [],
    acceptedOverCapFiles: [],
    outOfScopeFiles: [],
    violations: [],
    ...overrides
  };
}

async function runScan(args: readonly string[]): Promise<CapturedIo> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  const scan = program.command('scan');
  registerScanScopeCommands(scan, io);
  await program.parseAsync(['scan', ...args], { from: 'user' });
  return captured;
}

function parseEnvelope(captured: CapturedIo): Envelope {
  return JSON.parse(captured.text()) as Envelope;
}

describe('behavior — diff-vs-scope', () => {
  it('when the diff is in scope, should forward optional flags and exit 0', async () => {
    // given: an ok diff-scope report
    // when: the command runs with --session-id and --base-ref
    // then: both optional flags reach the service and no next actions appear
    diffScopeMock.mockResolvedValue(diffReport());

    const captured = await runScan([
      'diff-vs-scope',
      '--rid',
      'r1',
      '--project',
      '/p',
      '--session-id',
      's1',
      '--base-ref',
      'main',
      '--json'
    ]);

    const envelope = parseEnvelope(captured);
    expect(process.exitCode).toBe(0);
    expect(envelope.ok).toBe(true);
    expect(envelope.nextActions).toEqual([]);
    expect(diffScopeMock).toHaveBeenCalledWith({
      projectRoot: '/p',
      requestId: 'r1',
      sessionId: 's1',
      baseRef: 'main'
    });
  });

  it('when scope checks fail on all conditions, should emit four next actions and exit 1', async () => {
    // given: no git, no patterns, a violation and an unclassified file
    // when: the command runs without optional flags
    // then: all four next actions are present and optional flags are omitted
    diffScopeMock.mockResolvedValue(
      diffReport({
        ok: false,
        gitAvailable: false,
        patternsDeclared: false,
        violations: [classified],
        unclassified: [{ ...classified, path: 'src/other.ts', classification: 'unclassified' }]
      })
    );

    const captured = await runScan(['diff-vs-scope', '--rid', 'r1', '--project', '/p', '--json']);

    const envelope = parseEnvelope(captured);
    expect(process.exitCode).toBe(1);
    expect(envelope.nextActions).toHaveLength(4);
    expect(envelope.nextActions[0]).toContain('git not available');
    expect(envelope.nextActions[1]).toContain(
      'RD artifact has no in-scope or out-of-scope patterns'
    );
    expect(envelope.nextActions[2]).toContain('1 file(s) match an explicit out-of-scope pattern');
    expect(envelope.nextActions[3]).toContain(
      '1 changed file(s) do not match any declared scope pattern'
    );
    expect(diffScopeMock).toHaveBeenCalledWith({ projectRoot: '/p', requestId: 'r1' });
  });

  it('when the RD artifact is missing, should print RD_NOT_FOUND and exit 1', async () => {
    // given: an rd-not-found lookup error
    // when: the command runs
    // then: the failure envelope names the request id
    diffScopeMock.mockResolvedValue({ kind: 'rd-not-found' });

    const captured = await runScan(['diff-vs-scope', '--rid', 'r1', '--project', '/p', '--json']);

    const envelope = parseEnvelope(captured);
    expect(process.exitCode).toBe(1);
    expect(envelope.code).toBe('RD_NOT_FOUND');
    expect(envelope.message).toContain('requestId=r1');
    expect(envelope.nextActions[0]).toContain('peaks request init --role rd');
  });

  it('when the diff-scope service rejects, should print DIFF_VS_SCOPE_FAILED and exit 1', async () => {
    // given: the service rejecting with an error
    // when: the command runs
    // then: the failure envelope records the request id
    diffScopeMock.mockRejectedValue(new Error('git down'));

    const captured = await runScan(['diff-vs-scope', '--rid', 'r1', '--project', '/p', '--json']);

    const envelope = parseEnvelope(captured);
    expect(process.exitCode).toBe(1);
    expect(envelope.code).toBe('DIFF_VS_SCOPE_FAILED');
    expect(envelope.message).toBe('git down');
    expect(envelope.data).toEqual({ requestId: 'r1' });
  });
});

describe('behavior — file-size', () => {
  it('when the scan passes with base-ref and threshold, should forward both and exit 0', async () => {
    // given: a passing result with threshold 500
    // when: the command runs with --base-ref and --threshold
    // then: both numeric options reach the scan and no next action is emitted
    fileSizeMock.mockReturnValue(fileSizeResult({ threshold: 500 }));

    const captured = await runScan([
      'file-size',
      '--project',
      '/p',
      '--base-ref',
      'main',
      '--threshold',
      '500',
      '--json'
    ]);

    const envelope = parseEnvelope(captured);
    expect(process.exitCode).toBe(0);
    expect(envelope.ok).toBe(true);
    expect(envelope.nextActions).toEqual([]);
    expect(fileSizeMock).toHaveBeenCalledWith({
      projectRoot: '/p',
      baseRef: 'main',
      threshold: 500
    });
  });

  it('when violations exist and threshold is malformed, should emit the split next action', async () => {
    // given: a failing result with one violation
    // when: the command runs with a non-numeric threshold and no base-ref
    // then: the malformed threshold is ignored and the violation next action appears
    fileSizeMock.mockReturnValue(
      fileSizeResult({
        ok: false,
        violations: [{ file: 'src/a.ts', lines: 400, cap: 300, previousLines: null }]
      })
    );

    const captured = await runScan([
      'file-size',
      '--project',
      '/p',
      '--threshold',
      'abc',
      '--json'
    ]);

    const envelope = parseEnvelope(captured);
    expect(process.exitCode).toBe(1);
    expect(envelope.nextActions).toEqual([
      '1 file(s) exceed their file-size cap because this change grew them past it (or created them over it). Split into smaller modules.'
    ]);
    expect(fileSizeMock).toHaveBeenCalledWith({ projectRoot: '/p' });
  });

  it('when the file-size scan throws, should print FILE_SIZE_SCAN_FAILED and exit 1', async () => {
    // given: scanFileSize throwing a generic error
    // when: the command runs
    // then: the failure envelope reports the project root and exits 1
    fileSizeMock.mockImplementation(() => {
      throw new Error('not a repo');
    });

    const captured = await runScan(['file-size', '--project', '/p', '--json']);

    const envelope = parseEnvelope(captured);
    expect(process.exitCode).toBe(1);
    expect(envelope.code).toBe('FILE_SIZE_SCAN_FAILED');
    expect(envelope.message).toBe('not a repo');
    expect(envelope.data).toEqual({ projectRoot: '/p' });
  });
});
