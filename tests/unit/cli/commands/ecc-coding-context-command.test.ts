// tests/unit/cli/commands/ecc-coding-context-command.test.ts
//
// `peaks ecc coding-context` through its registered commander command, with
// the `peaks-loop-mut` resolver mocked so option parsing, envelopes, warnings
// and error propagation are exercised without reading the installed ECC tree.
//
// Dimensions covered:
//   - behavior: option parsing, delegation, invalid flags, empty result
//   - render:   success data, warnings, next actions
//   - a11y:     human-readable failure stream and exit status

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';

declareDimensions(
  'tests/unit/cli/commands/ecc-coding-context-command.test.ts',
  ['behavior', 'render', 'a11y'],
  [
    {
      dim: 'integration',
      reason: 'the peaks-loop-mut resolver is mocked at the module boundary'
    }
  ]
);

const control = vi.hoisted(
  (): {
    calls: Array<Record<string, unknown>>;
    result: unknown;
    thrown: Error | null;
    makeSourceError: (failure: string, detail: string) => Error;
  } => ({
    calls: [],
    result: null,
    thrown: null,
    makeSourceError: () => new Error('unset')
  })
);

vi.mock('peaks-loop-mut', () => {
  class EccSourceError extends Error {
    readonly failure: string;
    constructor(failure: string, detail: string) {
      super(`ecc-universal: ${failure} — ${detail}`);
      this.name = 'EccSourceError';
      this.failure = failure;
    }
  }
  control.makeSourceError = (failure: string, detail: string) =>
    new EccSourceError(failure, detail);
  return {
    EccSourceError,
    resolveEccCodingContext: (input: Record<string, unknown>) => {
      control.calls.push(input);
      if (control.thrown !== null) throw control.thrown;
      return control.result;
    }
  };
});

import { registerEccCodingContextCommand } from '../../../../src/cli/commands/ecc-coding-context-command.js';

let savedExitCode: string | number | null | undefined;

function fixtureResult(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    languages: ['typescript'],
    frameworks: ['react'],
    rules: ['rules/common/coding-style.md', 'rules/typescript/coding-style.md'],
    agents: ['typescript-reviewer'],
    unavailableAgents: [],
    skills: [
      {
        name: 'react-patterns',
        path: 'skills/react-patterns/SKILL.md',
        heading: '# React Patterns'
      }
    ],
    block: '## ECC coding capabilities (auto-selected)\n',
    bytes: 45,
    truncated: false,
    ...overrides
  };
}

async function runCodingContext(args: readonly string[]): Promise<{
  envelope: Record<string, unknown>;
  stdout: string[];
  stderr: string[];
  exitCode: number;
}> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  registerEccCodingContextCommand(program.command('ecc'), io);
  await program.parseAsync(['ecc', 'coding-context', ...args], { from: 'user' });
  const stdout = captured.stdout;
  const last = stdout[stdout.length - 1] ?? '{}';
  return {
    envelope: JSON.parse(last) as Record<string, unknown>,
    stdout,
    stderr: captured.stderr,
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0
  };
}

beforeEach(() => {
  control.calls = [];
  control.result = fixtureResult();
  control.thrown = null;
  savedExitCode = process.exitCode;
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
});

