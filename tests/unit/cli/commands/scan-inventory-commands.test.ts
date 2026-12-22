// tests/unit/cli/commands/scan-inventory-commands.test.ts
//
// `peaks scan libraries` and `peaks scan api-surface` through the registered
// Commander commands. Service boundaries are mocked so every freshness,
// empty-report, truncation, format and failure branch is reachable without
// touching the real repository.
//
// Dimensions covered: behavior, render, integration, a11y.

import { Command } from 'commander';
import { InvalidArgumentError } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';

const control = vi.hoisted(() => ({
  scanLibraries: vi.fn(),
  freshness: vi.fn(),
  scanApiSurface: vi.fn(),
  formatMarkdown: vi.fn()
}));

vi.mock('../../../../src/services/scan/libraries-service.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/scan/libraries-service.js')>();
  return {
    ...actual,
    scanLibraries: (...args: unknown[]) => control.scanLibraries(...args)
  };
});

vi.mock(
  '../../../../src/services/prd/library-breaking-changes-freshness.js',
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import('../../../../src/services/prd/library-breaking-changes-freshness.js')
      >();
    return {
      ...actual,
      readLibraryBreakingChangesFreshness: (...args: unknown[]) => control.freshness(...args)
    };
  }
);

vi.mock('../../../../src/services/scan/api-surface-service.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/scan/api-surface-service.js')>();
  return {
    ...actual,
    scanApiSurface: (...args: unknown[]) => control.scanApiSurface(...args),
    formatApiSurfaceMarkdown: (...args: unknown[]) => control.formatMarkdown(...args)
  };
});

import { registerScanInventoryCommands } from '../../../../src/cli/commands/scan-inventory-commands.js';

declareDimensions('tests/unit/cli/commands/scan-inventory-commands.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

type Envelope = {
  ok: boolean;
  command: string;
  code?: string;
  message?: string;
  data?: unknown;
  warnings: string[];
  nextActions: string[];
};

function libraryReport(libraries: unknown[]): Record<string, unknown> {
  return {
    projectRoot: '/tmp/project',
    libraries,
    totalCount: libraries.length,
    byScope: {
      dependencies: libraries.length,
      devDependencies: 0,
      peerDependencies: 0,
      optionalDependencies: 0
    },
    workspaces: [],
    scannedAt: '2026-01-01T00:00:00.000Z',
    warnings: []
  };
}

function freshness(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    available: true,
    lastUpdated: '2026-01-01',
    ageInDays: 1,
    thresholdDays: 180,
    stale: false,
    code: null,
    warning: null,
    path: null,
    ...overrides
  };
}

function apiReport(counts: { cli: number; service: number; type: number; constant: number }) {
  return {
    projectRoot: '/tmp/project',
    scannedAt: '2026-01-01T00:00:00.000Z',
    counts,
    cli: [],
    service: [],
    type: [],
    constant: [],
    warnings: []
  };
}

async function runScan(
  args: readonly string[]
): Promise<{ captured: CapturedIo; exitCode: number }> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  const scan = program.command('scan');
  registerScanInventoryCommands(scan, io);
  await program.parseAsync(['node', 'peaks', 'scan', ...args], { from: 'node' });
  return {
    captured,
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0
  };
}

function envelopeOf(captured: CapturedIo): Envelope {
  return JSON.parse(captured.stdout.join('\n')) as Envelope;
}

function spyStd(): { out: string[]; err: string[] } {
  const out: string[] = [];
  const err: string[] = [];
  vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: unknown) => {
    out.push(String(chunk));
    return true;
  }) as never);
  vi.spyOn(process.stderr, 'write').mockImplementation(((chunk: unknown) => {
    err.push(String(chunk));
    return true;
  }) as never);
  return { out, err };
}

let savedExitCode: typeof process.exitCode;

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  control.scanLibraries.mockReset();
  control.freshness.mockReset();
  control.scanApiSurface.mockReset();
  control.formatMarkdown.mockReset();
});

afterEach(() => {
  process.exitCode = savedExitCode;
  vi.restoreAllMocks();
});

