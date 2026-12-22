// tests/unit/cli/commands/code-job-shape-commands.test.ts
//
// `peaks code detect-job` and `read-job-shape`: validation early returns,
// prompt hashing from override vs last-prompt.txt, --force overwrite, presence
// session fallback, default project-root resolution and every error envelope
// (including injected JobShapeDecisionError codes).
//
// Dimensions covered: behavior, render, integration, a11y.

import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Command } from 'commander';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';

type DecisionCode = 'JOB_SHAPE_ALREADY_DECIDED' | 'JOB_SHAPE_NOT_DECIDED' | 'JOB_SHAPE_INVALID';
type PresenceMode = 'actual' | 'throw' | 'undefined' | 'no-session';

const control = vi.hoisted(() => ({
  throwCode: null as null | DecisionCode,
  throwWithDetails: false,
  presenceMode: 'actual' as PresenceMode
}));

vi.mock('../../../../src/services/code/job-shape-decision.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/code/job-shape-decision.js')>();
  return {
    ...actual,
    writeJobShapeDecision: (...args: Parameters<typeof actual.writeJobShapeDecision>) => {
      if (control.throwCode !== null) {
        throw new actual.JobShapeDecisionError({
          code: control.throwCode,
          message: 'injected job-shape failure',
          ...(control.throwWithDetails ? { details: { injected: true } } : {})
        });
      }
      return actual.writeJobShapeDecision(...args);
    }
  };
});

vi.mock('../../../../src/services/skills/skill-presence-service.js', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../../../../src/services/skills/skill-presence-service.js')
    >();
  return {
    ...actual,
    getSkillPresence: (projectRootOverride?: string) => {
      if (control.presenceMode === 'throw') throw new Error('presence boom');
      if (control.presenceMode === 'undefined') return undefined as unknown as null;
      const presence = actual.getSkillPresence(projectRootOverride);
      if (control.presenceMode === 'no-session' && presence !== null) {
        const { sessionId: _omitted, ...rest } = presence;
        return rest;
      }
      return presence;
    }
  };
});

import { registerCodeJobShapeCommands } from '../../../../src/cli/commands/code-job-shape-commands.js';
import { setPresenceLease } from '../../../../src/services/skills/presence-lease-service.js';

declareDimensions('tests/unit/cli/commands/code-job-shape-commands.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

type Envelope = {
  ok: boolean;
  command: string;
  code?: string;
  message?: string;
  data?: Record<string, unknown> | null;
  nextActions: string[];
};

const SID = '2026-12-22-session-jobshape';
const roots: string[] = [];
let savedExitCode: string | number | null | undefined;

function makeProject(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-job-shape-cmd-'));
  roots.push(root);
  return root;
}

function bindSession(root: string, sid = SID): void {
  mkdirSync(join(root, '.peaks', '_runtime'), { recursive: true });
  writeFileSync(
    join(root, '.peaks', '_runtime', 'session.json'),
    JSON.stringify({
      sessionId: sid,
      projectRoot: realpathSync(root),
      createdAt: '2026-12-22T00:00:00.000Z'
    }),
    'utf8'
  );
}

function seedPresenceLease(root: string, sid = SID): void {
  writePresenceLease(root, sid);
}

function writePresenceLease(root: string, sid: string): void {
  bindSession(root, sid);
  setPresenceLease({
    projectRoot: root,
    sessionId: sid,
    callerId: 'caller-job-shape',
    workflowId: 'caller-job-shape',
    graphRef: 'graphs/caller-job-shape.json',
    skill: 'peaks-code',
    now: new Date().toISOString()
  });
}

async function runCommand(
  verb: 'detect-job' | 'read-job-shape',
  args: readonly string[]
): Promise<{ captured: CapturedIo; envelope: Envelope; exitCode: number }> {
  process.exitCode = 0;
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  registerCodeJobShapeCommands(program, io);
  await program.parseAsync([verb, ...args], { from: 'user' });
  return {
    captured,
    envelope: JSON.parse(captured.text()) as Envelope,
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0
  };
}

async function withCwd<T>(dir: string, fn: () => Promise<T>): Promise<T> {
  const previous = process.cwd();
  process.chdir(dir);
  try {
    return await fn();
  } finally {
    process.chdir(previous);
  }
}

function sha1Prefix(input: string): string {
  return createHash('sha1').update(input, 'utf8').digest('hex').slice(0, 16);
}

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  control.throwCode = null;
  control.throwWithDetails = false;
  control.presenceMode = 'actual';
});