describe('(behavior) option parsing and resolver delegation', () => {
  it('when --files is given, should pass the split non-empty file list', async () => {
    // given: a comma-separated file list with spaces and a trailing separator
    // when: ecc coding-context runs with --json
    // then: the resolver receives the trimmed file list and cwd as project root
    const { exitCode } = await runCodingContext(['--files', 'src/a.ts, src/App.tsx,', '--json']);
    expect(exitCode).toBe(0);
    expect(control.calls[0]).toEqual({
      files: ['src/a.ts', 'src/App.tsx'],
      projectRoot: process.cwd()
    });
  });

  it('when --languages is given, should pass the split language list', async () => {
    // given: a comma-separated language list
    // when: ecc coding-context runs with --json
    // then: the resolver receives the languages and no files key
    await runCodingContext(['--languages', 'typescript, python', '--json']);
    expect(control.calls[0]).toEqual({
      languages: ['typescript', 'python'],
      projectRoot: process.cwd()
    });
  });

  it('when --project and --max-bytes are given, should forward both values', async () => {
    // given: an explicit project root and byte budget
    // when: ecc coding-context runs with --json
    // then: the resolver receives the project root and parsed maxBytes
    await runCodingContext([
      '--files',
      'src/a.ts',
      '--project',
      '/tmp/proj',
      '--max-bytes',
      '1500',
      '--json'
    ]);
    expect(control.calls[0]).toMatchObject({ projectRoot: '/tmp/proj', maxBytes: 1500 });
  });

  it('when --max-bytes is not a positive integer, should fail INVALID_MAX_BYTES', async () => {
    // given: invalid budget tokens (zero, negative, non-numeric)
    // when: ecc coding-context runs with each token in turn
    // then: the envelope refuses before the resolver is called
    for (const token of ['0', '-5', 'abc']) {
      const { envelope, exitCode } = await runCodingContext([
        '--files',
        'src/a.ts',
        '--max-bytes',
        token,
        '--json'
      ]);
      expect(exitCode).toBe(1);
      expect(envelope).toMatchObject({ ok: false, code: 'INVALID_MAX_BYTES' });
    }
    expect(control.calls).toEqual([]);
  });

  it('when the resolver returns null, should fail ECC_CODING_CONTEXT_EMPTY', async () => {
    // given: an unrouted input whose resolver result is null
    // when: ecc coding-context runs with --json
    // then: the failure names the empty selection and suggests --files / --languages
    control.result = null;
    const { envelope, exitCode } = await runCodingContext(['--files', 'README.md', '--json']);
    expect(exitCode).toBe(1);
    expect(envelope).toMatchObject({ ok: false, code: 'ECC_CODING_CONTEXT_EMPTY' });
    const actions = (envelope['nextActions'] as string[]).join('\n');
    expect(actions).toContain('--files');
    expect(actions).toContain('--languages');
  });

  it('when the resolver throws EccSourceError, should fail ECC_PACKAGE_MISSING', async () => {
    // given: a resolver that cannot find the ecc-universal package
    // when: ecc coding-context runs with --json
    // then: the failure names the package problem and tells the user to reinstall peaks-loop
    control.thrown = control.makeSourceError('not-installed', 'cannot resolve package');
    const { envelope, exitCode } = await runCodingContext(['--files', 'src/a.ts', '--json']);
    expect(exitCode).toBe(1);
    expect(envelope).toMatchObject({
      ok: false,
      code: 'ECC_PACKAGE_MISSING',
      data: { source: 'not-installed' }
    });
    expect((envelope['nextActions'] as string[]).join('\n')).toContain('Reinstall peaks-loop');
  });

  it('when the resolver throws an unexpected error, should fail ECC_CODING_CONTEXT_FAILED', async () => {
    // given: a resolver that throws a plain Error
    // when: ecc coding-context runs with --json
    // then: the envelope surfaces the message under the fallback code
    control.thrown = new Error('disk boom');
    const { envelope, exitCode } = await runCodingContext(['--files', 'src/a.ts', '--json']);
    expect(exitCode).toBe(1);
    expect(envelope).toMatchObject({
      ok: false,
      code: 'ECC_CODING_CONTEXT_FAILED',
      message: 'disk boom'
    });
  });
});

describe('(render) success envelope, warnings and next actions', () => {
  it('when resolution succeeds, should publish the coding context fields', async () => {
    // given: a populated coding context result
    // when: ecc coding-context runs with --json
    // then: the success data carries languages through block and the public metadata
    const { envelope, exitCode } = await runCodingContext(['--files', 'src/a.ts', '--json']);
    expect(exitCode).toBe(0);
    expect(envelope).toMatchObject({
      ok: true,
      command: 'ecc.coding-context',
      warnings: [],
      data: {
        languages: ['typescript'],
        frameworks: ['react'],
        rules: ['rules/common/coding-style.md', 'rules/typescript/coding-style.md'],
        agents: ['typescript-reviewer'],
        skills: [
          {
            name: 'react-patterns',
            path: 'skills/react-patterns/SKILL.md',
            heading: '# React Patterns'
          }
        ],
        bytes: 45,
        truncated: false,
        block: '## ECC coding capabilities (auto-selected)\n'
      }
    });
    expect('unavailableAgents' in (envelope['data'] as Record<string, unknown>)).toBe(false);
    expect((envelope['nextActions'] as string[]).length).toBe(2);
  });

  it('when some agents are unavailable, should warn but still succeed', async () => {
    // given: a result whose language agents are missing from the ECC package
    // when: ecc coding-context runs with --json
    // then: the envelope stays ok and names the unavailable agent in warnings
    control.result = fixtureResult({ unavailableAgents: ['react-reviewer'] });
    const { envelope, exitCode } = await runCodingContext(['--files', 'src/a.ts', '--json']);
    expect(exitCode).toBe(0);
    expect(envelope).toMatchObject({ ok: true });
    expect((envelope['warnings'] as string[]).join('\n')).toContain('react-reviewer');
  });

  it('when the block is truncated, should mention the byte budget in next actions', async () => {
    // given: a truncated coding context result
    // when: ecc coding-context runs with --json
    // then: the first next action names --max-bytes
    control.result = fixtureResult({ truncated: true });
    const { envelope } = await runCodingContext(['--files', 'src/a.ts', '--json']);
    expect((envelope['nextActions'] as string[])[0]).toContain('--max-bytes');
  });
});

describe('(a11y) human-readable failure stream', () => {
  it('when the empty result fails without --json, should write code and actions to stderr', async () => {
    // given: a null resolver result and no --json flag
    // when: ecc coding-context runs in human mode
    // then: stdout stays empty and stderr names the refusal code and remedy
    control.result = null;
    const { stdout, stderr, exitCode } = await runCodingContext(['--files', 'README.md']);
    expect(exitCode).toBe(1);
    expect(stdout).toEqual([]);
    expect(stderr.join('\n')).toContain('ECC_CODING_CONTEXT_EMPTY:');
    expect(stderr.join('\n')).toContain('--files');
  });
});
