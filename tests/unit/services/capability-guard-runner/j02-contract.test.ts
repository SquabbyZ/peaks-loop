// tests/unit/services/capability-guard-runner/j02-contract.test.ts
//
// Coverage for the J02 RD state-machine contract with `execFileSync` mocked:
// CLI runner success and failure wrapping (string/Buffer/absent stdout and
// stderr), request-id derivation from init paths, skip-gate refusal and
// acceptance, state-walk failures, missing source files, artifact fallback,
// and temp-workspace cleanup on parse errors.
//
// Dimensions covered: behavior, integration, render, a11y.

import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { writeBaselineFile } from '../../../../src/services/capability-baseline/store.js';
import type {
  CapabilityBaselineFile,
  CapabilityBaselineRow
} from '../../../../src/services/capability-baseline/types.js';
import type {
  GuardContract,
  GuardContext
} from '../../../../src/services/capability-guard-runner/types.js';

const childMocks = vi.hoisted(() => ({
  execFileSync:
    vi.fn<
      (command: string, args: ReadonlyArray<string>, options: Record<string, unknown>) => string
    >()
}));

vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return { ...actual, execFileSync: childMocks.execFileSync };
});

import { runJ02Contract } from '../../../../src/services/capability-guard-runner/contracts/J02.js';

declareDimensions('tests/unit/services/capability-guard-runner/j02-contract.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const FALLBACK_ARTIFACT = 'tests/integration/job-e2e.test.ts';
const roots: string[] = [];

type CliOptionBag = {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  timeout?: number;
  encoding?: string;
  windowsHide?: boolean;
};

type CapturedCall = {
  command: string;
  bin: string;
  args: readonly string[];
  options: CliOptionBag;
};

type CliHandler = (args: readonly string[], options: CliOptionBag) => string;

let activeHandler: CliHandler = () => {
  throw new Error('no handler installed');
};
const calls: CapturedCall[] = [];

beforeEach(() => {
  calls.length = 0;
  childMocks.execFileSync.mockReset();
  childMocks.execFileSync.mockImplementation((command, argv, options) => {
    const call: CapturedCall = {
      command,
      bin: argv[0] ?? '',
      args: argv.slice(1),
      options: options as CliOptionBag
    };
    calls.push(call);
    return activeHandler(call.args, call.options);
  });
});

afterEach(() => {
  childMocks.execFileSync.mockReset();
  for (const root of roots.splice(0)) {
    try {
      rmSync(root, { recursive: true, force: true });
    } catch {
      // Windows open-handle race; the temp dir is reapable either way.
    }
  }
});

function writeFile(root: string, rel: string, content: string): void {
  const abs = join(root, rel);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content, 'utf8');
}

function makeContext(
  sourceFiles: ReadonlyArray<string>,
  existing: ReadonlyArray<string> = sourceFiles
): GuardContext {
  const root = mkdtempSync(join(tmpdir(), 'peaks-j02-unit-'));
  roots.push(root);
  for (const rel of existing) writeFile(root, rel, 'export const present = true;\n');
  const row: CapabilityBaselineRow = {
    journeyId: 'J02',
    intent: 'every hard gate is enforced and the state machine reaches handed-off',
    observable: { inputs: [], outputs: [], errors: [] },
    invariants: [],
    forbiddenChanges: [],
    sourceFiles
  };
  const file: CapabilityBaselineFile = {
    schemaVersion: '2026-08-03',
    version: 'test',
    signedBy: 'SquabbyZ',
    signedAt: '2026-12-22T00:00:00.000Z',
    rows: [row]
  };
  writeBaselineFile({ projectRoot: root, file });
  const contract: GuardContract = {
    journeyId: 'J02',
    kind: 'workflow-trace',
    source: { baselineRow: 'J02', invariant: 'hard gates are enforced' },
    execute: runJ02Contract,
    evidence: { kind: 'workflow-trace', artifact: 'tests/integration/capability-guard/J02.test.ts' }
  };
  return {
    projectRoot: root,
    sessionId: 'guard-session-1',
    contract,
    baselineInvariant: 'hard gates are enforced'
  };
}