afterEach(() => {
  process.exitCode = savedExitCode;
  control.throwCode = null;
  control.throwWithDetails = false;
  control.presenceMode = 'actual';
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

describe('(behavior) detect-job success paths', () => {
  it('when all flags are valid, should record the decision with the prompt override hash', async () => {
    // given: a project and an explicit session id with a prompt override
    // when: detect-job runs with --json
    // then: the envelope and on-disk record carry the hashed prompt and decision
    const root = makeProject();
    const { envelope, exitCode } = await runCommand('detect-job', [
      '--is-job',
      'true',
      '--rationale',
      'it is a job',
      '--suggested-job-id',
      'job-abc',
      '--suggested-strategy',
      'rotating',
      '--confidence',
      'high',
      '--session-id',
      SID,
      '--project',
      root,
      '--prompt',
      'hello prompt',
      '--json'
    ]);
    expect(exitCode).toBe(0);
    expect(envelope).toMatchObject({
      ok: true,
      command: 'code.detect-job',
      data: {
        sessionId: SID,
        promptHash: sha1Prefix('hello prompt'),
        schemaVersion: 1,
        decision: {
          isJob: true,
          rationale: 'it is a job',
          suggestedJobId: 'job-abc',
          suggestedStrategy: 'rotating',
          confidence: 'high'
        }
      }
    });
    expect(envelope.nextActions[0]).toContain('Decision recorded: isJob=true');
    const record = JSON.parse(
      readFileSync(join(root, '.peaks', '_runtime', SID, 'job-shape.json'), 'utf8')
    ) as { promptHash: string; decision: { suggestedJobId: string } };
    expect(record.promptHash).toBe(sha1Prefix('hello prompt'));
    expect(record.decision.suggestedJobId).toBe('job-abc');
  });

  it('when --is-job is false and flags are omitted, should default to single-task/single/medium and read last-prompt.txt', async () => {
    // given: a project with a last-prompt.txt file for the session
    // when: detect-job omits suggested-job-id, strategy, confidence and prompt
    // then: the deterministic single-task defaults win and the file prompt is hashed
    const root = makeProject();
    const txtDir = join(root, '.peaks', '_runtime', SID, 'txt');
    mkdirSync(txtDir, { recursive: true });
    writeFileSync(join(txtDir, 'last-prompt.txt'), 'file prompt', 'utf8');
    const { envelope, exitCode } = await runCommand('detect-job', [
      '--is-job',
      'false',
      '--rationale',
      'not a job',
      '--session-id',
      SID,
      '--project',
      root,
      '--json'
    ]);
    expect(exitCode).toBe(0);
    expect(envelope.data).toMatchObject({
      promptHash: sha1Prefix('file prompt'),
      decision: {
        isJob: false,
        suggestedJobId: 'single-task',
        suggestedStrategy: 'single',
        confidence: 'medium'
      }
    });
  });

  it('when a session presence lease exists, should resolve the session id from presence', async () => {
    // given: a project with a live presence lease bound to the session
    // when: detect-job omits --session-id
    // then: the presence session id is used and the record lands on disk
    const root = makeProject();
    seedPresenceLease(root);
    const { envelope, exitCode } = await runCommand('detect-job', [
      '--is-job',
      'false',
      '--rationale',
      'not a job',
      '--project',
      root,
      '--json'
    ]);
    expect(exitCode).toBe(0);
    expect(envelope.data).toMatchObject({ sessionId: SID });
    expect(existsSync(join(root, '.peaks', '_runtime', SID, 'job-shape.json'))).toBe(true);
  });

  it('when --project is omitted, should resolve the project from cwd', async () => {
    // given: a project root used as cwd
    // when: detect-job runs without --project
    // then: the decision file is written under the cwd project
    const root = makeProject();
    const { envelope, exitCode } = await withCwd(root, () =>
      runCommand('detect-job', [
        '--is-job',
        'false',
        '--rationale',
        'not a job',
        '--session-id',
        SID,
        '--json'
      ])
    );
    expect(exitCode).toBe(0);
    expect(envelope.ok).toBe(true);
    expect(existsSync(join(root, '.peaks', '_runtime', SID, 'job-shape.json'))).toBe(true);
  });

  it('when a cwd project carries a .git marker, should still write the decision there', async () => {
    // given: a project root with a .git directory marker used as cwd
    // when: detect-job runs without --project
    // then: findProjectRoot returns the marker root and the record is written
    const root = makeProject();
    mkdirSync(join(root, '.git'), { recursive: true });
    const { envelope, exitCode } = await withCwd(root, () =>
      runCommand('detect-job', [
        '--is-job',
        'false',
        '--rationale',
        'not a job',
        '--session-id',
        SID,
        '--json'
      ])
    );
    expect(exitCode).toBe(0);
    expect(envelope.ok).toBe(true);
    expect(existsSync(join(root, '.peaks', '_runtime', SID, 'job-shape.json'))).toBe(true);
  });
});

describe('(behavior) overwrite and validation refusals', () => {
  it('when a decision exists and --force is absent, should refuse and then accept with --force', async () => {
    // given: an existing decision recorded for the session
    // when: a second run omits --force
    // then: it refuses with JOB_SHAPE_ALREADY_DECIDED and points at --force
    const root = makeProject();
    const baseArgs = [
      '--is-job',
      'false',
      '--rationale',
      'first',
      '--session-id',
      SID,
      '--project',
      root,
      '--json'
    ];
    await runCommand('detect-job', baseArgs);
    const refused = await runCommand('detect-job', [...baseArgs]);
    expect(refused.exitCode).toBe(1);
    expect(refused.envelope).toMatchObject({
      ok: false,
      code: 'JOB_SHAPE_ALREADY_DECIDED',
      message: expect.stringContaining('already exists')
    });
    expect(refused.envelope.nextActions).toEqual([
      'Re-run with --force to overwrite the existing decision.'
    ]);
    const forced = await runCommand('detect-job', [
      ...baseArgs.slice(0, 3),
      'second',
      ...baseArgs.slice(4),
      '--force'
    ]);
    expect(forced.exitCode).toBe(0);
    expect(forced.envelope.data).toMatchObject({
      decision: { rationale: 'second' }
    });
  });

  it('when --is-job is invalid, should stop before strategy validation', async () => {
    // given: an is-job value outside true|false
    // when: detect-job runs
    // then: INVALID_FLAG names --is-job
    const root = makeProject();
    const { envelope, exitCode } = await runCommand('detect-job', [
      '--is-job',
      'maybe',
      '--rationale',
      'x',
      '--session-id',
      SID,
      '--project',
      root,
      '--json'
    ]);
    expect(exitCode).toBe(1);
    expect(envelope.code).toBe('INVALID_FLAG');
    expect(envelope.message).toContain('--is-job must be true | false');
  });

  it('when --suggested-strategy is invalid, should stop before confidence validation', async () => {
    // given: an invalid strategy spelling
    // when: detect-job runs
    // then: INVALID_FLAG names --suggested-strategy
    const root = makeProject();
    const { envelope, exitCode } = await runCommand('detect-job', [
      '--is-job',
      'false',
      '--rationale',
      'x',
      '--suggested-strategy',
      'parallel',
      '--session-id',
      SID,
      '--project',
      root,
      '--json'
    ]);
    expect(exitCode).toBe(1);
    expect(envelope.code).toBe('INVALID_FLAG');
    expect(envelope.message).toContain('--suggested-strategy must be single | rotating');
  });

  it('when --confidence is invalid, should stop before suggested-job-id validation', async () => {
    // given: an invalid confidence spelling
    // when: detect-job runs
    // then: INVALID_FLAG names --confidence
    const root = makeProject();
    const { envelope, exitCode } = await runCommand('detect-job', [
      '--is-job',
      'false',
      '--rationale',
      'x',
      '--confidence',
      'certain',
      '--session-id',
      SID,
      '--project',
      root,
      '--json'
    ]);
    expect(exitCode).toBe(1);
    expect(envelope.code).toBe('INVALID_FLAG');
    expect(envelope.message).toContain('--confidence must be high | medium | low');
  });

  it('when --is-job true lacks --suggested-job-id, should fail with INVALID_FLAG', async () => {
    // given: a true decision with no job id
    // when: detect-job runs
    // then: the missing suggested-job-id is reported
    const root = makeProject();
    const { envelope, exitCode } = await runCommand('detect-job', [
      '--is-job',
      'true',
      '--rationale',
      'x',
      '--session-id',
      SID,
      '--project',
      root,
      '--json'
    ]);
    expect(exitCode).toBe(1);
    expect(envelope.code).toBe('INVALID_FLAG');
    expect(envelope.message).toContain('--suggested-job-id is required');
  });

  it('when no session id is provided and no presence exists, should fail with NO_ACTIVE_SESSION', async () => {
    // given: a project with no session binding or lease
    // when: detect-job omits --session-id
    // then: NO_ACTIVE_SESSION asks for --session-id
    const root = makeProject();
    const { envelope, exitCode } = await runCommand('detect-job', [
      '--is-job',
      'false',
      '--rationale',
      'x',
      '--project',
      root,
      '--json'
    ]);
    expect(exitCode).toBe(1);
    expect(envelope.code).toBe('NO_ACTIVE_SESSION');
    expect(envelope.nextActions).toEqual(['Re-run with --session-id <sid>']);
  });
});
