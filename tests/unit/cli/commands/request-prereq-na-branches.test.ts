// tests/unit/cli/commands/request-prereq-na-branches.test.ts
//
// Branch coverage for `peaks request prereq-na`: session resolution from an
// explicit flag or canonical binding, invalid session segments, absent
// withdrawals, non-JSON output, input validation refusals and an unexpected
// storage failure.

import { Command } from 'commander';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, withEnv } from '../../_setup/io.js';
import { registerRequestPrereqNaCommand } from '../../../../src/cli/commands/request-prereq-na-command.js';
import { getSessionDir } from '../../../../src/services/session/getSessionDir.js';

declareDimensions('tests/unit/cli/commands/request-prereq-na-branches.test.ts', [
  'render',
  'behavior',
  'integration',
  'a11y'
]);

const SID = '2026-12-22-session-prereq-na-branches';
const RID = '2026-12-22-governance-branch';
const PREREQ = 'mut/mut-report.json';

let root: string;
let savedExitCode: string | number | null | undefined;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'peaks-prereq-na-branches-'));
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  withEnv('PEAKS_CALLER_ID', undefined);
  withEnv('CLAUDE_CODE_SESSION_ID', undefined);
});

afterEach(() => {
  process.exitCode = savedExitCode;
  rmSync(root, { recursive: true, force: true });
});

async function runPrereqNa(
  args: readonly string[],
  json = true
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  process.exitCode = 0;
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  const request = program.command('request');
  registerRequestPrereqNaCommand(request, io);
  await program.parseAsync(['request', 'prereq-na', ...args, ...(json ? ['--json'] : [])], {
    from: 'user'
  });
  return {
    stdout: captured.text(),
    stderr: captured.stderrText(),
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0
  };
}

function storePath(sessionId = SID): string {
  return join(getSessionDir(root, sessionId), 'prereq-na', `${RID}.json`);
}

function writeBinding(sessionId: string): void {
  const dir = join(root, '.peaks', '_runtime');
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, 'session.json'),
    JSON.stringify({ sessionId, projectRoot: root }),
    'utf8'
  );
}

describe('behavior — session resolution and record/withdraw modes', () => {
  it('when --session-id is not a single segment, should refuse with SESSION_ID_REQUIRED', async () => {
    // given: a traversal-looking explicit session id
    // when: a record is attempted
    // then: the command refuses before writing anything
    const run = await runPrereqNa([
      '--rid',
      RID,
      '--prereq',
      PREREQ,
      '--reason',
      'why',
      '--project',
      root,
      '--session-id',
      '../escape'
    ]);

    expect(run.exitCode).toBe(1);
    expect(JSON.parse(run.stdout)).toMatchObject({
      ok: false,
      code: 'SESSION_ID_REQUIRED',
      data: { project: root }
    });
    expect(existsSync(join(root, '.peaks'))).toBe(false);
  });

  it('when no session id is supplied and no binding exists, should refuse with SESSION_ID_REQUIRED', async () => {
    // given: a project with no canonical session binding
    // when: a record is attempted without --session-id
    // then: the command refuses with the session code
    const run = await runPrereqNa([
      '--rid',
      RID,
      '--prereq',
      PREREQ,
      '--reason',
      'why',
      '--project',
      root
    ]);

    expect(run.exitCode).toBe(1);
    expect(JSON.parse(run.stdout)).toMatchObject({ ok: false, code: 'SESSION_ID_REQUIRED' });
  });

  it('when a canonical binding exists, should record under the bound session id', async () => {
    // given: a project bound to SID through .peaks/_runtime/session.json
    // when: a record is attempted without --session-id
    // then: the record lands in the bound session tree
    writeBinding(SID);

    const run = await runPrereqNa([
      '--rid',
      RID,
      '--prereq',
      `  ${PREREQ}  `,
      '--reason',
      '  because  ',
      '--project',
      root
    ]);

    expect(run.exitCode).toBe(0);
    const envelope = JSON.parse(run.stdout) as {
      ok: boolean;
      data: { action: string; sessionId: string; prereq: string; reason: string };
    };
    expect(envelope.ok).toBe(true);
    expect(envelope.data).toMatchObject({
      action: 'recorded',
      sessionId: SID,
      prereq: PREREQ,
      reason: 'because'
    });
    expect(existsSync(storePath(SID))).toBe(true);
  });

  it('when the canonical binding has an unsafe session id, should refuse with SESSION_ID_REQUIRED', async () => {
    // given: a session.json whose session id is not a single path segment
    // when: a record is attempted without --session-id
    // then: the bound id is rejected
    writeBinding('../escape');

    const run = await runPrereqNa([
      '--rid',
      RID,
      '--prereq',
      PREREQ,
      '--reason',
      'because',
      '--project',
      root
    ]);

    expect(run.exitCode).toBe(1);
    expect(JSON.parse(run.stdout)).toMatchObject({ ok: false, code: 'SESSION_ID_REQUIRED' });
  });

  it('when withdrawing a prerequisite that was never recorded, should report absent without failing', async () => {
    // given: a valid session with no stored N/A record
    // when: --withdraw runs
    // then: the envelope reports absent with a no-op next action and exit 0
    const run = await runPrereqNa([
      '--rid',
      RID,
      '--prereq',
      PREREQ,
      '--project',
      root,
      '--session-id',
      SID,
      '--withdraw'
    ]);

    expect(run.exitCode).toBe(0);
    expect(JSON.parse(run.stdout)).toMatchObject({
      ok: true,
      data: { action: 'absent', rid: RID, prereq: PREREQ, sessionId: SID }
    });
    expect(JSON.parse(run.stdout).warnings.join('\n')).toContain('nothing changed');
  });
});

