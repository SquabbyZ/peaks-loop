// tests/unit/cli/commands/codegraph-proxy-commands.test.ts
//
// `peaks codegraph index|query|files|context|affected` through the registered
// Commander commands. The codegraph service module is mocked so every option
// forwarding decision and affected-envelope branch is observable without
// spawning the upstream binary; the envelope watcher itself is covered through
// the captured payload and output lines.
//
// Dimensions covered: behavior, render, integration, a11y.

import { resolve } from 'node:path';

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, withEnv } from '../../_setup/io.js';

type EnvelopeResult =
  | { readonly written: true; readonly path: string; readonly sessionId: string }
  | { readonly written: false; readonly path: ''; readonly warning: string };

const state = vi.hoisted(() => ({
  invocations: [] as Array<Record<string, unknown>>,
  envelopeInputs: [] as Array<Record<string, unknown>>,
  result: { exitCode: 0 as number | null, stdout: '', stderr: '' },
  createThrow: null as Error | null,
  envelope: {
    written: true,
    path: '/tmp/session/rd/codegraph-context.md',
    sessionId: 'sid'
  } as EnvelopeResult
}));

vi.mock('../../../../src/services/codegraph/codegraph-service.js', () => ({
  createCodegraphInvocation: (options: Record<string, unknown>) => {
    if (state.createThrow !== null) throw state.createThrow;
    state.invocations.push(options);
    return {
      executable: process.execPath,
      args: [],
      cwd: '/tmp',
      packageName: '@colbymchenry/codegraph',
      packageVersion: '1.6.7',
      subcommand: options['subcommand']
    };
  },
  executeCodegraphInvocation: async () => state.result,
  writeCodegraphAffectedContext: (input: Record<string, unknown>) => {
    state.envelopeInputs.push(input);
    return state.envelope;
  }
}));

import { registerCodegraphProxyCommands } from '../../../../src/cli/commands/codegraph-proxy-commands.js';

