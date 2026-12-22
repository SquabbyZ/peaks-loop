// tests/unit/cli/commands/e2e-verify.test.ts
//
// `peaks e2e verify` CLI surface and the layered runner: plan reading
// (empty / disabled / fixtures), Playwright env + Chromium probe fallback,
// stub vs real runner counting, fixture matching, failure modes, and the
// Commander envelope/exit-code contract. `node:child_process` is mocked so no
// Chromium process is ever spawned.
// Dimensions covered: behavior, render, integration, a11y.

import { EventEmitter } from 'node:events';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, withEnv } from '../../_setup/io.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';

declareDimensions('tests/unit/cli/commands/e2e-verify.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

type SpawnReply = {
  stdout?: string;
  code?: number | null;
  emitError?: Error;
  closeAfterError?: boolean;
  throwError?: Error;
};

type FakeProc = EventEmitter & { stdout: EventEmitter };

const spawnControl = vi.hoisted(() => ({
  replies: [] as Array<(cmd: string, args: string[]) => unknown>,
  calls: [] as Array<{ cmd: string; args: string[] }>
}));

vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return {
    ...actual,
    spawn: ((cmd: string, args: string[]) => {
      spawnControl.calls.push({ cmd, args });
      const reply = spawnControl.replies.shift();
      if (!reply) throw new Error(`unexpected spawn: ${cmd}`);
      return reply(cmd, args);
    }) as unknown as typeof actual.spawn
  };
});

import { registerE2EVerifyCommand, runE2EVerify } from '../../../../src/cli/commands/e2e-verify.js';

type Envelope = {
  ok: boolean;
  command: string;
  code?: string;
  message?: string;
  data: Record<string, unknown>;
  warnings: string[];
  nextActions: string[];
};

let ws: TmpWorkspace;
let savedExitCode: string | number | null | undefined;

beforeEach(() => {
  ws = useTmpWorkspace('peaks-e2e-verify-');
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  spawnControl.replies = [];
  spawnControl.calls = [];
});

afterEach(() => {
  process.exitCode = savedExitCode;
  cleanupTmpWorkspace();
});

function replyOf(reply: SpawnReply): (cmd: string, args: string[]) => unknown {
  return () => {
    if (reply.throwError) throw reply.throwError;
    const proc = new EventEmitter() as FakeProc;
    proc.stdout = new EventEmitter();
    queueMicrotask(() => {
      if (reply.emitError) {
        proc.emit('error', reply.emitError);
        if (!reply.closeAfterError) return;
      }
      if (reply.stdout !== undefined) proc.stdout.emit('data', Buffer.from(reply.stdout, 'utf8'));
      proc.emit('close', 'code' in reply ? reply.code : 0);
    });
    return proc;
  };
}

function scriptSpawn(replies: readonly SpawnReply[]): void {
  spawnControl.replies = replies.map(replyOf);
}

function probeSuccessReplies(): SpawnReply[] {
  return [{ stdout: '/fake/chrome\n', code: 0 }, { code: 0 }];
}

function writeFixture(slice: string, scenario: string, file: string, content: string): void {
  const path = join(ws.path, 'qa', 'e2e', slice, scenario, file);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content, 'utf8');
}

function unsetPlaywrightEnv(): void {
  withEnv('PEAKS_PLAYWRIGHT_USER_DATA_DIR', undefined);
  withEnv('PEAKS_PLAYWRIGHT_PROFILE_NAME', undefined);
}

function configurePlaywrightEnv(): string {
  const dir = join(ws.path, 'chrome-profile');
  mkdirSync(dir, { recursive: true });
  withEnv('PEAKS_PLAYWRIGHT_USER_DATA_DIR', dir);
  withEnv('PEAKS_PLAYWRIGHT_PROFILE_NAME', 'Default');
  return dir;
}

async function runCli(
  argv: readonly string[],
  parseJson = true
): Promise<{ envelope: Envelope; stdout: string[]; stderr: string[]; exitCode: number }> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  registerE2EVerifyCommand(program, io);
  await program.parseAsync(['e2e', 'verify', ...argv], { from: 'user' });
  return {
    envelope: parseJson ? (JSON.parse(captured.text()) as Envelope) : (null as unknown as Envelope),
    stdout: captured.stdout,
    stderr: captured.stderr,
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0
  };
}