function stateOf(args: readonly string[]): string | undefined {
  const idx = args.indexOf('--state');
  return idx === -1 ? undefined : args[idx + 1];
}

interface HappyOptions {
  readonly initPath?: string;
  readonly skipError?: Error;
  readonly walkError?: Error;
  readonly acceptSkip?: boolean;
}

function happyHandler(options: HappyOptions = {}): CliHandler {
  return (args) => {
    if (args[0] === 'workspace') {
      return JSON.stringify({ data: { sessionId: 'sess-42' } });
    }
    if (args[0] === 'request' && args[1] === 'init') {
      return JSON.stringify({
        data: { path: options.initPath ?? 'requests/001-2026-08-03-j02-fixture.md' }
      });
    }
    if (args[0] === 'request' && args[1] === 'transition') {
      const allow = args.includes('--allow-incomplete');
      if (!allow && options.acceptSkip !== true) {
        throw options.skipError ?? new Error('gate refused');
      }
      if (allow && options.walkError !== undefined) throw options.walkError;
      return JSON.stringify({ data: { state: stateOf(args) ?? '' } });
    }
    throw new Error(`unexpected CLI args: ${args.join(' ')}`);
  };
}

describe('integration — CLI invocation contract', () => {
  it('when the CLI behaves and all sources exist, should pass and use sourceFiles[3]', async () => {
    // given: a project with five present baseline source files and a happy CLI mock
    // when: the J02 contract runs
    // then: it passes, invokes seven commands and cleans the temp workspace
    const ctx = makeContext(['src/a.ts', 'src/b.ts', 'src/c.ts', 'src/d.ts', 'src/e.ts']);
    activeHandler = happyHandler();

    const result = await runJ02Contract(ctx);

    expect(result).toEqual({
      journeyId: 'J02',
      contract: 'workflow-trace',
      status: 'pass',
      artifactPath: 'src/d.ts'
    });
    expect(calls).toHaveLength(7);
    const tmp = calls[0]?.options.cwd ?? '';
    expect(calls[0]?.command).toBe('node');
    expect(calls[0]?.bin).toBe(resolve(ctx.projectRoot, 'bin', 'peaks.js'));
    expect(calls[0]?.args).toEqual(['workspace', 'init', '--project', tmp, '--json']);
    expect(calls[1]?.args).toEqual([
      'request',
      'init',
      '--role',
      'rd',
      '--id',
      '2026-08-03-j02-fixture',
      '--project',
      tmp,
      '--session-id',
      'sess-42',
      '--apply',
      '--json'
    ]);
    const skipCall = calls[2]?.args ?? [];
    expect(skipCall).toContain('handed-off');
    expect(skipCall).not.toContain('--allow-incomplete');
    expect(calls[3]?.args).toContain('--allow-incomplete');
    expect(calls[6]?.args).toContain('--allow-incomplete');
    expect(calls[2]?.args).toContain('J02 contract fixture');
    expect(calls[2]?.args).toContain('sess-42');
    expect(calls[0]?.options.timeout).toBe(60_000);
    expect(calls[0]?.options.windowsHide).toBe(true);
    expect(calls[0]?.options.encoding).toBe('utf8');
    expect(calls[0]?.options.env?.PEAKS_CALLER_ID).toBe('guard-J02-guard-session-1');
    expect(existsSync(tmp)).toBe(false);
  });

  it('when the init path ends in uppercase .MD on a backslash path, should strip the suffix', async () => {
    // given: request init reports a Windows path with an uppercase extension
    // when: the J02 contract runs
    // then: transition commands receive the basename without the extension
    const ctx = makeContext(['src/a.ts']);
    activeHandler = happyHandler({
      initPath: 'C:\\tmp\\requests\\004-2026-08-03-j02-fixture.MD'
    });

    const result = await runJ02Contract(ctx);

    expect(result.status).toBe('pass');
    expect(calls[2]?.args[2]).toBe('004-2026-08-03-j02-fixture');
    expect(calls[3]?.args[2]).toBe('004-2026-08-03-j02-fixture');
  });

  it('when the init path has no markdown extension, should keep the basename verbatim', async () => {
    // given: request init reports a path without an extension
    // when: the J02 contract runs
    // then: the transition requestId is the unchanged basename
    const ctx = makeContext(['src/a.ts']);
    activeHandler = happyHandler({ initPath: 'requests/001-raw-id' });

    const result = await runJ02Contract(ctx);

    expect(result.status).toBe('pass');
    expect(calls[2]?.args[2]).toBe('001-raw-id');
  });

  it('when workspace init emits malformed JSON, should reject and clean the temp workspace', async () => {
    // given: a CLI mock returning invalid JSON for workspace init
    // when: the J02 contract runs
    // then: parsing rejects while the temp workspace directory is removed
    const ctx = makeContext(['src/a.ts']);
    let tmpSeen = '';
    activeHandler = (args, options) => {
      if (args[0] === 'workspace') {
        tmpSeen = options.cwd ?? '';
        return '{not json';
      }
      throw new Error('unexpected call');
    };

    await expect(runJ02Contract(ctx)).rejects.toThrow();

    expect(tmpSeen).not.toBe('');
    expect(existsSync(tmpSeen)).toBe(false);
  });
});

