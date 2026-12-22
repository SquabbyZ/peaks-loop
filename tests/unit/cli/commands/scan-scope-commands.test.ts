// tests/unit/cli/commands/scan-scope-commands.test.ts
//
// The request-type-sanity and acceptance-coverage subcommands of `peaks scan`,
// driven through Commander against mocked scan services. Every next-action
// builder, lookup-failure envelope, `--base-ref` / `--session-id` forwarding
// path and process.exitCode branch is exercised here. The diff-scope and
// file-size siblings live in scan-scope-diff-filesize.test.ts.
//
// Dimensions covered: render, behavior, a11y, integration.

import { Command, InvalidArgumentError } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';
import { registerScanScopeCommands } from '../../../../src/cli/commands/scan-scope-commands.js';
import {
  checkTypeSanity,
  type TypeSanityReport
} from '../../../../src/services/scan/type-sanity-service.js';
import {
  getAcceptanceCoverage,
  type AcceptanceCoverageReport
} from '../../../../src/services/scan/acceptance-coverage-service.js';

declareDimensions('tests/unit/cli/commands/scan-scope-commands.test.ts', [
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

const typeSanityMock = vi.mocked(checkTypeSanity);
const coverageMock = vi.mocked(getAcceptanceCoverage);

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
  typeSanityMock.mockReset();
  coverageMock.mockReset();
  exitBefore = process.exitCode;
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = exitBefore;
});

function typeReport(overrides: Partial<TypeSanityReport> = {}): TypeSanityReport {
  return {
    declaredType: 'feature',
    gitAvailable: true,
    changedFiles: ['src/a.ts'],
    breakdown: [{ category: 'source', count: 1, examples: ['src/a.ts'] }],
    suggestedTypes: ['feature', 'bugfix', 'refactor'],
    consistent: true,
    rationale: 'ok',
    ...overrides
  };
}

