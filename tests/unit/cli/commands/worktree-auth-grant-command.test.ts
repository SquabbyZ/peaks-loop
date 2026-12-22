// tests/unit/cli/commands/worktree-auth-grant-command.test.ts
//
// `peaks worktree auth grant` through the registered subcommand: operation
// and reason validation, TTL parsing, single-use vs multi-use grants,
// request-id / prompt-hash shaping, session resolution precedence, the
// written authorization file, and the caught-failure envelope.
//
// Dimensions covered: behavior, render, integration, a11y.

import { readFileSync } from 'node:fs';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, withEnv, type CapturedIo } from '../../_setup/io.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';

import { registerWorktreeAuthGrantCommand } from '../../../../src/cli/commands/worktree-auth-grant-command.js';
import { worktreeAuthFilePath } from '../../../../src/services/hooks/worktree-authorization-file.js';

declareDimensions('tests/unit/cli/commands/worktree-auth-grant-command.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

type Envelope = {
  ok: boolean;
  command?: string;
  code?: string;
  message?: string;
  data: Record<string, unknown>;
  nextActions: string[];
};

type GrantData = {
  sessionId: string;
  projectRoot: string;
  ttlMs: number;
  file: string;
  authorization: {
    operation: string;
    reason: string;
    promptHash: string | null;
    requestId: string | null;
    issuedAt: string;
    expiresAt: string;
    consume: boolean;
    consumed: boolean;
  };
};

let ws: TmpWorkspace;
let savedExitCode: typeof process.exitCode;

beforeEach(() => {
  ws = useTmpWorkspace('peaks-wt-grant-');
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  withEnv('PEAKS_SESSION_ID', undefined);
});

afterEach(() => {
  process.exitCode = savedExitCode;
  cleanupTmpWorkspace();
});

async function runGrant(args: readonly string[]): Promise<CapturedIo> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  const auth = program.command('worktree').command('auth');
  registerWorktreeAuthGrantCommand(auth, io, 300000);
  await program.parseAsync(['worktree', 'auth', 'grant', ...args], { from: 'user' });
  return captured;
}

function envelopeOf(captured: CapturedIo): Envelope {
  return JSON.parse(captured.text()) as Envelope;
}

function grantData(captured: CapturedIo): GrantData {
  return envelopeOf(captured).data as unknown as GrantData;
}

function readGrants(sessionId: string): {
  schemaVersion: number;
  sessionId: string;
  grants: GrantData['authorization'][];
} {
  const path = worktreeAuthFilePath(ws.path, sessionId);
  return JSON.parse(readFileSync(path, 'utf8')) as {
    schemaVersion: number;
    sessionId: string;
    grants: GrantData['authorization'][];
  };
}

describe('(a11y) validation refusals before writing', () => {
  it('when the operation is unknown, should refuse with INVALID_OPERATION in both render modes', async () => {
    // given: an operation outside the allowed list
    // when: grant runs with JSON and then with text output
    // then: both report INVALID_OPERATION, exit 1 and write no file
    const jsonRun = await runGrant([
      '--operation',
      'bogus',
      '--reason',
      'user said so',
      '--session',
      'sid-bad-op',
      '--project',
      ws.path,
      '--json'
    ]);
    const envelope = envelopeOf(jsonRun);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('INVALID_OPERATION');
    expect(envelope.message).toContain('git-worktree');
    expect(envelope.data).toEqual({ operation: 'bogus' });
    expect(envelope.nextActions).toEqual(['Re-run with a valid --operation value.']);
    expect(process.exitCode).toBe(1);

    process.exitCode = 0;
    const textRun = await runGrant([
      '--operation',
      'bogus',
      '--reason',
      'user said so',
      '--session',
      'sid-bad-op',
      '--project',
      ws.path
    ]);
    expect(textRun.stderrText()).toContain('INVALID_OPERATION:');
    expect(textRun.stdout).toEqual([]);
    expect(process.exitCode).toBe(1);
  });

  it('when the reason is whitespace-only, should refuse with EMPTY_REASON', async () => {
    // given: a valid operation and a blank reason
    // when: grant runs with JSON output
    // then: the refusal is EMPTY_REASON and exit 1
    const captured = await runGrant([
      '--operation',
      'git-worktree',
      '--reason',
      '   ',
      '--session',
      'sid-empty',
      '--project',
      ws.path,
      '--json'
    ]);
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('EMPTY_REASON');
    expect(envelope.data).toEqual({ reason: '   ' });
    expect(process.exitCode).toBe(1);
  });

  it('when the TTL is not a positive integer, should refuse with INVALID_TTL', async () => {
    // given: invalid TTL spellings
    // when: grant runs with JSON output for each spelling
    // then: each is refused with INVALID_TTL and exit 1
    for (const ttl of ['abc', '0', '-5']) {
      process.exitCode = 0;
      const captured = await runGrant([
        '--operation',
        'git-worktree',
        '--reason',
        'user said so',
        '--ttl',
        ttl,
        '--session',
        `sid-ttl-${ttl}`,
        '--project',
        ws.path,
        '--json'
      ]);
      const envelope = envelopeOf(captured);
      expect(envelope.ok).toBe(false);
      expect(envelope.code).toBe('INVALID_TTL');
      expect(envelope.data).toEqual({ ttl });
      expect(process.exitCode).toBe(1);
    }
  });
});