describe('behavior — probe failures and state-walk errors', () => {
  it('when the skip transition is accepted, should fail the gate-skip probe', async () => {
    // given: a CLI mock that accepts handed-off without --allow-incomplete
    // when: the J02 contract runs
    // then: it fails naming the accepted skip and falls back to the canonical artifact
    const ctx = makeContext(['src/only.ts']);
    activeHandler = happyHandler({ acceptSkip: true });

    const result = await runJ02Contract(ctx);

    expect(result.status).toBe('fail');
    expect(result.artifactPath).toBe(FALLBACK_ARTIFACT);
    expect(result.diff?.after).toBe(
      'an incomplete jump to handed-off is refused (transition was accepted)'
    );
  });

  it('when the state walk throws a long message, should fail with a truncated error state', async () => {
    // given: valid transitions throw after the skip is refused
    // when: the J02 contract runs
    // then: the state probe reports the first 160 characters of the error
    const ctx = makeContext(['src/a.ts']);
    activeHandler = happyHandler({ walkError: new Error('w'.repeat(200)) });

    const result = await runJ02Contract(ctx);

    expect(result.status).toBe('fail');
    expect(result.artifactPath).toBe(FALLBACK_ARTIFACT);
    expect(result.diff?.after).toBe(
      `the RD state machine reaches handed-off (saw error: ${'w'.repeat(160)})`
    );
  });

  it('when a baseline source file is missing, should fail the missing-source probe', async () => {
    // given: a baseline row naming one present and one absent source file
    // when: the J02 contract runs
    // then: the missing-source probe fails and the artifact falls back
    const ctx = makeContext(['src/a.ts', 'src/gone.ts'], ['src/a.ts']);
    activeHandler = happyHandler();

    const result = await runJ02Contract(ctx);

    expect(result.status).toBe('fail');
    expect(result.artifactPath).toBe(FALLBACK_ARTIFACT);
    expect(result.diff?.after).toBe('baseline sourceFiles present (2)');
  });

  it('when a child exits with string stderr and stdout, should wrap both in the error', async () => {
    // given: a state-walk transition throwing an Error carrying string streams
    // when: the J02 contract runs
    // then: the state probe reports the wrapped stderr and stdout
    const ctx = makeContext(['src/a.ts']);
    const error = Object.assign(new Error('boom-string'), {
      stderr: 'raw-stderr',
      stdout: 'short-out'
    });
    activeHandler = happyHandler({ walkError: error });

    const result = await runJ02Contract(ctx);

    expect(result.status).toBe('fail');
    expect(result.diff?.after).toBe(
      'the RD state machine reaches handed-off (saw error: boom-string | stderr=raw-stderr | stdout=short-out)'
    );
  });

  it('when a child exits with Buffer streams and long stdout, should decode and truncate them', async () => {
    // given: a state-walk transition throwing Buffer stderr and 2000-byte stdout
    // when: the J02 contract runs
    // then: the wrapped message decodes the stderr and slices stdout to 160 chars
    const ctx = makeContext(['src/a.ts']);
    const error = Object.assign(new Error('boom-buffer'), {
      stderr: Buffer.from('buffer-stderr', 'utf8'),
      stdout: Buffer.from('A'.repeat(2000), 'utf8')
    });
    activeHandler = happyHandler({ walkError: error });

    const result = await runJ02Contract(ctx);

    expect(result.status).toBe('fail');
    const after = result.diff?.after ?? '';
    expect(after).toContain('(saw error: boom-buffer | stderr=buffer-stderr | stdout=AAAA');
    const reported = after.slice(after.indexOf('(saw error: ') + '(saw error: '.length, -1);
    expect(reported).toHaveLength(160);
    expect(reported.endsWith('AAAA')).toBe(true);
  });

  it('when a child exits with no stdout or stderr fields, should use empty stream text', async () => {
    // given: a state-walk transition throwing a plain Error without stream fields
    // when: the J02 contract runs
    // then: the wrapped message reports empty stderr and stdout placeholders
    const ctx = makeContext(['src/a.ts']);
    activeHandler = happyHandler({ walkError: new Error('boom-none') });

    const result = await runJ02Contract(ctx);

    expect(result.status).toBe('fail');
    expect(result.diff?.after).toBe(
      'the RD state machine reaches handed-off (saw error: boom-none | stderr= | stdout=)'
    );
  });
});

