// tests/unit/cli/commands/outer-cache-commands.test.ts
//
// `peaks outer-cache write|read` through the registered Commander surface:
// env precedence, project-root discovery, atomic write failures, cache-read
// validation branches and both JSON / human render paths.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { Command } from 'commander';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, withEnv } from '../../_setup/io.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';

declareDimensions('tests/unit/cli/commands/outer-cache-commands.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const atomicControl = vi.hoisted(() => ({
  impl: null as null | ((path: string, value: unknown) => void)
}));

vi.mock('../../../../src/services/ide/shared/atomic-json.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/ide/shared/atomic-json.js')>();
  return {
    ...actual,
    atomicWriteJson: (filePath: string, value: unknown): void => {
      if (atomicControl.impl !== null) {
        atomicControl.impl(filePath, value);
        return;
      }
      actual.atomicWriteJson(filePath, value);
    }
  };
});

import { registerOuterCacheCommands } from '../../../../src/cli/commands/outer-cache-commands.js';

type Envelope = {
  ok: boolean;
  command: string;
  code?: string;
  message?: string;
  data: Record<string, unknown>;
  nextActions: string[];
};

const CACHE_PARTS = ['.peaks', '_runtime', '.outer-session-cache.json'] as const;

function cachePathOf(root: string): string {
  return join(root, ...CACHE_PARTS);
}

async function runOuter(args: string[]): Promise<{
  stdout: string;
  stderr: string;
  exitCode: number | undefined;
}> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  program.configureOutput({
    writeOut: (text) => io.stdout(text),
    writeErr: (text) => io.stderr(text)
  });
  registerOuterCacheCommands(program, io);
  process.exitCode = 0;
  await program.parseAsync(['outer-cache', ...args], { from: 'user' });
  return {
    stdout: captured.text(),
    stderr: captured.stderrText(),
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : undefined
  };
}

