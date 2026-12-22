// tests/unit/cli/commands/ecc-commands.test.ts
//
// `peaks ecc install|status|ls|show` through the registered Commander tree.
// The `peaks-loop-mut` package is mocked so the CLI's envelope, section,
// line-cap and error branches are exercised without touching ~/.peaks.
//
// Dimensions covered: behavior, render, integration, a11y.

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';

const control = vi.hoisted(() => ({
  installResult: { materialized: ['alpha'], targetDir: '/tmp/ecc', packageVersion: '2.2.3' },
  installError: null as unknown,
  manifest: null as Record<string, unknown> | null,
  agents: [] as Array<{ name: string; description: string }>,
  bodies: {} as Record<string, string>,
  makeSourceError: ((_failure: string, _detail: string) => new Error('unset')) as (
    failure: string,
    detail: string
  ) => Error
}));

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
    installEccAgents: () => {
      if (control.installError !== null) throw control.installError;
      return control.installResult;
    },
    readEccMaterializeManifest: () => control.manifest,
    listEccAgents: () => control.agents,
    readMaterializedAgent: (name: string) => {
      const body = control.bodies[name];
      return body === undefined ? null : body;
    }
  };
});

import { registerEccCommands } from '../../../../src/cli/commands/ecc-commands.js';

declareDimensions('tests/unit/cli/commands/ecc-commands.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

let savedExitCode: string | number | null | undefined;

beforeEach(() => {
  control.installResult = {
    materialized: ['alpha'],
    targetDir: '/tmp/ecc',
    packageVersion: '2.2.3'
  };
  control.installError = null;
  control.manifest = null;
  control.agents = [];
  control.bodies = {};
  savedExitCode = process.exitCode;
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
});

async function runEcc(
  args: readonly string[]
): Promise<{ stdout: string[]; stderr: string[]; exitCode: number }> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  registerEccCommands(program, io);
  await program.parseAsync(['ecc', ...args], { from: 'user' });
  return {
    stdout: captured.stdout,
    stderr: captured.stderr,
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0
  };
}

function envelopeOf(stdout: string[]): Record<string, unknown> {
  const last = stdout[stdout.length - 1] ?? '{}';
  return JSON.parse(last) as Record<string, unknown>;
}