describe('behavior — baseline lookup failures', () => {
  it('when the baseline file is absent, should reject naming the unreadable baseline', async () => {
    // given: a project whose openspec baseline directory was removed
    // when: the J02 contract runs
    // then: it rejects before spawning any CLI child
    const ctx = makeContext(['src/a.ts']);
    rmSync(join(ctx.projectRoot, 'openspec'), { recursive: true, force: true });

    await expect(runJ02Contract(ctx)).rejects.toThrow('baseline unreadable');
    expect(calls).toHaveLength(0);
  });

  it('when the baseline has no J02 row, should reject naming the missing row', async () => {
    // given: a baseline file containing only a J01 row
    // when: the J02 contract runs
    // then: it rejects with the missing-row message
    const ctx = makeContext(['src/a.ts']);
    const row: CapabilityBaselineRow = {
      journeyId: 'J01',
      intent: 'unused',
      observable: { inputs: [], outputs: [], errors: [] },
      invariants: [],
      forbiddenChanges: [],
      sourceFiles: ['src/a.ts']
    };
    writeBaselineFile({
      projectRoot: ctx.projectRoot,
      file: {
        schemaVersion: '2026-08-03',
        version: 'test',
        signedBy: 'SquabbyZ',
        signedAt: '2026-12-22T00:00:00.000Z',
        rows: [row]
      }
    });

    await expect(runJ02Contract(ctx)).rejects.toThrow(
      'baseline row J02 is not in the frozen baseline'
    );
  });
});

describe('render — guard result envelope shapes', () => {
  it('when the contract fails, should include a three-field diff', async () => {
    // given: a failing project where the skip is accepted
    // when: the J02 contract returns a failure
    // then: diff carries before, after and reason strings
    const ctx = makeContext(['src/a.ts']);
    activeHandler = happyHandler({ acceptSkip: true });

    const result = await runJ02Contract(ctx);

    expect(result.status).toBe('fail');
    expect(Object.keys(result.diff ?? {}).sort()).toEqual(['after', 'before', 'reason']);
    expect(typeof result.diff?.before).toBe('string');
  });
});

describe('a11y — failure explanation text', () => {
  it('when the contract fails, should name the hard-gate invariant and broken promise', async () => {
    // given: a project where the skip is accepted
    // when: the J02 contract fails
    // then: the diff carries the human-readable invariant and reason
    const ctx = makeContext(['src/a.ts']);
    activeHandler = happyHandler({ acceptSkip: true });

    const result = await runJ02Contract(ctx);

    expect(result.diff?.before).toBe(
      'every hard gate is enforced and the RD state machine still reaches handed-off'
    );
    expect(result.diff?.reason).toBe(
      'J02 invariant broken: the RD state machine or its hard-gate enforcement changed'
    );
  });
});
