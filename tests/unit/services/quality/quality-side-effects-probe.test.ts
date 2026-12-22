// tests/unit/services/quality/quality-side-effects-probe.test.ts
//
// The side-effect probe seam directly: refusalOf over HTTP and every
// allow-listed command client, runHttpProbe's env/URL/fetcher branches and
// runCommandProbe's runner branches, including default fetcher and runner.
//
// Dimensions: behavior (verdicts), integration (env, loopback and spawn
// seams), render (observation shapes), a11y (refusal messages).

import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { withEnv } from '../../_setup/io.js';
import {
  refusalOf,
  runCommandProbe,
  runHttpProbe
} from '../../../../src/services/quality/quality-side-effects-probe.js';
import type {
  SideEffectCommandProbe,
  SideEffectFetcher,
  SideEffectHttpProbe,
  SideEffectProbe
} from '../../../../src/services/quality/quality-side-effects-types.js';
import type { ToolProcessRunner } from '../../../../src/services/quality/quality-tool-types.js';

declareDimensions('tests/unit/services/quality/quality-side-effects-probe.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

function httpProbe(over: Partial<SideEffectHttpProbe> = {}): SideEffectHttpProbe {
  return {
    kind: 'http',
    name: 'order',
    urlEnv: 'TEST_URL',
    method: 'GET',
    timeoutMs: 1000,
    expect: { status: 200, jsonPath: null },
    ...over
  };
}

function commandProbe(command: readonly string[], name = 'cmd'): SideEffectCommandProbe {
  return {
    kind: 'command',
    name,
    command,
    timeoutMs: 1000,
    expect: { exitCode: 0, stdoutJsonPath: null, stdoutContains: null }
  };
}

describe('(behavior) refusalOf refuses non-read-only probes before any run', () => {
  it('when an http probe is GET or HEAD, should be admitted', () => {
    // given: http GET and HEAD probes
    // when: refusalOf reads each
    // then: both return null
    expect(refusalOf(httpProbe({ method: 'GET' }))).toBeNull();
    expect(refusalOf(httpProbe({ method: 'HEAD' }))).toBeNull();
  });

  it('when an http probe uses a write method, should name the method and allowed methods', () => {
    // given: a forged POST probe that bypassed the config parser
    // when: refusalOf reads it at run time
    // then: it refuses with the probe name and the GET/HEAD rule
    const forged = { ...httpProbe(), method: 'POST' } as unknown as SideEffectProbe;
    expect(refusalOf(forged)).toBe(
      'order: HTTP POST is not read-only; only GET and HEAD are allowed'
    );
  });

  it('when a command is a refused shell or interpreter, should refuse it by binary name', () => {
    // given: path-qualified bash, node.exe and env wrapper commands
    // when: refusalOf reads each probe
    // then: each is refused as a shell, interpreter or wrapper naming a read-only client
    for (const command of [
      ['/bin/bash', '-c', 'SELECT 1'],
      ['node.exe', '-e', '1'],
      ['env', 'psql', '-c', 'SELECT 1']
    ]) {
      const refusal = refusalOf(commandProbe(command));
      expect(refusal).toContain('is a shell, interpreter or wrapper');
      expect(refusal).toContain('declare a known read-only client instead');
    }
  });

  it('when a command uses an unsupported client or an empty array, should name the allow-list', () => {
    // given: curl and an empty command array with an empty binary name
    // when: refusalOf reads each probe
    // then: each is refused as unsupported and lists the four allowed clients
    for (const command of [['curl', 'http://example.test'], []]) {
      const refusal = refusalOf(commandProbe(command));
      expect(refusal).toContain('is not a supported read-only client');
      expect(refusal).toContain('psql, mysql, redis-cli, kcat');
    }
  });

  it('when the client is allow-listed, should delegate to that client read-only grammar', () => {
    // given: accepted and refused invocations for psql, mysql, redis-cli and kcat
    // when: refusalOf reads each probe
    // then: accepted ones return null and refused ones carry the client-specific reason
    expect(refusalOf(commandProbe(['psql', '-c', 'SELECT 1']))).toBeNull();
    expect(refusalOf(commandProbe(['/usr/bin/psql', '-c', 'DELETE FROM t']))).toContain(
      'must start with SELECT'
    );
    expect(refusalOf(commandProbe(['mysql', '-e', 'SELECT 1']))).toBeNull();
    expect(
      refusalOf(commandProbe(['C:\\tools\\MYSQL.EXE', '-psecret', '-e', 'SELECT 1']))
    ).toContain('inline password');
    expect(refusalOf(commandProbe(['redis-cli', 'GET', 'k']))).toBeNull();
    expect(refusalOf(commandProbe(['redis-cli', 'SET', 'k', 'v']))).toContain(
      'not an allowed read-only Redis verb'
    );
    expect(refusalOf(commandProbe(['kcat', '-C', '-t', 'topic']))).toBeNull();
    expect(refusalOf(commandProbe(['kcat', '-P', '-t', 'topic']))).toContain('publishes a message');
  });
});

describe('(behavior) runHttpProbe resolves env URLs and reports observations', () => {
  it('when the env var is unset or blank, should report the missing env code', async () => {
    // given: an unset and a whitespace-only URL environment variable
    // when: runHttpProbe resolves each probe
    // then: each returns ENV_MISSING naming the variable
    withEnv('TEST_URL', undefined);
    const missing = await runHttpProbe({ probe: httpProbe() });
    expect(missing).toEqual({
      ok: false,
      code: 'QUALITY_SIDE_EFFECT_ENV_MISSING',
      message: 'order: environment variable TEST_URL is not set'
    });
    withEnv('TEST_URL', '   ');
    const blank = await runHttpProbe({ probe: httpProbe() });
    expect(blank.ok).toBe(false);
    expect(blank.ok ? '' : blank.code).toBe('QUALITY_SIDE_EFFECT_ENV_MISSING');
  });

  it('when the env value is not a URL or not http(s), should report URL_UNSAFE', async () => {
    // given: a malformed value and an ftp URL
    // when: runHttpProbe resolves each probe
    // then: both refuse as unsafe with the variable named
    withEnv('TEST_URL', 'not a url');
    const malformed = await runHttpProbe({ probe: httpProbe() });
    expect(malformed).toEqual({
      ok: false,
      code: 'QUALITY_SIDE_EFFECT_URL_UNSAFE',
      message: 'order: TEST_URL must resolve to an http(s) URL'
    });
    withEnv('TEST_URL', 'ftp://example.test/x');
    const ftp = await runHttpProbe({ probe: httpProbe() });
    expect(ftp.ok).toBe(false);
    expect(ftp.ok ? '' : ftp.code).toBe('QUALITY_SIDE_EFFECT_URL_UNSAFE');
  });

  it('when the URL carries credentials and the fetcher succeeds, should strip them and return the response', async () => {
    // given: an https URL with userinfo and a fetcher recording its input
    // when: runHttpProbe runs
    // then: the fetcher receives the credential-free URL and the body observation is returned
    withEnv('TEST_URL', 'https://user:pass@example.test:8443/order?x=1#frag');
    const seen: Array<Parameters<SideEffectFetcher>[0]> = [];
    const fetcher: SideEffectFetcher = async (input) => {
      seen.push(input);
      return { status: 201, text: '{"ok":true}', tooLarge: true };
    };
    const result = await runHttpProbe({ probe: httpProbe({ timeoutMs: 4321 }), fetcher });
    expect(seen[0]).toEqual({
      url: 'https://example.test:8443/order?x=1#frag',
      method: 'GET',
      headers: {},
      body: null,
      timeoutMs: 4321
    });
    expect(result).toEqual({ ok: true, status: 201, body: '{"ok":true}', tooLarge: true });
  });

  it('when the fetcher throws a timeout or abort error, should report TIMEOUT with a collapsed snippet', async () => {
    // given: fetchers throwing TimeoutError and AbortError named errors
    // when: runHttpProbe catches each
    // then: both map to TIMEOUT and whitespace in the message is collapsed
    withEnv('TEST_URL', 'http://example.test/order');
    const timeoutFetch: SideEffectFetcher = async () => {
      const error = new Error('  first\n  second\tthird  ');
      error.name = 'TimeoutError';
      throw error;
    };
    const timeout = await runHttpProbe({ probe: httpProbe(), fetcher: timeoutFetch });
    expect(timeout).toEqual({
      ok: false,
      code: 'QUALITY_SIDE_EFFECT_TIMEOUT',
      message: 'order: first second third'
    });
    const abortFetch: SideEffectFetcher = async () => {
      const error = new Error('aborted');
      error.name = 'AbortError';
      throw error;
    };
    const aborted = await runHttpProbe({ probe: httpProbe(), fetcher: abortFetch });
    expect(aborted.ok ? '' : aborted.code).toBe('QUALITY_SIDE_EFFECT_TIMEOUT');
  });

  it('when the fetcher throws a non-error, null or empty-message error, should report UNREACHABLE with a fallback or clip', async () => {
    // given: a string throw, a null throw, an empty error and a long spaced error
    // when: runHttpProbe catches each
    // then: they map to UNREACHABLE, empty detail falls back and long detail is clipped at 200
    withEnv('TEST_URL', 'http://example.test/order');
    const nonError: SideEffectFetcher = async () => {
      throw 'socket closed';
    };
    const nonErrorResult = await runHttpProbe({ probe: httpProbe(), fetcher: nonError });
    expect(nonErrorResult).toEqual({
      ok: false,
      code: 'QUALITY_SIDE_EFFECT_UNREACHABLE',
      message: 'order: socket closed'
    });
    const nullThrow: SideEffectFetcher = async () => {
      throw null;
    };
    const nullResult = await runHttpProbe({ probe: httpProbe(), fetcher: nullThrow });
    expect(nullResult.ok ? '' : nullResult.code).toBe('QUALITY_SIDE_EFFECT_UNREACHABLE');
    const emptyError: SideEffectFetcher = async () => {
      throw new Error('   ');
    };
    const emptyResult = await runHttpProbe({ probe: httpProbe(), fetcher: emptyError });
    expect(emptyResult).toEqual({
      ok: false,
      code: 'QUALITY_SIDE_EFFECT_UNREACHABLE',
      message: 'order: the endpoint could not be reached'
    });
    const longText = 'word '.repeat(60).trim();
    const longError: SideEffectFetcher = async () => {
      throw new Error(longText);
    };
    const longResult = await runHttpProbe({ probe: httpProbe(), fetcher: longError });
    expect(longResult.ok ? '' : longResult.message).toBe(`order: ${longText.slice(0, 200)}`);
  });

  it('when no fetcher is injected and the endpoint refuses connection, should use the default fetcher', async () => {
    // given: an env URL on a closed loopback port and no fetcher override
    // when: runHttpProbe uses the default fetcher
    // then: it returns a failed observation rather than throwing
    withEnv('TEST_URL', 'http://127.0.0.1:1/order');
    const result = await runHttpProbe({ probe: httpProbe({ timeoutMs: 5000 }) });
    expect(result.ok).toBe(false);
    expect(result.ok ? '' : result.code).toBe('QUALITY_SIDE_EFFECT_UNREACHABLE');
  });
});

describe('(behavior) runCommandProbe runs a declared argv and maps outcomes', () => {
  it('when the runner returns an exit code, should return stdout and stderr with the resolved cwd', async () => {
    // given: a recording runner returning exit 3 with output
    // when: runCommandProbe runs a psql argv in a project root
    // then: the runner receives the argv, absolute cwd and timeout, and its result is returned
    const calls: Array<Parameters<ToolProcessRunner>[0]> = [];
    const runner: ToolProcessRunner = async (input) => {
      calls.push(input);
      return { exitCode: 3, stdout: 'out', stderr: 'err' };
    };
    const projectRoot = 'relative/project';
    const result = await runCommandProbe({
      probe: commandProbe(['psql', '-c', 'SELECT 1']),
      projectRoot,
      runner
    });
    expect(calls).toEqual([
      {
        executable: 'psql',
        args: ['-c', 'SELECT 1'],
        cwd: resolve(projectRoot),
        timeoutMs: 1000
      }
    ]);
    expect(result).toEqual({ ok: true, exitCode: 3, stdout: 'out', stderr: 'err' });
  });

  it('when the command array is empty, should pass an empty executable to the runner', async () => {
    // given: an empty command array and a runner recording its input
    // when: runCommandProbe runs it
    // then: executable is the empty string and args is empty
    let seen: Parameters<ToolProcessRunner>[0] | undefined;
    const runner: ToolProcessRunner = async (input) => {
      seen = input;
      return { exitCode: 0, stdout: '', stderr: '' };
    };
    const result = await runCommandProbe({
      probe: commandProbe([]),
      projectRoot: '.',
      runner
    });
    expect(seen?.executable).toBe('');
    expect(seen?.args).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it('when the runner throws an Error or a non-Error, should report COMMAND_NOT_RUN with a snippet', async () => {
    // given: a runner throwing a spaced Error and one throwing a string
    // when: runCommandProbe catches each
    // then: both map to COMMAND_NOT_RUN with the collapsed detail
    const errorRunner: ToolProcessRunner = async () => {
      throw new Error('  spawn\n  EACCES  ');
    };
    const errResult = await runCommandProbe({
      probe: commandProbe(['psql']),
      projectRoot: '.',
      runner: errorRunner
    });
    expect(errResult).toEqual({
      ok: false,
      code: 'QUALITY_SIDE_EFFECT_COMMAND_NOT_RUN',
      message: 'cmd: the command could not start (spawn EACCES)'
    });
    const stringRunner: ToolProcessRunner = async () => {
      throw 'denied';
    };
    const strResult = await runCommandProbe({
      probe: commandProbe(['psql']),
      projectRoot: '.',
      runner: stringRunner
    });
    expect(strResult).toEqual({
      ok: false,
      code: 'QUALITY_SIDE_EFFECT_COMMAND_NOT_RUN',
      message: 'cmd: the command could not start (denied)'
    });
  });

  it('when the exit code is null, should report COMMAND_NOT_RUN with optional stderr', async () => {
    // given: runners returning null exit with empty stderr and with stderr text
    // when: runCommandProbe runs each
    // then: the message names missing binary or timeout and appends stderr only when present
    const silent: ToolProcessRunner = async () => ({ exitCode: null, stdout: '', stderr: '' });
    const silentResult = await runCommandProbe({
      probe: commandProbe(['psql']),
      projectRoot: '.',
      runner: silent
    });
    expect(silentResult).toEqual({
      ok: false,
      code: 'QUALITY_SIDE_EFFECT_COMMAND_NOT_RUN',
      message: 'cmd: the command did not run to completion (missing binary or timeout)'
    });
    const noisy: ToolProcessRunner = async () => ({
      exitCode: null,
      stdout: '',
      stderr: '  fatal\n  error '
    });
    const noisyResult = await runCommandProbe({
      probe: commandProbe(['psql']),
      projectRoot: '.',
      runner: noisy
    });
    expect(noisyResult).toEqual({
      ok: false,
      code: 'QUALITY_SIDE_EFFECT_COMMAND_NOT_RUN',
      message: 'cmd: the command did not run to completion (missing binary or timeout): fatal error'
    });
  });

  it('when no runner is injected, should run node through the default runner', async () => {
    // given: the current node executable and no runner override
    // when: runCommandProbe runs it with --version
    // then: it reports the node version through the default runner
    const result = await runCommandProbe({
      probe: commandProbe([process.execPath, '--version']),
      projectRoot: '.'
    });
    expect(result.ok).toBe(true);
    expect(result.ok ? result.stdout : '').toMatch(/^v\d+\./);
  });
});