function coverageReport(
  overrides: Partial<AcceptanceCoverageReport> = {}
): AcceptanceCoverageReport {
  const item = { id: 'A1', text: 'works', line: 3, source: 'section' as const };
  const testCase = { title: 'case', acceptanceIds: ['A1'], line: 1 };
  return {
    ok: true,
    prdPath: '/p/prd.md',
    testCasesPath: '/p/qa.md',
    acceptanceItems: [item],
    testCases: [testCase],
    coverage: [{ acceptanceId: 'A1', acceptanceText: 'works', testCases: ['case'] }],
    uncovered: [],
    unlinkedTestCases: [],
    invalidReferences: [],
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

describe('render — request-type-sanity envelopes', () => {
  it('when the diff is consistent, should print an ok envelope with no next actions', async () => {
    // given: a consistent report from the mocked service
    // when: the command runs with --json
    // then: exit stays zero and no baseRef is forwarded
    typeSanityMock.mockReturnValue(typeReport());

    const captured = await runScan([
      'request-type-sanity',
      '--project',
      '/p',
      '--type',
      'feature',
      '--json'
    ]);

    const envelope = parseEnvelope(captured);
    expect(process.exitCode).toBe(0);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('scan.request-type-sanity');
    expect(envelope.nextActions).toEqual([]);
    expect(typeSanityMock).toHaveBeenCalledWith({ projectRoot: '/p', declaredType: 'feature' });
  });

  it('when inconsistent and git unavailable, should exit 1 with all next actions', async () => {
    // given: an inconsistent report without git and a base ref
    // when: the command runs with --base-ref
    // then: three next actions are emitted and baseRef reaches the service
    typeSanityMock.mockReturnValue(
      typeReport({ consistent: false, gitAvailable: false, suggestedTypes: ['docs'] })
    );

    const captured = await runScan([
      'request-type-sanity',
      '--project',
      '/p',
      '--type',
      'feature',
      '--base-ref',
      'HEAD~1',
      '--json'
    ]);

    const envelope = parseEnvelope(captured);
    expect(process.exitCode).toBe(1);
    expect(envelope.nextActions).toEqual([
      'Re-classify the request — likely correct type: docs',
      'Or, if the declared type is correct, surface the mismatch reason to the user in the TXT handoff.',
      'git not available; manual cross-check required.'
    ]);
    expect(typeSanityMock).toHaveBeenCalledWith({
      projectRoot: '/p',
      declaredType: 'feature',
      baseRef: 'HEAD~1'
    });
  });

  it('when the service throws, should print a failure envelope and exit 1', async () => {
    // given: checkTypeSanity throwing a generic error
    // when: the command runs
    // then: the failure envelope names the command and data, exit is 1
    typeSanityMock.mockImplementation(() => {
      throw new Error('boom');
    });

    const captured = await runScan([
      'request-type-sanity',
      '--project',
      '/p',
      '--type',
      'feature',
      '--json'
    ]);

    const envelope = parseEnvelope(captured);
    expect(process.exitCode).toBe(1);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('REQUEST_TYPE_SANITY_FAILED');
    expect(envelope.message).toBe('boom');
    expect(envelope.data).toEqual({ projectRoot: '/p', type: 'feature' });
  });

  it('when the service throws InvalidArgumentError, should rethrow it', async () => {
    // given: checkTypeSanity throwing InvalidArgumentError
    // when: the command runs
    // then: the error escapes instead of being wrapped in a failure envelope
    typeSanityMock.mockImplementation(() => {
      throw new InvalidArgumentError('bad arg');
    });

    await expect(
      runScan(['request-type-sanity', '--project', '/p', '--type', 'feature'])
    ).rejects.toBeInstanceOf(InvalidArgumentError);
  });
});

describe('behavior — acceptance-coverage', () => {
  it('when coverage passes, should forward --session-id and exit 0', async () => {
    // given: an ok coverage report
    // when: the command runs with --session-id
    // then: the session id reaches the service and no next actions are emitted
    coverageMock.mockResolvedValue(coverageReport());

    const captured = await runScan([
      'acceptance-coverage',
      '--rid',
      'r1',
      '--project',
      '/p',
      '--session-id',
      's1',
      '--json'
    ]);

    const envelope = parseEnvelope(captured);
    expect(process.exitCode).toBe(0);
    expect(envelope.ok).toBe(true);
    expect(envelope.nextActions).toEqual([]);
    expect(coverageMock).toHaveBeenCalledWith({
      projectRoot: '/p',
      requestId: 'r1',
      sessionId: 's1'
    });
  });

  it('when coverage fails on every axis, should emit four next actions and exit 1', async () => {
    // given: a report with no items, uncovered items, invalid refs and unlinked cases
    // when: the command runs without --session-id
    // then: all four next actions appear and sessionId is omitted from the service call
    const uncovered = { id: 'A1', text: 'works', line: 3, source: 'section' as const };
    coverageMock.mockResolvedValue(
      coverageReport({
        ok: false,
        acceptanceItems: [],
        uncovered: [uncovered],
        invalidReferences: [{ testCaseTitle: 'case', reference: 'A9' }],
        unlinkedTestCases: [{ title: 'loose', acceptanceIds: [], line: 5 }]
      })
    );

    const captured = await runScan([
      'acceptance-coverage',
      '--rid',
      'r1',
      '--project',
      '/p',
      '--json'
    ]);

    const envelope = parseEnvelope(captured);
    expect(process.exitCode).toBe(1);
    expect(envelope.nextActions).toHaveLength(4);
    expect(envelope.nextActions[0]).toContain('PRD has no "## Acceptance criteria" bullets');
    expect(envelope.nextActions[1]).toContain('1 acceptance item(s) have no linked test case');
    expect(envelope.nextActions[2]).toContain('1 test case(s) reference an acceptance id');
    expect(envelope.nextActions[3]).toContain('1 test case(s) have no Acceptance: field');
    expect(coverageMock).toHaveBeenCalledWith({ projectRoot: '/p', requestId: 'r1' });
  });

  it('when the PRD is missing, should print PRD_NOT_FOUND and exit 1', async () => {
    // given: a prd-not-found lookup error
    // when: the command runs
    // then: the envelope carries the PRD next action
    coverageMock.mockResolvedValue({ kind: 'prd-not-found', message: 'no prd here' });

    const captured = await runScan([
      'acceptance-coverage',
      '--rid',
      'r1',
      '--project',
      '/p',
      '--json'
    ]);

    const envelope = parseEnvelope(captured);
    expect(process.exitCode).toBe(1);
    expect(envelope.code).toBe('PRD_NOT_FOUND');
    expect(envelope.message).toBe('no prd here');
    expect(envelope.nextActions[0]).toContain('Produce the PRD for this slice');
  });

  it('when test-cases are missing, should print TEST_CASES_NOT_FOUND and exit 1', async () => {
    // given: a test-cases-not-found lookup error
    // when: the command runs
    // then: the message names the expected path
    coverageMock.mockResolvedValue({ kind: 'test-cases-not-found', expectedPath: '/x/qa.md' });

    const captured = await runScan([
      'acceptance-coverage',
      '--rid',
      'r1',
      '--project',
      '/p',
      '--json'
    ]);

    const envelope = parseEnvelope(captured);
    expect(process.exitCode).toBe(1);
    expect(envelope.code).toBe('TEST_CASES_NOT_FOUND');
    expect(envelope.message).toBe('QA test-cases file not found at /x/qa.md');
    expect(envelope.nextActions[0]).toContain('Generate qa/test-cases/<rid>.md');
  });

  it('when the coverage service rejects, should print ACCEPTANCE_COVERAGE_FAILED and exit 1', async () => {
    // given: the service rejecting with an error
    // when: the command runs
    // then: the failure envelope records the request id
    coverageMock.mockRejectedValue(new Error('kaboom'));

    const captured = await runScan([
      'acceptance-coverage',
      '--rid',
      'r1',
      '--project',
      '/p',
      '--json'
    ]);

    const envelope = parseEnvelope(captured);
    expect(process.exitCode).toBe(1);
    expect(envelope.code).toBe('ACCEPTANCE_COVERAGE_FAILED');
    expect(envelope.message).toBe('kaboom');
    expect(envelope.data).toEqual({ requestId: 'r1' });
  });
});