declareDimensions('tests/unit/cli/commands/codegraph-proxy-commands.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

let savedExitCode: number | string | null | undefined;

beforeEach(() => {
  state.invocations.length = 0;
  state.envelopeInputs.length = 0;
  state.result = { exitCode: 0, stdout: '', stderr: '' };
  state.createThrow = null;
  state.envelope = {
    written: true,
    path: '/tmp/session/rd/codegraph-context.md',
    sessionId: 'sid'
  };
  savedExitCode = process.exitCode;
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
});

async function run(args: readonly string[]): Promise<{
  stdout: string;
  stderr: string;
  exitCode: number;
}> {
  process.exitCode = 0;
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  const codegraph = program.command('codegraph');
  registerCodegraphProxyCommands(codegraph, io);
  await program.parseAsync(['node', 'peaks', 'codegraph', ...args], { from: 'node' });
  return {
    stdout: captured.stdout.join('\n'),
    stderr: captured.stderr.join('\n'),
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0
  };
}

describe('(behavior) codegraph option forwarding', () => {
  it('when index runs with --force and --quiet, should forward both flags', async () => {
    // given: a project root and both index flags
    // when: codegraph index runs
    // then: the invocation options include force and quiet
    await run(['index', '--project', '/tmp/proj', '--force', '--quiet']);
    expect(state.invocations[0]).toEqual({
      subcommand: 'index',
      project: '/tmp/proj',
      force: true,
      quiet: true
    });
  });

  it('when index runs without optional flags, should omit force and quiet', async () => {
    // given: a project root and no optional index flags
    // when: codegraph index runs
    // then: the invocation options contain only subcommand and project
    await run(['index', '--project', '/tmp/proj']);
    expect(state.invocations[0]).toEqual({ subcommand: 'index', project: '/tmp/proj' });
  });

  it('when query runs with --json and --limit, should forward them with the search text', async () => {
    // given: a search term, --json, and a positive --limit
    // when: codegraph query runs
    // then: the invocation carries search, json true, and the numeric limit
    await run(['query', 'find-me', '--project', '/tmp/proj', '--json', '--limit', '5']);
    expect(state.invocations[0]).toEqual({
      subcommand: 'query',
      project: '/tmp/proj',
      search: 'find-me',
      json: true,
      limit: 5
    });
  });

  it('when query runs without optional flags, should omit json and limit', async () => {
    // given: only a search term and a project root
    // when: codegraph query runs
    // then: the invocation omits json and limit
    await run(['query', 'find-me', '--project', '/tmp/proj']);
    expect(state.invocations[0]).toEqual({
      subcommand: 'query',
      project: '/tmp/proj',
      search: 'find-me'
    });
  });

  it('when files runs with --json and --max-depth, should forward both', async () => {
    // given: a project root with --json and a positive --max-depth
    // when: codegraph files runs
    // then: the invocation carries json true and numeric maxDepth
    await run(['files', '--project', '/tmp/proj', '--json', '--max-depth', '3']);
    expect(state.invocations[0]).toEqual({
      subcommand: 'files',
      project: '/tmp/proj',
      json: true,
      maxDepth: 3
    });
  });

  it('when files runs without optional flags, should omit json and maxDepth', async () => {
    // given: only a project root
    // when: codegraph files runs
    // then: the invocation omits json and maxDepth
    await run(['files', '--project', '/tmp/proj']);
    expect(state.invocations[0]).toEqual({ subcommand: 'files', project: '/tmp/proj' });
  });

  it('when context runs, should forward the task text', async () => {
    // given: a project root and a task string
    // when: codegraph context runs
    // then: the invocation carries the task verbatim
    await run(['context', 'explain the bug', '--project', '/tmp/proj']);
    expect(state.invocations[0]).toEqual({
      subcommand: 'context',
      project: '/tmp/proj',
      task: 'explain the bug'
    });
  });

  it('when affected runs without --write-envelope, should forward files and skip the envelope writer', async () => {
    // given: two affected files, --json, and no --write-envelope
    // when: codegraph affected runs
    // then: the invocation includes json true and no envelope is written
    await run(['affected', 'src/a.ts', 'src/b.ts', '--project', '/tmp/proj', '--json']);
    expect(state.invocations[0]).toEqual({
      subcommand: 'affected',
      project: '/tmp/proj',
      files: ['src/a.ts', 'src/b.ts'],
      json: true
    });
    expect(state.envelopeInputs).toHaveLength(0);
  });

  it('when affected omits --json, should omit json from the invocation', async () => {
    // given: one affected file and no --json flag
    // when: codegraph affected runs
    // then: the invocation has no json key
    await run(['affected', 'src/a.ts', '--project', '/tmp/proj']);
    expect(state.invocations[0]).toEqual({
      subcommand: 'affected',
      project: '/tmp/proj',
      files: ['src/a.ts']
    });
  });

  it('when affected upstream emits stderr, should forward it to the caller', async () => {
    // given: the upstream result carries only stderr text
    // when: codegraph affected runs
    // then: the captured stderr is forwarded unchanged
    state.result = { exitCode: 0, stdout: '', stderr: 'upstream warning' };
    const out = await run(['affected', 'src/a.ts', '--project', '/tmp/proj']);
    expect(out.stderr).toContain('upstream warning');
  });
});

describe('(integration) codegraph affected envelope payloads', () => {
  it('when --write-envelope and --json get a JSON stdout, should pass the parsed object', async () => {
    // given: upstream stdout that parses as a JSON object
    // when: codegraph affected runs with --write-envelope --json --rid
    // then: the envelope receives the parsed payload, rid, files, and resolved root
    state.result = { exitCode: 0, stdout: '{"affected":["a"]}', stderr: '' };
    const out = await run([
      'affected',
      'src/a.ts',
      '--project',
      '/tmp/proj',
      '--json',
      '--write-envelope',
      '--rid',
      'rid-42'
    ]);
    expect(state.envelopeInputs[0]).toEqual({
      projectRoot: resolve('/tmp/proj'),
      rid: 'rid-42',
      files: ['src/a.ts'],
      affectedPayload: { affected: ['a'] }
    });
    expect(out.stdout).toContain('{"affected":["a"]}');
    expect(out.stdout).toContain('[codegraph-context] wrote /tmp/session/rd/codegraph-context.md');
  });

  it('when --write-envelope and --json get unparseable stdout, should keep the raw string', async () => {
    // given: upstream stdout that is not valid JSON
    // when: codegraph affected runs with --write-envelope --json
    // then: the envelope receives the raw stdout string
    state.result = { exitCode: 0, stdout: 'not-json-output', stderr: '' };
    await run(['affected', 'src/a.ts', '--project', '/tmp/proj', '--json', '--write-envelope']);
    expect(state.envelopeInputs[0]?.['affectedPayload']).toBe('not-json-output');
  });

  it('when --write-envelope runs without --json, should keep the raw stdout string', async () => {
    // given: plain-text upstream stdout and no --json flag
    // when: codegraph affected runs with --write-envelope
    // then: the envelope receives the raw string payload
    state.result = { exitCode: 0, stdout: 'plain output', stderr: '' };
    await run(['affected', 'src/a.ts', '--project', '/tmp/proj', '--write-envelope']);
    expect(state.envelopeInputs[0]?.['affectedPayload']).toBe('plain output');
  });

  it('when --write-envelope and --json get empty stdout, should pass an empty string', async () => {
    // given: empty upstream stdout
    // when: codegraph affected runs with --write-envelope --json
    // then: the envelope receives the empty string without attempting a parse
    state.result = { exitCode: 0, stdout: '', stderr: '' };
    await run(['affected', 'src/a.ts', '--project', '/tmp/proj', '--json', '--write-envelope']);
    expect(state.envelopeInputs[0]?.['affectedPayload']).toBe('');
  });

  it('when PEAKS_RD_RID is set, should use it as the envelope rid', async () => {
    // given: PEAKS_RD_RID in the environment and no --rid flag
    // when: codegraph affected runs with --write-envelope
    // then: the envelope input uses the environment rid
    withEnv('PEAKS_RD_RID', 'env-rid');
    await run(['affected', 'src/a.ts', '--project', '/tmp/proj', '--write-envelope']);
    expect(state.envelopeInputs[0]?.['rid']).toBe('env-rid');
  });

  it('when neither --rid nor PEAKS_RD_RID is present, should fall back to unknown-rid', async () => {
    // given: no rid flag and no PEAKS_RD_RID in the environment
    // when: codegraph affected runs with --write-envelope
    // then: the envelope input rid is unknown-rid
    withEnv('PEAKS_RD_RID', undefined);
    await run(['affected', 'src/a.ts', '--project', '/tmp/proj', '--write-envelope']);
    expect(state.envelopeInputs[0]?.['rid']).toBe('unknown-rid');
  });

  it('when the envelope writer skips, should print the skipped warning line', async () => {
    // given: an envelope writer result with written false and a warning
    // when: codegraph affected runs with --write-envelope
    // then: stdout shows the skipped warning
    state.envelope = { written: false, path: '', warning: 'No active session' };
    const out = await run(['affected', 'src/a.ts', '--project', '/tmp/proj', '--write-envelope']);
    expect(out.stdout).toContain('[codegraph-context] skipped: No active session');
  });

  it('when --peaks-json is set, should suppress the envelope status line', async () => {
    // given: --peaks-json requested and a written envelope
    // when: codegraph affected runs with --write-envelope
    // then: no [codegraph-context] line is printed to stdout
    const out = await run([
      'affected',
      'src/a.ts',
      '--project',
      '/tmp/proj',
      '--write-envelope',
      '--peaks-json'
    ]);
    expect(state.envelopeInputs).toHaveLength(1);
    expect(out.stdout).not.toContain('[codegraph-context]');
  });
});

describe('(a11y) codegraph failure envelopes', () => {
  it('when --peaks-json is set and invocation creation throws, should print a JSON failure envelope', async () => {
    // given: createCodegraphInvocation throws and --peaks-json is enabled
    // when: codegraph index runs
    // then: stdout is a JSON CODEGRAPH_COMMAND_FAILED envelope and exitCode is 1
    state.createThrow = new Error('upstream missing');
    const out = await run(['index', '--project', '/tmp/proj', '--peaks-json']);
    expect(out.stdout).toContain('"code": "CODEGRAPH_COMMAND_FAILED"');
    expect(out.exitCode).toBe(1);
  });

  it('when --peaks-json is absent and invocation creation throws, should print text to stderr', async () => {
    // given: createCodegraphInvocation throws and no --peaks-json flag
    // when: codegraph index runs
    // then: stderr carries the CODEGRAPH_COMMAND_FAILED text and exitCode is 1
    state.createThrow = new Error('upstream missing');
    const out = await run(['index', '--project', '/tmp/proj']);
    expect(out.stderr).toContain('CODEGRAPH_COMMAND_FAILED');
    expect(out.exitCode).toBe(1);
  });
});
