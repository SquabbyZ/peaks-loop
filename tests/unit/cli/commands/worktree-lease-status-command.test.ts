// tests/unit/cli/commands/worktree-lease-status-command.test.ts
//
// `peaks worktree lease-status` through the registered Commander command:
// live vs expired leases, worktree path diagnostics (directory, file, missing),
// missing and malformed lease refusals, invalid session failure handling and
// JSON/text output modes. Lease files are written in a temp workspace.

import { Command } from 'commander';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';
import { leaseFilePath, serializeLease, type WorktreeLease } from 'peaks-loop-workspace-runtime';
import { registerWorktreeLeaseStatusCommand } from '../../../../src/cli/commands/worktree-lease-status-command.js';
import { joinPathSession } from '../../../../src/cli/commands/worktree-lease-session.js';

declareDimensions('tests/unit/cli/commands/worktree-lease-status-command.test.ts', [
  'render',
  'behavior',
  'integration',
  'a11y'
]);

type Envelope = {
  ok: boolean;
  command?: string;
  code?: string;
  message?: string;
  data: Record<string, unknown>;
  warnings: string[];
  nextActions: string[];
};

let ws: TmpWorkspace;
let savedExitCode: string | number | null | undefined;

beforeEach(() => {
  ws = useTmpWorkspace('peaks-wt-lease-status-');
  savedExitCode = process.exitCode;
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  cleanupTmpWorkspace();
});

function leasePathFor(sessionId: string, leaseId: string): string {
  return leaseFilePath(joinPathSession(ws.path, sessionId), leaseId);
}

function makeLease(
  leaseId: string,
  path: string,
  overrides: Partial<WorktreeLease> = {}
): WorktreeLease {
  return {
    leaseId,
    rid: 'RID-1',
    role: 'rd',
    path,
    branch: `branch-${leaseId}`,
    createdAt: 1000,
    expiresAt: Date.now() + 600_000,
    purpose: 'status test',
    status: 'active',
    consumedBySubAgents: [],
    ...overrides
  };
}

function writeLease(sessionId: string, lease: WorktreeLease): void {
  const path = leasePathFor(sessionId, lease.leaseId);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, serializeLease(lease), 'utf8');
}

async function runStatus(args: readonly string[]): Promise<{
  captured: CapturedIo;
  exitCode: number;
}> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  const worktree = program.command('worktree');
  registerWorktreeLeaseStatusCommand(worktree, io);
  process.exitCode = 0;
  await program.parseAsync(['worktree', 'lease-status', ...args], { from: 'user' });
  return {
    captured,
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0
  };
}

function envelopeOf(captured: CapturedIo): Envelope {
  return JSON.parse(captured.text()) as Envelope;
}

describe('(render) lease-status success envelopes', () => {
  it('when a live lease path is a directory, should report live true and dir diagnostics', async () => {
    // given: an active unexpired lease whose worktree path exists as a directory
    // when: lease-status runs with --json and then without it
    // then: JSON reports live and dir diagnostics; text prints the data and next lines
    const sid = 'sid-live';
    const worktreePath = join(ws.path, 'worktree-dir');
    mkdirSync(worktreePath, { recursive: true });
    const lease = makeLease('lease-1', worktreePath);
    writeLease(sid, lease);

    const jsonRun = await runStatus([
      '--lease-id',
      'lease-1',
      '--session',
      sid,
      '--project',
      ws.path,
      '--json'
    ]);
    expect(jsonRun.exitCode).toBe(0);
    expect(envelopeOf(jsonRun.captured)).toMatchObject({
      ok: true,
      command: 'worktree.lease-status',
      data: {
        sessionId: sid,
        projectRoot: ws.path,
        file: `.peaks/_runtime/${sid}/worktree-leases/lease-1.json`,
        lease,
        live: true,
        diagnostics: { pathExists: true, pathIsDirectory: true }
      }
    });
    expect(envelopeOf(jsonRun.captured).nextActions[1]).toBe(
      `Worktree path ${worktreePath} exists (dir).`
    );

    const textRun = await runStatus([
      '--lease-id',
      'lease-1',
      '--session',
      sid,
      '--project',
      ws.path
    ]);
    expect(textRun.exitCode).toBe(0);
    expect(textRun.captured.text()).toContain('"live": true');
    expect(textRun.captured.text()).toContain('next: Lease lease-1 is LIVE');
    expect(textRun.captured.text()).toContain(`Worktree path ${worktreePath} exists (dir).`);
  });

  it('when a lease is expired and its path is missing, should report not live and MISSING', async () => {
    // given: an active-status lease past its expiry whose path does not exist
    // when: lease-status runs with --json
    // then: live is false and the diagnostics say the path is missing
    const sid = 'sid-expired';
    const worktreePath = join(ws.path, 'missing-worktree');
    writeLease(sid, makeLease('lease-2', worktreePath, { expiresAt: Date.now() - 1_000 }));

    const { captured, exitCode } = await runStatus([
      '--lease-id',
      'lease-2',
      '--session',
      sid,
      '--project',
      ws.path,
      '--json'
    ]);

    expect(exitCode).toBe(0);
    const envelope = envelopeOf(captured);
    expect(envelope.data['live']).toBe(false);
    expect(envelope.data['diagnostics']).toMatchObject({
      pathExists: false,
      pathIsDirectory: false
    });
    expect(envelope.nextActions[0]).toContain('NOT LIVE');
    expect(envelope.nextActions[1]).toBe(`Worktree path ${worktreePath} MISSING.`);
  });

  it('when the lease path exists as a file, should report it exists but is not a dir', async () => {
    // given: an active lease whose path is a regular file
    // when: lease-status runs with --json
    // then: pathExists is true, pathIsDirectory is false and the action says NOT a dir
    const sid = 'sid-file';
    const worktreePath = join(ws.path, 'not-a-dir');
    writeFileSync(worktreePath, 'file content', 'utf8');
    writeLease(sid, makeLease('lease-3', worktreePath));

    const { captured, exitCode } = await runStatus([
      '--lease-id',
      'lease-3',
      '--session',
      sid,
      '--project',
      ws.path,
      '--json'
    ]);

    expect(exitCode).toBe(0);
    const envelope = envelopeOf(captured);
    expect(envelope.data['diagnostics']).toMatchObject({
      pathExists: true,
      pathIsDirectory: false
    });
    expect(envelope.nextActions[1]).toBe(`Worktree path ${worktreePath} exists (NOT a dir).`);
  });
});

