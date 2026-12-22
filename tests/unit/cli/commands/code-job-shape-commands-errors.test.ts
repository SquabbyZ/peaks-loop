// tests/unit/cli/commands/code-job-shape-commands-errors.test.ts
//
// Error mapping and read-job-shape wiring for `peaks code detect-job`:
// JobShapeDecisionError codes (real and injected), generic failures, presence
// fallback branches and the sibling read command.
//
// Dimensions covered: behavior, render, integration, a11y.

import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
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

declareDimensions('tests/unit/cli/commands/code-job-shape-commands-errors.test.ts', [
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
  const root = mkdtempSync(join(tmpdir(), 'peaks-job-shape-err-'));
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

describe('(a11y) detect-job error mapping', () => {
  it('when the decision service throws a validation error, should report DETECT_JOB_FAILED', async () => {
    // given: an empty rationale rejected by the decision schema
    // when: detect-job runs with an empty rationale
    // then: the non-JobShapeDecisionError maps to DETECT_JOB_FAILED with no details
    const root = makeProject();
    const { envelope, exitCode } = await runCommand('detect-job', [
      '--is-job',
      'false',
      '--rationale',
      '',
      '--session-id',
      SID,
      '--project',
      root,
      '--json'
    ]);
    expect(exitCode).toBe(1);
    expect(envelope).toMatchObject({
      ok: false,
      code: 'DETECT_JOB_FAILED',
      data: null,
      nextActions: ['Verify the flags and try again']
    });
  });

  it('when the service throws JOB_SHAPE_NOT_DECIDED without details, should map the code and null details', async () => {
    // given: the decision service throws a NOT_DECIDED error without details
    // when: detect-job runs with valid flags
    // then: the code passes through, data is null and the generic retry action is used
    const root = makeProject();
    control.throwCode = 'JOB_SHAPE_NOT_DECIDED';
    const { envelope, exitCode } = await runCommand('detect-job', [
      '--is-job',
      'false',
      '--rationale',
      'x',
      '--session-id',
      SID,
      '--project',
      root,
      '--json'
    ]);
    expect(exitCode).toBe(1);
    expect(envelope).toMatchObject({
      ok: false,
      code: 'JOB_SHAPE_NOT_DECIDED',
      message: 'injected job-shape failure',
      data: null,
      nextActions: ['Re-run with valid flags.']
    });
  });

  it('when the service throws an unexpected decision code with details, should keep the code and details', async () => {
    // given: the decision service throws JOB_SHAPE_INVALID with details
    // when: detect-job runs with valid flags
    // then: the fallback code branch keeps the original code and details
    const root = makeProject();
    control.throwCode = 'JOB_SHAPE_INVALID';
    control.throwWithDetails = true;
    const { envelope, exitCode } = await runCommand('detect-job', [
      '--is-job',
      'false',
      '--rationale',
      'x',
      '--session-id',
      SID,
      '--project',
      root,
      '--json'
    ]);
    expect(exitCode).toBe(1);
    expect(envelope).toMatchObject({
      ok: false,
      code: 'JOB_SHAPE_INVALID',
      data: { injected: true },
      nextActions: ['Re-run with valid flags.']
    });
  });

  it('when presence returns undefined, should fail with NO_ACTIVE_SESSION', async () => {
    // given: getSkillPresence answers undefined
    // when: detect-job omits --session-id
    // then: the missing session is reported
    const root = makeProject();
    control.presenceMode = 'undefined';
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
  });

  it('when presence returns a record without sessionId, should fail with NO_ACTIVE_SESSION', async () => {
    // given: a live lease whose projection lacks a sessionId
    // when: detect-job omits --session-id
    // then: the missing sessionId collapses to the same refusal
    const root = makeProject();
    seedPresenceLease(root);
    control.presenceMode = 'no-session';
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
  });

  it('when presence throws, should fail with NO_ACTIVE_SESSION instead of crashing', async () => {
    // given: getSkillPresence throws
    // when: detect-job omits --session-id
    // then: the presence catch returns null and the refusal is structured
    const root = makeProject();
    control.presenceMode = 'throw';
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
  });
});

describe('(integration) read-job-shape wiring', () => {
  it('when a decision exists and presence is live, should read it without an explicit session id', async () => {
    // given: a recorded decision and a live presence lease for the session
    // when: read-job-shape runs without --session-id
    // then: the recorded decision is returned through presence resolution
    const root = makeProject();
    seedPresenceLease(root);
    await runCommand('detect-job', [
      '--is-job',
      'false',
      '--rationale',
      'stored decision',
      '--project',
      root,
      '--json'
    ]);
    const { envelope, exitCode } = await runCommand('read-job-shape', [
      '--project',
      root,
      '--json'
    ]);
    expect(exitCode).toBe(0);
    expect(envelope).toMatchObject({
      ok: true,
      command: 'code.read-job-shape',
      data: {
        sessionId: SID,
        decision: { rationale: 'stored decision' }
      }
    });
  });

  it('when no session is available, should fail read-job-shape with NO_ACTIVE_SESSION', async () => {
    // given: a project with no presence and no explicit session id
    // when: read-job-shape runs
    // then: the read command reports the missing session
    const root = makeProject();
    const { envelope, exitCode } = await runCommand('read-job-shape', [
      '--project',
      root,
      '--json'
    ]);
    expect(exitCode).toBe(1);
    expect(envelope.code).toBe('NO_ACTIVE_SESSION');
  });
});