describe('(behavior) runE2EVerify plan handling and runner selection', () => {
  it('when the slice has no fixture directory, should return no-fixtures with the stub runner', async () => {
    // given: an empty workspace with no qa/e2e directory
    // when:  runE2EVerify is called for the slice
    // then:  the result is no-fixtures with zero counts
    const result = await runE2EVerify({ projectRoot: ws.path, slice: 's1' });
    expect(result).toEqual({
      outcome: 'no-fixtures',
      passCount: 0,
      failCount: 0,
      runner: 'stub'
    });
  });

  it('when a disabled marker exists, should return skipped with the disabled reason', async () => {
    // given: a slice directory containing the disabled marker file
    // when:  runE2EVerify is called
    // then:  the result is skipped and names disabled-file-present
    const marker = join(ws.path, 'qa', 'e2e', 's1', 'disabled');
    mkdirSync(dirname(marker), { recursive: true });
    writeFileSync(marker, '', 'utf8');
    const result = await runE2EVerify({ projectRoot: ws.path, slice: 's1' });
    expect(result).toEqual({
      outcome: 'skipped',
      passCount: 0,
      failCount: 0,
      skippedReason: 'disabled-file-present',
      runner: 'stub'
    });
  });

  it('when Playwright env vars are unset, should count fixtures through the stub runner', async () => {
    // given: two fixtures and no Playwright env vars
    // when:  runE2EVerify is called
    // then:  the stub reports both as passing without spawning anything
    unsetPlaywrightEnv();
    writeFixture('s2', 'a', 'ok.md', 'url: https://a.test\nmatchers:\n  - Hello\n');
    writeFixture('s2', 'b', 'ok.md', 'url: https://b.test\nmatchers:\n  - World\n');
    const result = await runE2EVerify({ projectRoot: ws.path, slice: 's2' });
    expect(result).toEqual({ outcome: 'pass', passCount: 2, failCount: 0, runner: 'stub' });
    expect(spawnControl.calls).toHaveLength(0);
  });

  it('when the Playwright profile directory does not exist, should fall back to the stub runner', async () => {
    // given: env vars pointing at a non-existent user-data dir
    // when:  runE2EVerify is called
    // then:  the resolver rejects the env and the stub runner is used
    writeFixture('s3', 'a', 'ok.md', 'url: https://a.test\nmatchers:\n  - Hello\n');
    withEnv('PEAKS_PLAYWRIGHT_USER_DATA_DIR', join(ws.path, 'missing-profile'));
    withEnv('PEAKS_PLAYWRIGHT_PROFILE_NAME', 'Default');
    const result = await runE2EVerify({ projectRoot: ws.path, slice: 's3' });
    expect(result).toEqual({ outcome: 'pass', passCount: 1, failCount: 0, runner: 'stub' });
    expect(spawnControl.calls).toHaveLength(0);
  });
});