describe('(behavior) install and status', () => {
  it('when install succeeds in JSON mode, should emit data with guidance actions', async () => {
    // given: a successful materialization result
    // when: ecc install runs with --json
    // then: the envelope is ok with the result and four next actions, exit 0
    const { stdout, exitCode } = await runEcc(['install', '--json']);
    const env = envelopeOf(stdout);
    expect(exitCode).toBe(0);
    expect(env).toMatchObject({
      ok: true,
      command: 'ecc.install',
      data: { materialized: ['alpha'], targetDir: '/tmp/ecc', packageVersion: '2.2.3' }
    });
    expect((env['nextActions'] as string[]).length).toBe(4);
  });

  it('when install succeeds in human mode, should print data and next action lines', async () => {
    // given: a successful materialization result
    // when: ecc install runs without --json
    // then: stdout carries the data JSON plus next-prefixed guidance
    const { stdout, exitCode } = await runEcc(['install']);
    const text = stdout.join('\n');
    expect(exitCode).toBe(0);
    expect(text).toContain('"packageVersion": "2.2.3"');
    expect(text).toContain('next: Materialized 1 ECC agent(s)');
    expect(text).toContain('next: Consume one agent with: peaks ecc show <name>');
  });

  it('when install hits a missing package, should emit ECC_PACKAGE_MISSING and exit 1', async () => {
    // given: installEccAgents throws an EccSourceError
    // when: ecc install runs with --json
    // then: the envelope names ECC_PACKAGE_MISSING with the failure source
    control.installError = control.makeSourceError('not-installed', 'cannot resolve package');
    const { stdout, exitCode } = await runEcc(['install', '--json']);
    const env = envelopeOf(stdout);
    expect(exitCode).toBe(1);
    expect(env).toMatchObject({
      ok: false,
      code: 'ECC_PACKAGE_MISSING',
      data: { source: 'not-installed' }
    });
    expect((env['nextActions'] as string[]).length).toBe(3);
  });

  it('when install hits an unknown error, should emit ECC_INSTALL_FAILED and exit 1', async () => {
    // given: installEccAgents throws a plain Error
    // when: ecc install runs with --json
    // then: the envelope names ECC_INSTALL_FAILED with source copy-failed
    control.installError = new Error('disk full');
    const { stdout, exitCode } = await runEcc(['install', '--json']);
    const env = envelopeOf(stdout);
    expect(exitCode).toBe(1);
    expect(env).toMatchObject({
      ok: false,
      code: 'ECC_INSTALL_FAILED',
      message: 'disk full',
      data: { source: 'copy-failed' }
    });
    expect((env['nextActions'] as string[]).length).toBe(1);
  });

  it('when status finds no manifest, should emit NOT_INSTALLED and exit 1', async () => {
    // given: readEccMaterializeManifest returns null
    // when: ecc status runs with --json
    // then: the envelope reports installed false and exit is 1
    const { stdout, exitCode } = await runEcc(['status', '--json']);
    const env = envelopeOf(stdout);
    expect(exitCode).toBe(1);
    expect(env).toMatchObject({
      ok: false,
      code: 'NOT_INSTALLED',
      data: { installed: false }
    });
  });

  it('when status finds a manifest, should return it with three next actions', async () => {
    // given: a materialize manifest with version, package version and agents
    // when: ecc status runs without --json
    // then: stdout shows the manifest data and next guidance lines, exit 0
    control.manifest = {
      version: '2',
      packageVersion: '2.2.3',
      materializedAt: '2026-12-22T00:00:00.000Z',
      agents: ['alpha']
    };
    const { stdout, exitCode } = await runEcc(['status']);
    const text = stdout.join('\n');
    expect(exitCode).toBe(0);
    expect(text).toContain('"packageVersion": "2.2.3"');
    expect(text).toContain('next: Materialized from ecc-universal@2.2.3.');
    expect(text).toContain('next: Print one agent with: peaks ecc show <name>');
  });

  it('when ls lists agents, should emit the roster envelope', async () => {
    // given: two materialized agents
    // when: ecc ls runs with --json
    // then: the envelope carries both agents and the show hint
    control.agents = [
      { name: 'alpha', description: 'first' },
      { name: 'beta', description: 'second' }
    ];
    const { stdout, exitCode } = await runEcc(['ls', '--json']);
    const env = envelopeOf(stdout);
    expect(exitCode).toBe(0);
    expect(env).toMatchObject({
      ok: true,
      command: 'ecc.ls',
      data: { agents: control.agents }
    });
    expect(env['nextActions']).toEqual(['Print one with: `peaks ecc show <name>`']);
  });
});