describe('(behavior) scan libraries', () => {
  it('when libraries exist and the table is fresh, should report them with the paste next actions', async () => {
    // given: a library report with one entry and a fresh breaking-changes table
    // when: scan libraries runs with --json
    // then: the ok envelope carries the report and the paste guidance
    control.scanLibraries.mockResolvedValue(libraryReport([{ name: 'react' }]));
    control.freshness.mockReturnValue(freshness());

    const { captured, exitCode } = await runScan([
      'libraries',
      '--project',
      '/tmp/project',
      '--json'
    ]);

    expect(exitCode).toBe(0);
    expect(control.scanLibraries).toHaveBeenCalledWith({ projectRoot: '/tmp/project' });
    expect(control.freshness).toHaveBeenCalledWith('/tmp/project');
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('scan.libraries');
    expect(envelope.warnings).toEqual([]);
    expect(envelope.nextActions).toHaveLength(2);
    expect(envelope.data).toMatchObject({ totalCount: 1 });
  });

  it('when the table is stale and no libraries are found, should warn and suggest the re-search', async () => {
    // given: an empty report and a stale freshness warning
    // when: scan libraries runs in human format
    // then: the warning and both next actions are printed
    control.scanLibraries.mockResolvedValue(libraryReport([]));
    control.freshness.mockReturnValue(
      freshness({ stale: true, warning: 'table is stale', code: 'LIBRARY_BREAKING_CHANGES_STALE' })
    );

    const { captured, exitCode } = await runScan(['libraries', '--project', '/tmp/project']);

    expect(exitCode).toBe(0);
    expect(captured.stderr.join('\n')).toContain('warning: table is stale');
    const actions = captured.stdout.join('\n');
    expect(actions).toContain('Re-run the library-version search');
    expect(actions).toContain('No dependencies found');
    expect(actions).not.toContain('## Library versions');
  });

  it('when the scan throws, should emit SCAN_LIBRARIES_FAILED and set the exit code', async () => {
    // given: the library scanner rejecting
    // when: scan libraries runs with --json
    // then: the failure envelope is printed and the process exits non-zero
    control.scanLibraries.mockRejectedValue(new Error('cannot read project'));

    const { captured, exitCode } = await runScan([
      'libraries',
      '--project',
      '/tmp/project',
      '--json'
    ]);

    expect(exitCode).toBe(1);
    const envelope = envelopeOf(captured);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'scan.libraries',
      code: 'SCAN_LIBRARIES_FAILED',
      message: 'cannot read project',
      data: { projectRoot: '/tmp/project' },
      nextActions: ['Verify the project path exists and is readable']
    });
    expect(control.freshness).not.toHaveBeenCalled();
  });
});