describe('(integration) Chromium probe and real runner outcomes', () => {
  it('when no Chromium candidate is found, should fall back to the stub runner', async () => {
    // given: env set and the finder returning empty output for every candidate
    // when:  runE2EVerify probes for Chromium
    // then:  the probe fails and the stub counts the fixture
    configurePlaywrightEnv();
    writeFixture('s4', 'a', 'ok.md', 'url: https://a.test\nmatchers:\n  - Hello\n');
    scriptSpawn([
      { stdout: '', code: 0 },
      { stdout: '', code: 0 },
      { stdout: '', code: 0 }
    ]);
    const result = await runE2EVerify({ projectRoot: ws.path, slice: 's4' });
    expect(result).toEqual({ outcome: 'pass', passCount: 1, failCount: 0, runner: 'stub' });
    expect(spawnControl.calls[0]?.cmd).toMatch(/^(where|which)$/);
  });

  it('when the finder exits nonzero or errors, should keep probing then fall back to the stub', async () => {
    // given: finder replies that reject via exit code and error event
    // when:  runE2EVerify probes for Chromium
    // then:  all candidates fail and the stub runner is used
    configurePlaywrightEnv();
    writeFixture('s5', 'a', 'ok.md', 'url: https://a.test\nmatchers:\n  - Hello\n');
    const count = process.platform === 'win32' ? 2 : 3;
    const replies: SpawnReply[] = Array.from({ length: count }, (_, i) =>
      i === 1 ? { emitError: new Error('spawn error') } : { code: 1 }
    );
    scriptSpawn(replies);
    const result = await runE2EVerify({ projectRoot: ws.path, slice: 's5' });
    expect(result).toEqual({ outcome: 'pass', passCount: 1, failCount: 0, runner: 'stub' });
    expect(spawnControl.calls).toHaveLength(count);
  });

  it('when the finder output has no usable path line, should skip those candidates', async () => {
    // given: a finder reply whose first line is empty plus empty-output replies
    // when:  runE2EVerify probes for Chromium
    // then:  the probe skips to the end and returns the stub fallback
    configurePlaywrightEnv();
    writeFixture('s6', 'a', 'ok.md', 'url: https://a.test\nmatchers:\n  - Hello\n');
    scriptSpawn([
      { stdout: '\n/path/ignored\n', code: 0 },
      { stdout: '', code: 0 },
      { stdout: '', code: 0 }
    ]);
    const result = await runE2EVerify({ projectRoot: ws.path, slice: 's6' });
    expect(result.runner).toBe('stub');
  });

  it('when the version probe fails, should try the next candidate and finally fall back', async () => {
    // given: finder paths found but --version exiting 1, erroring, or closing null
    // when:  runE2EVerify probes for Chromium
    // then:  none is accepted and the result uses the stub runner
    configurePlaywrightEnv();
    writeFixture('s7', 'a', 'ok.md', 'url: https://a.test\nmatchers:\n  - Hello\n');
    const count = process.platform === 'win32' ? 2 : 3;
    const replies: SpawnReply[] = [];
    for (let i = 0; i < count; i += 1) {
      replies.push({ stdout: `/fake/chrome-${i}\n`, code: 0 });
      if (i === 0) replies.push({ code: 1 });
      else if (i === 1) replies.push({ code: null });
      else replies.push({ emitError: new Error('version failed') });
    }
    scriptSpawn(replies);
    const result = await runE2EVerify({ projectRoot: ws.path, slice: 's7' });
    expect(result).toEqual({ outcome: 'pass', passCount: 1, failCount: 0, runner: 'stub' });
  });

  it('when the version probe emits an error, should reject that candidate and fall back', async () => {
    // given: finder paths found but every --version spawn emits an error event
    // when:  runE2EVerify probes for Chromium
    // then:  no candidate is accepted and the stub runner is used
    configurePlaywrightEnv();
    writeFixture('s7b', 'a', 'ok.md', 'url: https://a.test\nmatchers:\n  - Hello\n');
    const count = process.platform === 'win32' ? 2 : 3;
    const replies: SpawnReply[] = [];
    for (let i = 0; i < count; i += 1) {
      replies.push({ stdout: `/fake/chrome-${i}\n`, code: 0 });
      replies.push({ emitError: new Error('version failed') });
    }
    scriptSpawn(replies);
    const result = await runE2EVerify({ projectRoot: ws.path, slice: 's7b' });
    expect(result).toEqual({ outcome: 'pass', passCount: 1, failCount: 0, runner: 'stub' });
  });

  it('when Chromium renders all matchers, should pass through the playwright runner', async () => {
    // given: a fixture with substring and CSS/class/id matchers and matching HTML
    // when:  runE2EVerify runs with Playwright env and a working probe
    // then:  the fixture passes and Chromium is spawned with the profile flags
    const dir = configurePlaywrightEnv();
    writeFixture(
      's8',
      'home',
      'ok.md',
      'url: https://a.test/home\nmatchers:\n  - Hello\n  - .card\n  - "#main"\n  - css:.hero\n'
    );
    scriptSpawn([
      ...probeSuccessReplies(),
      { stdout: '<div class="card hero" id="main">Hello</div>', code: 0 }
    ]);
    const result = await runE2EVerify({ projectRoot: ws.path, slice: 's8' });
    expect(result).toMatchObject({
      outcome: 'pass',
      passCount: 1,
      failCount: 0,
      runner: 'playwright'
    });
    const chromiumCall = spawnControl.calls[2];
    expect(chromiumCall?.cmd).toBe('chromium');
    expect(chromiumCall?.args).toEqual(
      expect.arrayContaining([
        '--headless=new',
        `--user-data-dir=${dir}`,
        '--profile-directory=Default',
        '--dump-dom',
        'https://a.test/home'
      ])
    );
  });

  it('when matchers are absent from the rendered HTML, should fail those fixtures', async () => {
    // given: three fixtures with substring, class and id matchers and HTML lacking them
    // when:  the real runner evaluates each fixture
    // then:  every fixture counts as a failure and the outcome is fail
    configurePlaywrightEnv();
    writeFixture('s9', 'a', 'a.md', 'url: https://a.test\nmatchers:\n  - Hello\n');
    writeFixture('s9', 'b', 'b.md', 'url: https://b.test\nmatchers:\n  - .missing\n');
    writeFixture('s9', 'c', 'c.md', 'url: https://c.test\nmatchers:\n  - "#missing"\n');
    scriptSpawn([
      ...probeSuccessReplies(),
      { stdout: '<div>nothing</div>', code: 0 },
      { stdout: '<div>nothing</div>', code: 0 },
      { stdout: '<div>nothing</div>', code: 0 }
    ]);
    const result = await runE2EVerify({ projectRoot: ws.path, slice: 's9' });
    expect(result).toMatchObject({
      outcome: 'fail',
      passCount: 0,
      failCount: 3,
      runner: 'playwright'
    });
  });

  it('when fixtures are malformed, should fail them without spawning Chromium', async () => {
    // given: one fixture with an empty URL and one with no matchers
    // when:  the real runner evaluates both
    // then:  both fail and only the two probe spawns occur
    configurePlaywrightEnv();
    writeFixture('s10', 'no-matchers', 'a.md', 'url: https://a.test\nmatchers:\n');
    writeFixture('s10', 'no-url', 'b.md', 'matchers:\n  - Hello\n');
    scriptSpawn(probeSuccessReplies());
    const result = await runE2EVerify({ projectRoot: ws.path, slice: 's10' });
    expect(result).toMatchObject({ outcome: 'fail', passCount: 0, failCount: 2 });
    expect(spawnControl.calls).toHaveLength(2);
  });

  it('when Chromium spawn errors, throws or exits nonzero, should fail each fixture', async () => {
    // given: four fixtures and Chromium replies covering error, throw, exit 3 and null code
    // when:  the real runner evaluates each fixture
    // then:  every fixture fails and the outcome is fail
    configurePlaywrightEnv();
    for (const name of ['a', 'b', 'c', 'd']) {
      writeFixture('s11', name, 'x.md', `url: https://${name}.test\nmatchers:\n  - Hello\n`);
    }
    scriptSpawn([
      ...probeSuccessReplies(),
      { emitError: new Error('spawn failed'), closeAfterError: true },
      { throwError: new Error('sync throw') },
      { code: 3 },
      { code: null }
    ]);
    const result = await runE2EVerify({ projectRoot: ws.path, slice: 's11' });
    expect(result).toMatchObject({
      outcome: 'fail',
      passCount: 0,
      failCount: 4,
      runner: 'playwright'
    });
  });

  it('when some fixtures pass and others fail, should report both counts and outcome fail', async () => {
    // given: two fixtures where Chromium renders content only for the first URL
    // when:  the real runner evaluates both
    // then:  passCount and failCount are split and the outcome is fail
    configurePlaywrightEnv();
    writeFixture('s12', 'ok', 'a.md', 'url: https://ok.test\nmatchers:\n  - Hello\n');
    writeFixture('s12', 'bad', 'b.md', 'url: https://bad.test\nmatchers:\n  - Missing\n');
    scriptSpawn([
      ...probeSuccessReplies(),
      {
        stdout: '<div>Hello</div>',
        code: 0
      },
      {
        stdout: '<div>Hello</div>',
        code: 0
      }
    ]);
    const result = await runE2EVerify({ projectRoot: ws.path, slice: 's12' });
    expect(result).toMatchObject({
      outcome: 'fail',
      passCount: 1,
      failCount: 1,
      runner: 'playwright'
    });
  });
});