describe('(render) show body extraction and line caps', () => {
  it('when show receives an invalid agent name, should emit INVALID_NAME and exit 1', async () => {
    // given: an uppercase agent name that violates the allowlist
    // when: ecc show runs with --json
    // then: the envelope names INVALID_NAME and carries the supplied name
    const { stdout, exitCode } = await runEcc(['show', 'Bad_Name', '--json']);
    const env = envelopeOf(stdout);
    expect(exitCode).toBe(1);
    expect(env).toMatchObject({ ok: false, code: 'INVALID_NAME', data: { name: 'Bad_Name' } });
  });

  it('when show targets an unmaterialized agent, should emit NOT_FOUND and exit 1', async () => {
    // given: no body registered for the valid name gamma
    // when: ecc show gamma runs with --json
    // then: the envelope names NOT_FOUND and exit is 1
    const { stdout, exitCode } = await runEcc(['show', 'gamma', '--json']);
    const env = envelopeOf(stdout);
    expect(exitCode).toBe(1);
    expect(env).toMatchObject({ ok: false, code: 'NOT_FOUND', data: { name: 'gamma' } });
  });

  it('when show runs in human mode, should print the raw agent body', async () => {
    // given: a materialized agent alpha with plain body text
    // when: ecc show alpha runs without --json
    // then: stdout is the exact body
    control.bodies.alpha = '# Alpha\nBody line\n';
    const { stdout, exitCode } = await runEcc(['show', 'alpha']);
    expect(exitCode).toBe(0);
    expect(stdout).toEqual(['# Alpha\nBody line\n']);
  });

  it('when show runs in JSON mode, should wrap the body in a result envelope', async () => {
    // given: a materialized agent alpha
    // when: ecc show alpha --json runs
    // then: the envelope data carries the name and full body with no actions
    control.bodies.alpha = '# Alpha\nBody\n';
    const { stdout, exitCode } = await runEcc(['show', 'alpha', '--json']);
    const env = envelopeOf(stdout);
    expect(exitCode).toBe(0);
    expect(env).toMatchObject({
      ok: true,
      command: 'ecc.show',
      data: { name: 'alpha', body: '# Alpha\nBody\n' },
      nextActions: []
    });
  });

  it('when show extracts a named section, should stop at the next H1 heading', async () => {
    // given: a body with special regex characters in the heading and a following section
    // when: ecc show requests the heading "Details (v2)"
    // then: only that section including its heading is returned
    control.bodies.alpha = '# Intro\nintro\n# Details (v2)\ndetail 1\ndetail 2\n# Other\nother';
    const { stdout } = await runEcc(['show', 'alpha', '--section', 'Details (v2)', '--json']);
    const env = envelopeOf(stdout);
    expect((env['data'] as { body: string }).body).toBe('# Details (v2)\ndetail 1\ndetail 2');
  });

  it('when show extracts the final section, should return through end of file', async () => {
    // given: a body whose requested heading has no following H1
    // when: ecc show requests the final section "Only"
    // then: every remaining line is returned
    control.bodies.alpha = '# Only\nline a\nline b';
    const { stdout } = await runEcc(['show', 'alpha', '--section', 'Only', '--json']);
    const env = envelopeOf(stdout);
    expect((env['data'] as { body: string }).body).toBe('# Only\nline a\nline b');
  });

  it('when show requests an absent section, should emit SECTION_NOT_FOUND and exit 1', async () => {
    // given: a body that lacks the requested heading
    // when: ecc show runs with --section Missing
    // then: the envelope names SECTION_NOT_FOUND with the trimmed section and exit 1
    control.bodies.alpha = '# Intro\nbody';
    const { stdout, exitCode } = await runEcc([
      'show',
      'alpha',
      '--section',
      '  Missing  ',
      '--json'
    ]);
    const env = envelopeOf(stdout);
    expect(exitCode).toBe(1);
    expect(env).toMatchObject({
      ok: false,
      code: 'SECTION_NOT_FOUND',
      data: { name: 'alpha', section: 'Missing' }
    });
  });

  it('when show caps lines, should truncate only for a positive integer smaller than the body', async () => {
    // given: a four-line body
    // when: ecc show runs with --max-lines 2, 99, 0, abc, empty and an empty section
    // then: only the smaller positive integer truncates the returned body
    control.bodies.alpha = 'a\nb\nc\nd';
    const capped = await runEcc(['show', 'alpha', '--max-lines', '2', '--json']);
    expect((envelopeOf(capped.stdout)['data'] as { body: string }).body).toBe('a\nb');
    const large = await runEcc(['show', 'alpha', '--max-lines', '99', '--json']);
    expect((envelopeOf(large.stdout)['data'] as { body: string }).body).toBe('a\nb\nc\nd');
    const zero = await runEcc(['show', 'alpha', '--max-lines', '0', '--json']);
    expect((envelopeOf(zero.stdout)['data'] as { body: string }).body).toBe('a\nb\nc\nd');
    const nonNumeric = await runEcc(['show', 'alpha', '--max-lines', 'abc', '--json']);
    expect((envelopeOf(nonNumeric.stdout)['data'] as { body: string }).body).toBe('a\nb\nc\nd');
    const empty = await runEcc(['show', 'alpha', '--max-lines', '', '--section', '', '--json']);
    expect((envelopeOf(empty.stdout)['data'] as { body: string }).body).toBe('a\nb\nc\nd');
  });
});

describe('(a11y) human-readable failure stream', () => {
  it('when show fails without --json, should write the error code and actions to stderr', async () => {
    // given: no materialized body for the requested name
    // when: ecc show delta runs without --json
    // then: stdout stays empty while stderr names NOT_FOUND and its next actions
    const { stdout, stderr, exitCode } = await runEcc(['show', 'delta']);
    expect(exitCode).toBe(1);
    expect(stdout).toEqual([]);
    expect(stderr.join('\n')).toContain('NOT_FOUND:');
    expect(stderr.join('\n')).toContain('- Run `peaks ecc ls` to see available agents.');
  });
});