describe('(render) scan api-surface output formats', () => {
  it('when markdown has entries and a cap, should render truncated markdown with next actions', async () => {
    // given: a report with CLI entries, include-dirs and max-per-kind
    // when: scan api-surface runs in markdown mode
    // then: the formatter receives the cap + counts and stdout carries the markdown
    const report = apiReport({ cli: 4, service: 1, type: 0, constant: 0 });
    control.scanApiSurface.mockResolvedValue(report);
    control.formatMarkdown.mockReturnValue('# API surface');
    const std = spyStd();

    const { exitCode } = await runScan([
      'api-surface',
      '--project',
      '/tmp/project',
      '--include-dirs',
      'src/cli',
      '--max-per-kind',
      '2'
    ]);

    expect(exitCode).toBe(0);
    expect(control.scanApiSurface).toHaveBeenCalledWith({
      projectRoot: '/tmp/project',
      includeDirs: 'src/cli',
      maxPerKind: 2
    });
    expect(control.formatMarkdown).toHaveBeenCalledWith(report, {
      maxPerKind: 2,
      truncatedCounts: { cli: 4, service: 1, type: 0, constant: 0 }
    });
    expect(std.out.join('')).toBe('# API surface\n');
    expect(std.err.join('')).toContain('Paste the `--format md` output');
  });

  it('when format is json with --json, should emit the ok envelope without include or cap overrides', async () => {
    // given: a report with only service exports and --format json --json
    // when: scan api-surface runs
    // then: the service receives only the project root and the envelope carries the report
    const report = apiReport({ cli: 0, service: 2, type: 0, constant: 0 });
    control.scanApiSurface.mockResolvedValue(report);

    const { captured, exitCode } = await runScan([
      'api-surface',
      '--project',
      '/tmp/project',
      '--format',
      'json',
      '--json'
    ]);

    expect(exitCode).toBe(0);
    expect(control.scanApiSurface).toHaveBeenCalledWith({ projectRoot: '/tmp/project' });
    expect(control.formatMarkdown).not.toHaveBeenCalled();
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('scan.api-surface');
    expect(envelope.data).toEqual(report);
    expect(envelope.nextActions).toHaveLength(2);
  });

  it('when the report has no CLI or service entries, should recommend checking include-dirs', async () => {
    // given: an empty api-surface report with counts all zero
    // when: scan api-surface runs in markdown mode
    // then: the single next action names --include-dirs
    const report = apiReport({ cli: 0, service: 0, type: 0, constant: 0 });
    control.scanApiSurface.mockResolvedValue(report);
    control.formatMarkdown.mockReturnValue('empty report');
    const std = spyStd();

    const { exitCode } = await runScan(['api-surface', '--project', '/tmp/project']);

    expect(exitCode).toBe(0);
    expect(control.formatMarkdown).toHaveBeenCalledWith(report, {});
    expect(std.out.join('')).toBe('empty report\n');
    expect(std.err.join('')).toContain('verify --include-dirs points at the right paths');
  });

  it('when format is json without --json, should write the bare report JSON', async () => {
    // given: an api-surface report and --format json without --json
    // when: scan api-surface runs
    // then: the raw report is written and the envelope is not used
    const report = apiReport({ cli: 1, service: 0, type: 0, constant: 0 });
    control.scanApiSurface.mockResolvedValue(report);
    const std = spyStd();

    const { exitCode } = await runScan([
      'api-surface',
      '--project',
      '/tmp/project',
      '--format',
      'json'
    ]);

    expect(exitCode).toBe(0);
    expect(JSON.parse(std.out.join(''))).toEqual(report);
  });
});

describe('(integration) scan api-surface failures', () => {
  it('when the api-surface scan throws, should emit SCAN_API_SURFACE_FAILED', async () => {
    // given: the api-surface scanner rejecting with a plain Error
    // when: scan api-surface runs with --json
    // then: the failure envelope is printed and exit code is 1
    control.scanApiSurface.mockRejectedValue(new Error('scan boom'));

    const { captured, exitCode } = await runScan([
      'api-surface',
      '--project',
      '/tmp/project',
      '--json'
    ]);

    expect(exitCode).toBe(1);
    expect(envelopeOf(captured)).toMatchObject({
      ok: false,
      command: 'scan.api-surface',
      code: 'SCAN_API_SURFACE_FAILED',
      message: 'scan boom',
      data: { projectRoot: '/tmp/project' },
      nextActions: ['Verify the project path exists and is readable']
    });
  });

  it('when the scanner rejects with InvalidArgumentError, should rethrow it', async () => {
    // given: the scanner rejecting with a Commander InvalidArgumentError
    // when: scan api-surface runs
    // then: the error escapes the action and no failure envelope is printed
    control.scanApiSurface.mockRejectedValue(new InvalidArgumentError('bad option'));

    await expect(runScan(['api-surface', '--project', '/tmp/project', '--json'])).rejects.toThrow(
      'bad option'
    );
    expect(process.exitCode).toBe(0);
  });
});

describe('(a11y) option validation', () => {
  it('when --format is invalid, should refuse the option before the action runs', async () => {
    // given: an unsupported --format value
    // when: scan api-surface parses arguments
    // then: the parser throws and the scanner is never called
    await expect(
      runScan(['api-surface', '--project', '/tmp/project', '--format', 'xml'])
    ).rejects.toThrow(/must be md or json/);
    expect(control.scanApiSurface).not.toHaveBeenCalled();
  });
});