describe('(render) CLI envelopes', () => {
  it('when the verify CLI runs with --json, should print an ok envelope with slice and dispatchId', async () => {
    // given: a slice with no fixtures
    // when:  the CLI runs with --slice and --dispatch-id
    // then:  the JSON envelope carries the result plus slice and dispatchId
    unsetPlaywrightEnv();
    const { envelope, exitCode } = await runCli([
      '--slice',
      'rid-1',
      '--project',
      ws.path,
      '--dispatch-id',
      'd-9',
      '--json'
    ]);
    expect(exitCode).toBe(0);
    expect(envelope).toMatchObject({ ok: true, command: 'e2e.verify', warnings: [] });
    expect(envelope.data).toMatchObject({
      outcome: 'no-fixtures',
      passCount: 0,
      failCount: 0,
      runner: 'stub',
      slice: 'rid-1',
      dispatchId: 'd-9'
    });
  });

  it('when --dispatch-id is omitted, should report dispatchId as null', async () => {
    // given: a slice with no fixtures
    // when:  the CLI runs without --dispatch-id
    // then:  data.dispatchId is null
    unsetPlaywrightEnv();
    const { envelope } = await runCli(['--slice', 'rid-2', '--project', ws.path, '--json']);
    expect(envelope.data['dispatchId']).toBeNull();
  });

  it('when --json is omitted, should print the data object directly', async () => {
    // given: a slice with no fixtures
    // when:  the CLI runs without --json
    // then:  stdout carries the pretty data object and no result wrapper
    unsetPlaywrightEnv();
    const { stdout, stderr } = await runCli(['--slice', 'rid-3', '--project', ws.path], false);
    const parsed = JSON.parse(stdout[0] ?? '{}') as Record<string, unknown>;
    expect(parsed['outcome']).toBe('no-fixtures');
    expect(parsed['slice']).toBe('rid-3');
    expect(parsed['ok']).toBeUndefined();
    expect(stderr).toEqual([]);
  });
});