describe('(behavior) grant shaping and authorization file writing', () => {
  it('when no ttl, multi, request-id or prompt-hash is passed, should write a default single-use grant', async () => {
    // given: a valid operation, reason, session and project
    // when: grant runs with JSON output
    // then: the default TTL is used, the grant is single-use, and the file holds one grant
    const captured = await runGrant([
      '--operation',
      'git-worktree',
      '--reason',
      'user approved the worktree',
      '--session',
      'sid-default',
      '--project',
      ws.path,
      '--json'
    ]);
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('worktree.auth.grant');
    const data = grantData(captured);
    expect(data.sessionId).toBe('sid-default');
    expect(data.projectRoot).toBe(ws.path);
    expect(data.ttlMs).toBe(300000);
    expect(data.file).toBe('.peaks/_runtime/sid-default/worktree-auth.json');
    expect(data.authorization).toMatchObject({
      operation: 'git-worktree',
      reason: 'user approved the worktree',
      promptHash: null,
      requestId: null,
      consume: true,
      consumed: false
    });
    const ttl =
      new Date(data.authorization.expiresAt).getTime() -
      new Date(data.authorization.issuedAt).getTime();
    expect(ttl).toBe(300000);
    expect(envelope.nextActions).toHaveLength(2);
    const file = readGrants('sid-default');
    expect(file.schemaVersion).toBe(1);
    expect(file.sessionId).toBe('sid-default');
    expect(file.grants).toHaveLength(1);
    expect(file.grants[0]?.reason).toBe('user approved the worktree');
  });

  it('when multi, ttl, request-id and a valid prompt-hash are passed, should carry them through', async () => {
    // given: a multi-use grant with a custom TTL, request id and hex prompt prefix
    // when: grant runs with JSON output
    // then: the authorization has consume false and all three values recorded
    const captured = await runGrant([
      '--operation',
      'agent-isolation-worktree',
      '--reason',
      'user wants multi-use',
      '--ttl',
      '1234',
      '--multi',
      '--request-id',
      'req-7',
      '--prompt-hash',
      'deadbeef',
      '--session',
      'sid-multi',
      '--project',
      ws.path,
      '--json'
    ]);
    const data = grantData(captured);
    expect(data.ttlMs).toBe(1234);
    expect(data.authorization).toMatchObject({
      operation: 'agent-isolation-worktree',
      reason: 'user wants multi-use',
      promptHash: 'deadbeef',
      requestId: 'req-7',
      consume: false,
      consumed: false
    });
    expect(readGrants('sid-multi').grants).toHaveLength(1);
  });

  it('when prompt-hash is invalid, should record null for it', async () => {
    // given: a non-hex prompt hash value
    // when: grant runs with JSON output
    // then: promptHash is null while the rest of the grant is recorded
    const captured = await runGrant([
      '--operation',
      'git-stash-mutating',
      '--reason',
      'user approved stash',
      '--prompt-hash',
      'ZZZZ',
      '--session',
      'sid-bad-hash',
      '--project',
      ws.path,
      '--json'
    ]);
    const data = grantData(captured);
    expect(data.authorization.promptHash).toBeNull();
    expect(data.authorization.operation).toBe('git-stash-mutating');
  });

  it('when --request-id is empty or --no-request-id is passed, should record null requestId', async () => {
    // given: one grant with an empty request id and one with --no-request-id
    // when: both run with JSON output
    // then: both record requestId null and write their grants
    const emptyRun = await runGrant([
      '--operation',
      'git-worktree',
      '--reason',
      'empty request id',
      '--request-id',
      '',
      '--session',
      'sid-empty-rid',
      '--project',
      ws.path,
      '--json'
    ]);
    expect(grantData(emptyRun).authorization.requestId).toBeNull();

    const noRidRun = await runGrant([
      '--operation',
      'git-worktree',
      '--reason',
      'explicit no request id',
      '--no-request-id',
      '--session',
      'sid-no-rid',
      '--project',
      ws.path,
      '--json'
    ]);
    expect(grantData(noRidRun).authorization.requestId).toBeNull();
    expect(readGrants('sid-no-rid').grants).toHaveLength(1);
  });
});