describe('peaks outer-cache commands', () => {
  const ws = withTmpWorkspacePerTest('peaks-outer-cache-cmd-');

  afterEach(() => {
    atomicControl.impl = null;
    process.exitCode = undefined;
  });

  it('when PEAKS_OUTER_SESSION_ID is set, should write the cache file and return its path', async () => {
    // given: a temp project and the PEAKS env var set to an outer session id
    // when: outer-cache write runs with --json and --project
    // then: the file is written with the payload and the success envelope reports it
    const root = ws().path;
    withEnv('PEAKS_OUTER_SESSION_ID', 'outer-1');
    withEnv('CLAUDE_CODE_SESSION_ID', undefined);
    const result = await runOuter(['write', '--project', root, '--json']);
    const envelope = JSON.parse(result.stdout) as Envelope;
    expect(result.exitCode).toBe(0);
    expect(result.stderr).toBe('');
    expect(envelope).toMatchObject({
      ok: true,
      command: 'outer-cache.write',
      data: {
        written: true,
        projectRoot: root,
        outerSessionId: 'outer-1',
        cachePath: cachePathOf(root)
      }
    });
    expect(existsSync(cachePathOf(root))).toBe(true);
    const payload = JSON.parse(readFileSync(cachePathOf(root), 'utf8')) as {
      outerSessionId: string;
    };
    expect(payload.outerSessionId).toBe('outer-1');
  });

  it('when PEAKS is empty and CLAUDE_CODE_SESSION_ID is set, should fall back and use the cwd project root', async () => {
    // given: an empty PEAKS value, a Claude session id and a .git marker in cwd
    // when: outer-cache write runs without --project
    // then: the Claude id is written under the cwd project root
    const root = ws().path;
    mkdirSync(join(root, '.git'), { recursive: true });
    withEnv('PEAKS_OUTER_SESSION_ID', '');
    withEnv('CLAUDE_CODE_SESSION_ID', 'claude-1');
    const result = await runOuter(['write', '--json']);
    const envelope = JSON.parse(result.stdout) as Envelope;
    expect(result.exitCode).toBe(0);
    expect(envelope.data.outerSessionId).toBe('claude-1');
    expect(String(envelope.data.projectRoot).toLowerCase()).toBe(root.toLowerCase());
    expect(existsSync(cachePathOf(root))).toBe(true);
  });

  it('when neither env var holds a value, should refuse with OUTER_CACHE_NO_ENV and exit 1', async () => {
    // given: no PEAKS value and an empty Claude session id
    // when: outer-cache write runs from a cwd with no project marker
    // then: the write is refused and the cwd is reported as the project root
    const root = ws().path;
    withEnv('PEAKS_OUTER_SESSION_ID', undefined);
    withEnv('CLAUDE_CODE_SESSION_ID', '');
    const result = await runOuter(['write', '--json']);
    const envelope = JSON.parse(result.stdout) as Envelope;
    expect(result.exitCode).toBe(1);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('OUTER_CACHE_NO_ENV');
    expect(envelope.data).toMatchObject({ written: false, cachePath: cachePathOf(root) });
    expect(String(envelope.data.projectRoot).toLowerCase()).toBe(root.toLowerCase());
    expect(envelope.nextActions).toHaveLength(2);
  });

  it('when atomicWriteJson throws an Error, should report OUTER_CACHE_WRITE_FAILED and exit 1', async () => {
    // given: a configured atomic write that throws an Error
    // when: outer-cache write runs with --json
    // then: the failure envelope carries the message and the outer id
    const root = ws().path;
    withEnv('PEAKS_OUTER_SESSION_ID', 'outer-fail');
    atomicControl.impl = () => {
      throw new Error('disk full');
    };
    const result = await runOuter(['write', '--project', root, '--json']);
    const envelope = JSON.parse(result.stdout) as Envelope;
    expect(result.exitCode).toBe(1);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('OUTER_CACHE_WRITE_FAILED');
    expect(envelope.message).toContain('disk full');
    expect(envelope.data.outerSessionId).toBe('outer-fail');
  });

  it('when atomicWriteJson throws a non-Error value, should still stringify the failure message', async () => {
    // given: an atomic write that throws a plain string
    // when: outer-cache write runs with --json
    // then: the failure message names the string and the exit code is 1
    const root = ws().path;
    withEnv('PEAKS_OUTER_SESSION_ID', 'outer-string-fail');
    atomicControl.impl = () => {
      throw 'plain failure';
    };
    const result = await runOuter(['write', '--project', root, '--json']);
    const envelope = JSON.parse(result.stdout) as Envelope;
    expect(result.exitCode).toBe(1);
    expect(envelope.code).toBe('OUTER_CACHE_WRITE_FAILED');
    expect(envelope.message).toContain('plain failure');
  });

  it('when the cache file is absent, should report missing with recovery actions', async () => {
    // given: a temp project with no outer-session cache file
    // when: outer-cache read runs with --json
    // then: the envelope reports missing=true and two next actions
    const root = ws().path;
    const result = await runOuter(['read', '--project', root, '--json']);
    const envelope = JSON.parse(result.stdout) as Envelope;
    expect(result.exitCode).toBe(0);
    expect(envelope).toMatchObject({
      ok: true,
      command: 'outer-cache.read',
      data: { missing: true, projectRoot: root, cachePath: cachePathOf(root) }
    });
    expect(envelope.nextActions).toHaveLength(2);
  });

  it('when --project is omitted, should resolve the read root from cwd with and without a git marker', async () => {
    // given: a valid cache under the temp cwd, first without and then with a .git marker
    // when: outer-cache read runs with --json and no --project twice
    // then: both report the cwd project root and the stored outer session id
    const root = ws().path;
    mkdirSync(join(root, '.peaks', '_runtime'), { recursive: true });
    writeFileSync(
      cachePathOf(root),
      JSON.stringify({ outerSessionId: 'sid-cwd', capturedAt: '2026-02-02T00:00:00.000Z' }),
      'utf8'
    );
    const bare = JSON.parse((await runOuter(['read', '--json'])).stdout) as Envelope;
    mkdirSync(join(root, '.git'), { recursive: true });
    const marked = JSON.parse((await runOuter(['read', '--json'])).stdout) as Envelope;
    expect(bare.data.outerSessionId).toBe('sid-cwd');
    expect(marked.data.outerSessionId).toBe('sid-cwd');
    expect(String(bare.data.projectRoot).toLowerCase()).toBe(root.toLowerCase());
    expect(String(marked.data.projectRoot).toLowerCase()).toBe(root.toLowerCase());
  });

  it('when the cache file is valid, should return the stored id and capturedAt in JSON and human modes', async () => {
    // given: a cache file with a valid outer session id and timestamp
    // when: outer-cache read runs once with --json and once without
    // then: both report the stored fields and the human mode adds the next line
    const root = ws().path;
    mkdirSync(join(root, '.peaks', '_runtime'), { recursive: true });
    writeFileSync(
      cachePathOf(root),
      JSON.stringify({ outerSessionId: 'sid-valid', capturedAt: '2026-01-01T00:00:00.000Z' }),
      'utf8'
    );
    const jsonRun = await runOuter(['read', '--project', root, '--json']);
    const envelope = JSON.parse(jsonRun.stdout) as Envelope;
    expect(envelope.data).toMatchObject({
      missing: false,
      outerSessionId: 'sid-valid',
      capturedAt: '2026-01-01T00:00:00.000Z'
    });
    const humanRun = await runOuter(['read', '--project', root]);
    expect(humanRun.stdout).toContain('sid-valid');
    expect(humanRun.stdout).toContain('next: outer-session-id resolved: sid-valid');
  });

  it('when the cache JSON is malformed or missing fields, should treat each as absent', async () => {
    // given: a series of malformed and partial cache payloads
    // when: outer-cache read runs for each payload
    // then: every one reports missing=true rather than throwing
    const root = ws().path;
    mkdirSync(join(root, '.peaks', '_runtime'), { recursive: true });
    const badPayloads = [
      'not json',
      'null',
      '"text"',
      JSON.stringify({ outerSessionId: 123, capturedAt: 'x' }),
      JSON.stringify({ outerSessionId: '', capturedAt: 'x' }),
      JSON.stringify({ outerSessionId: 'ok' }),
      JSON.stringify({ outerSessionId: 'ok', capturedAt: 5 })
    ];
    for (const payload of badPayloads) {
      writeFileSync(cachePathOf(root), payload, 'utf8');
      const result = await runOuter(['read', '--project', root, '--json']);
      const envelope = JSON.parse(result.stdout) as Envelope;
      expect(envelope.data.missing).toBe(true);
    }
  });

  it('when the cache path is a directory, should treat the read as missing instead of throwing', async () => {
    // given: a directory sitting where the cache file belongs
    // when: outer-cache read runs with --json
    // then: the IO error is folded into missing=true
    const root = ws().path;
    mkdirSync(cachePathOf(root), { recursive: true });
    const result = await runOuter(['read', '--project', root, '--json']);
    const envelope = JSON.parse(result.stdout) as Envelope;
    expect(envelope.ok).toBe(true);
    expect(envelope.data.missing).toBe(true);
  });
});