describe('(behavior) lease file loading failures', () => {
  it('when the lease file is missing, should report LEASE_NOT_FOUND in both modes', async () => {
    // given: a session with no lease file for the requested id
    // when: lease-status runs with --json and then without it
    // then: both report LEASE_NOT_FOUND with the missing hint and exit 1
    const jsonRun = await runStatus([
      '--lease-id',
      'missing',
      '--session',
      'sid-empty',
      '--project',
      ws.path,
      '--json'
    ]);
    expect(jsonRun.exitCode).toBe(1);
    expect(envelopeOf(jsonRun.captured)).toMatchObject({
      ok: false,
      command: 'worktree.lease-status',
      code: 'LEASE_NOT_FOUND',
      data: { leaseId: 'missing', file: leasePathFor('sid-empty', 'missing') },
      nextActions: ['Run `peaks worktree list` to inspect available leases.']
    });

    const textRun = await runStatus([
      '--lease-id',
      'missing',
      '--session',
      'sid-empty',
      '--project',
      ws.path
    ]);
    expect(textRun.exitCode).toBe(1);
    expect(textRun.captured.stdout).toEqual([]);
    expect(textRun.captured.stderrText()).toContain('LEASE_NOT_FOUND:');
    expect(textRun.captured.stderrText()).toContain(
      '- Run `peaks worktree list` to inspect available leases.'
    );
  });

  it('when the lease file is malformed JSON, should report LEASE_FILE_INVALID', async () => {
    // given: a lease file containing invalid JSON
    // when: lease-status runs with --json
    // then: the envelope reports LEASE_FILE_INVALID and the invalid-lease hint, exit 1
    const sid = 'sid-invalid';
    const path = leasePathFor(sid, 'bad-lease');
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, '{not-json', 'utf8');

    const { captured, exitCode } = await runStatus([
      '--lease-id',
      'bad-lease',
      '--session',
      sid,
      '--project',
      ws.path,
      '--json'
    ]);

    expect(exitCode).toBe(1);
    expect(envelopeOf(captured)).toMatchObject({
      ok: false,
      command: 'worktree.lease-status',
      code: 'LEASE_FILE_INVALID',
      data: { leaseId: 'bad-lease', file: path },
      nextActions: ['Delete the malformed lease file manually and re-spawn.']
    });
  });
});

describe('(a11y) STATUS_FAILED envelope and exit code', () => {
  it('when the session id is not a path segment, should report STATUS_FAILED in both modes', async () => {
    // given: an invalid session id containing a slash
    // when: lease-status runs with --json and then without it
    // then: both print STATUS_FAILED, name the lease and session, and exit 1
    const jsonRun = await runStatus([
      '--lease-id',
      'lease-x',
      '--session',
      'bad/sid',
      '--project',
      ws.path,
      '--json'
    ]);
    expect(jsonRun.exitCode).toBe(1);
    expect(envelopeOf(jsonRun.captured)).toMatchObject({
      ok: false,
      command: 'worktree.lease-status',
      code: 'STATUS_FAILED',
      data: { leaseId: 'lease-x', sessionId: 'bad/sid' },
      nextActions: ['Re-run after fixing the failure (see cause in the error message).']
    });
    expect(envelopeOf(jsonRun.captured).message).toContain('Invalid session id');

    const textRun = await runStatus([
      '--lease-id',
      'lease-x',
      '--session',
      'bad/sid',
      '--project',
      ws.path
    ]);
    expect(textRun.exitCode).toBe(1);
    expect(textRun.captured.stderrText()).toContain('STATUS_FAILED:');
    expect(textRun.captured.stderrText()).toContain(
      '- Re-run after fixing the failure (see cause in the error message).'
    );
  });
});