describe('(integration) session and project-root resolution', () => {
  it('when --session is absent, should prefer PEAKS_SESSION_ID then unknown-sid', async () => {
    // given: a project with no session binding, tested with and without PEAKS_SESSION_ID
    // when: grant runs without --session in each environment
    // then: the env value wins first and the unknown fallback is used second
    withEnv('PEAKS_SESSION_ID', 'env-sid');
    const envRun = await runGrant([
      '--operation',
      'git-worktree',
      '--reason',
      'env session',
      '--project',
      ws.path,
      '--json'
    ]);
    expect(grantData(envRun).sessionId).toBe('env-sid');
    expect(readGrants('env-sid').grants).toHaveLength(1);

    withEnv('PEAKS_SESSION_ID', undefined);
    const fallbackRun = await runGrant([
      '--operation',
      'git-worktree',
      '--reason',
      'unknown session',
      '--project',
      ws.path,
      '--json'
    ]);
    expect(grantData(fallbackRun).sessionId).toBe('unknown-sid');
  });

  it('when --project is omitted, should resolve the project root from the cwd', async () => {
    // given: a temp workspace as cwd with no project flag
    // when: grant runs with an explicit session
    // then: the envelope records the cwd as projectRoot
    const previous = process.cwd();
    process.chdir(ws.path);
    try {
      const captured = await runGrant([
        '--operation',
        'git-worktree',
        '--reason',
        'cwd project',
        '--session',
        'sid-cwd',
        '--json'
      ]);
      expect(grantData(captured).projectRoot).toBe(ws.path);
    } finally {
      process.chdir(previous);
    }
  });
});

describe('(a11y) caught write failures', () => {
  it('when the session id is not a single path segment, should report GRANT_FAILED', async () => {
    // given: a session id containing a slash
    // when: grant runs with JSON and then text output
    // then: both report GRANT_FAILED with exit 1 and write nothing
    const jsonRun = await runGrant([
      '--operation',
      'git-worktree',
      '--reason',
      'bad session id',
      '--session',
      'bad/session',
      '--project',
      ws.path,
      '--json'
    ]);
    const envelope = envelopeOf(jsonRun);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('GRANT_FAILED');
    expect(envelope.message).toContain('Invalid session id');
    expect(envelope.data).toEqual({ operation: 'git-worktree' });
    expect(envelope.nextActions[0]).toContain('Re-run after fixing the failure');
    expect(process.exitCode).toBe(1);

    process.exitCode = 0;
    const textRun = await runGrant([
      '--operation',
      'git-worktree',
      '--reason',
      'bad session id',
      '--session',
      'bad/session',
      '--project',
      ws.path
    ]);
    expect(textRun.stderrText()).toContain('GRANT_FAILED:');
    expect(textRun.stdout).toEqual([]);
    expect(process.exitCode).toBe(1);
  });
});