describe('render — human JSON output on record and withdraw', () => {
  it('when recording without --json, should print the pretty envelope data with a trimmed reason', async () => {
    // given: a valid session and no --json flag
    // when: the record command runs
    // then: the pretty data envelope reports the recorded entry and exit 0
    const run = await runPrereqNa(
      [
        '--rid',
        RID,
        '--prereq',
        PREREQ,
        '--reason',
        '  trimmed reason  ',
        '--project',
        root,
        '--session-id',
        SID
      ],
      false
    );

    expect(run.exitCode).toBe(0);
    expect(JSON.parse(run.stdout)).toMatchObject({
      action: 'recorded',
      prereq: PREREQ,
      reason: 'trimmed reason',
      sessionId: SID
    });
    const stored = JSON.parse(readFileSync(storePath(SID), 'utf8')) as {
      entries: Array<{ reason: string }>;
    };
    expect(stored.entries[0]?.reason).toBe('trimmed reason');
  });

  it('when withdrawing a recorded prerequisite without --json, should print the withdrawn envelope', async () => {
    // given: one recorded prerequisite
    // when: it is withdrawn with no --json flag
    // then: the output names the withdrawal and the store file is removed
    await runPrereqNa([
      '--rid',
      RID,
      '--prereq',
      PREREQ,
      '--reason',
      'temporary',
      '--project',
      root,
      '--session-id',
      SID
    ]);

    const run = await runPrereqNa(
      ['--rid', RID, '--prereq', PREREQ, '--project', root, '--session-id', SID, '--withdraw'],
      false
    );

    expect(run.exitCode).toBe(0);
    expect(JSON.parse(run.stdout)).toMatchObject({ action: 'withdrawn', prereq: PREREQ });
    expect(existsSync(storePath(SID))).toBe(false);
  });
});

describe('a11y — validation refusals and storage failures', () => {
  it('when the prerequisite path is unsafe, should refuse with PREREQ_NA_INVALID_INPUT', async () => {
    // given: a traversal prerequisite path
    // when: a record is attempted
    // then: the input error is mapped to the stable invalid-input code
    const run = await runPrereqNa([
      '--rid',
      RID,
      '--prereq',
      '../escape.json',
      '--reason',
      'because',
      '--project',
      root,
      '--session-id',
      SID
    ]);

    expect(run.exitCode).toBe(1);
    expect(JSON.parse(run.stdout)).toMatchObject({
      ok: false,
      code: 'PREREQ_NA_INVALID_INPUT',
      message: expect.stringContaining('Invalid prerequisite path')
    });
  });

  it('when the request id is malformed, should refuse with PREREQ_NA_INVALID_INPUT', async () => {
    // given: a request id containing a space and exclamation mark
    // when: a record is attempted
    // then: the store input error becomes the invalid-input code
    const run = await runPrereqNa([
      '--rid',
      'bad id!',
      '--prereq',
      PREREQ,
      '--reason',
      'because',
      '--project',
      root,
      '--session-id',
      SID
    ]);

    expect(run.exitCode).toBe(1);
    expect(JSON.parse(run.stdout)).toMatchObject({
      ok: false,
      code: 'PREREQ_NA_INVALID_INPUT',
      message: expect.stringContaining('Invalid request id')
    });
  });

  it('when the store directory cannot be created, should refuse with PREREQ_NA_FAILED', async () => {
    // given: a file occupying the prereq-na directory path
    // when: a valid record is attempted
    // then: the unexpected filesystem error maps to the generic failure code
    const sessionDir = getSessionDir(root, SID);
    mkdirSync(sessionDir, { recursive: true });
    writeFileSync(join(sessionDir, 'prereq-na'), 'blocking file', 'utf8');

    const run = await runPrereqNa([
      '--rid',
      RID,
      '--prereq',
      PREREQ,
      '--reason',
      'because',
      '--project',
      root,
      '--session-id',
      SID
    ]);

    expect(run.exitCode).toBe(1);
    expect(JSON.parse(run.stdout)).toMatchObject({
      ok: false,
      code: 'PREREQ_NA_FAILED',
      data: { rid: RID, prereq: PREREQ }
    });
  });

  it('when a refusal is printed without --json, should write the code and message to stderr', async () => {
    // given: a recording attempt with no reason and no --json flag
    // when: the command runs
    // then: stderr carries the stable code line and the process exits 1
    const run = await runPrereqNa(
      ['--rid', RID, '--prereq', PREREQ, '--project', root, '--session-id', SID],
      false
    );

    expect(run.exitCode).toBe(1);
    expect(run.stdout).toBe('');
    expect(run.stderr).toContain('PREREQ_NA_REASON_REQUIRED:');
    expect(run.stderr).toContain('--reason must not be empty');
  });
});