describe('(a11y) errors and exit codes', () => {
  it('when the slice path is a file, should emit E2E_VERIFY_FAILED and exit 1', async () => {
    // given: qa/e2e/<slice> exists as a regular file so readE2EPlan fails
    // when:  the CLI runs on that slice with --json
    // then:  the failure envelope names the code and sets the exit code
    const slicePath = join(ws.path, 'qa', 'e2e', 'bad-slice');
    mkdirSync(dirname(slicePath), { recursive: true });
    writeFileSync(slicePath, 'not a dir', 'utf8');
    const { envelope, exitCode } = await runCli([
      '--slice',
      'bad-slice',
      '--project',
      ws.path,
      '--json'
    ]);
    expect(exitCode).toBe(1);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('E2E_VERIFY_FAILED');
    expect(envelope.nextActions[0]).toBe(envelope.message);
  });

  it('when the failure is printed without --json, should write the code to stderr', async () => {
    // given: qa/e2e/<slice> exists as a regular file so readE2EPlan fails
    // when:  the CLI runs without --json
    // then:  stderr starts with the failure code and the process exits 1
    const slicePath = join(ws.path, 'qa', 'e2e', 'bad-slice');
    mkdirSync(dirname(slicePath), { recursive: true });
    writeFileSync(slicePath, 'not a dir', 'utf8');
    const { stdout, stderr, exitCode } = await runCli(
      ['--slice', 'bad-slice', '--project', ws.path],
      false
    );
    expect(exitCode).toBe(1);
    expect(stdout).toEqual([]);
    expect(stderr[0]).toContain('E2E_VERIFY_FAILED:');
    expect(stderr[1]).toContain('- ');
  });
});
