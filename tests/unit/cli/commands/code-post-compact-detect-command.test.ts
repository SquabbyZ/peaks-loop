// tests/unit/cli/commands/code-post-compact-detect-command.test.ts
//
// `peaks code post-compact-detect`: the real detector over a temp project,
// the no-active-session refusal, the no-checkpoint and success branches, the
// fallback log line, and the failure envelope.
//
// Dimensions covered: behavior, render, integration, a11y.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';

declareDimensions('tests/unit/cli/commands/code-post-compact-detect-command.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const control = vi.hoisted(() => ({
  mode: 'real' as 'real' | 'throw' | 'partial',
  calls: [] as unknown[]
}));

vi.mock('../../../../src/services/code/post-compact-detector.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/code/post-compact-detector.js')>();
  return {
    ...actual,
    detectPostCompactResume: async (
      options: Parameters<typeof actual.detectPostCompactResume>[0]
    ) => {
      control.calls.push(options);
      if (control.mode === 'throw') throw new Error('detector boom');
      if (control.mode === 'partial') {
        return {
          shouldAutoResume: true,
          reason: 'post-compact-match',
          warnings: []
        } as Awaited<ReturnType<typeof actual.detectPostCompactResume>>;
      }
      return actual.detectPostCompactResume(options);
    }
  };
});

import { registerCodePostCompactDetectCommand } from '../../../../src/cli/commands/code-post-compact-detect-command.js';

type Envelope = {
  ok: boolean;
  code?: string;
  message?: string;
  data: Record<string, unknown>;
  warnings: string[];
  nextActions: string[];
};

const roots: string[] = [];
let savedExitCode: typeof process.exitCode;

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-post-compact-cmd-'));
  roots.push(root);
  return root;
}

function writeCheckpoint(root: string, sid: string, name: string, body: unknown): void {
  const dir = join(root, '.peaks', '_runtime', sid, 'checkpoints');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), JSON.stringify(body), 'utf8');
}

async function runDetect(
  args: readonly string[],
  options: { withJson?: boolean } = {}
): Promise<{ captured: CapturedIo; exitCode: number | undefined }> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  program.configureOutput({
    writeOut: (text) => io.stdout(text),
    writeErr: (text) => io.stderr(text)
  });
  registerCodePostCompactDetectCommand(program.command('code'), io);
  process.exitCode = undefined;
  const argv = ['code', 'post-compact-detect', ...args];
  if (options.withJson !== false) argv.push('--json');
  await program.parseAsync(argv, { from: 'user' });
  return {
    captured,
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : undefined
  };
}

function parseEnvelope(captured: CapturedIo): Envelope {
  return JSON.parse(captured.text()) as Envelope;
}

beforeEach(() => {
  savedExitCode = process.exitCode;
  control.mode = 'real';
  control.calls = [];
});

afterEach(() => {
  process.exitCode = savedExitCode;
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

describe('Scenario: integration — real post-compact detection', () => {
  it('when today has a checkpoint with a valid mode and active skill, should auto-resume', async () => {
    // given: a temp project with today's checkpoint carrying mode, plan and notes
    // when: post-compact-detect runs with the peaks-code active skill override
    // then: the probe auto-resumes and the next action names mode and checkpoint
    const root = makeRoot();
    const sid = 'sid-pc-1';
    writeCheckpoint(root, sid, 'cp-1.json', {
      mode: 'full-auto',
      currentPlan: 'finish tests',
      openQuestions: ['q1'],
      recentDecisions: ['d1']
    });
    const { captured, exitCode } = await runDetect([
      '--project',
      root,
      '--session-id',
      sid,
      '--active-skill',
      'peaks-code'
    ]);
    const envelope = parseEnvelope(captured);
    expect(exitCode).toBeUndefined();
    expect(envelope.ok).toBe(true);
    expect(envelope.data).toMatchObject({
      shouldAutoResume: true,
      reason: 'post-compact-match',
      mode: 'full-auto',
      task: 'finish tests',
      openQuestions: ['q1'],
      recentDecisions: ['d1']
    });
    expect(String(envelope.data.logLine)).toContain(
      'post-compact resume: finish tests mode=full-auto checkpoint='
    );
    expect(envelope.nextActions[0]).toContain('Post-compact match → auto-resume mode=full-auto');
    expect(control.calls[0]).toMatchObject({
      sessionId: sid,
      projectRoot: root,
      activeSkill: 'peaks-code'
    });
  });

  it('when no checkpoint exists today, should skip with the named reason', async () => {
    // given: a temp project with a runtime directory but no checkpoints
    // when: post-compact-detect runs for that session
    // then: it reports no-checkpoint-today and the skipped log line
    const root = makeRoot();
    const sid = 'sid-pc-2';
    mkdirSync(join(root, '.peaks', '_runtime', sid), { recursive: true });
    const { captured, exitCode } = await runDetect(['--project', root, '--session-id', sid]);
    const envelope = parseEnvelope(captured);
    expect(exitCode).toBeUndefined();
    expect(envelope.ok).toBe(true);
    expect(envelope.data.shouldAutoResume).toBe(false);
    expect(envelope.data.reason).toBe('no-checkpoint-today');
    expect(envelope.data.logLine).toBe('post-compact skip: reason=no-checkpoint-today');
    expect(envelope.nextActions).toEqual(['No auto-resume: no-checkpoint-today']);
  });

  it('when the session id is unsafe, should report runtime-dir-missing without throwing', async () => {
    // given: a traversal session id
    // when: post-compact-detect runs
    // then: the probe refuses as runtime-dir-missing
    const root = makeRoot();
    const { captured } = await runDetect([
      '--project',
      root,
      '--session-id',
      '../escape',
      '--active-skill',
      'peaks-code'
    ]);
    expect(parseEnvelope(captured).data.shouldAutoResume).toBe(false);
    expect(parseEnvelope(captured).data.reason).toBe('runtime-dir-missing');
  });

  it('when no session id is active, should refuse with NO_ACTIVE_SESSION', async () => {
    // given: a temp project with no presence lease and no --session-id
    // when: post-compact-detect runs
    // then: exit 1 and the refusal names the missing session id
    const root = makeRoot();
    const { captured, exitCode } = await runDetect(['--project', root]);
    const envelope = parseEnvelope(captured);
    expect(exitCode).toBe(1);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('NO_ACTIVE_SESSION');
    expect(envelope.nextActions).toEqual(['Re-run with --session-id <sid>']);
  });
});

describe('Scenario: behavior and render — fallbacks and failure', () => {
  it('when a matching probe lacks mode and checkpoint path, should use question-mark fallbacks', async () => {
    // given: a detector override returning a match with no optional fields
    // when: post-compact-detect runs
    // then: the log line and next action carry the fallback placeholders
    control.mode = 'partial';
    const root = makeRoot();
    const { captured } = await runDetect([
      '--project',
      root,
      '--session-id',
      'sid-pc-3',
      '--active-skill',
      'peaks-code'
    ]);
    const envelope = parseEnvelope(captured);
    expect(envelope.data.shouldAutoResume).toBe(true);
    expect(envelope.data.logLine).toBe(
      'post-compact resume: unspecified mode=unknown checkpoint=unknown'
    );
    expect(envelope.nextActions[0]).toBe('Post-compact match → auto-resume mode=? checkpoint=?');
  });

  it('when the detector throws, should emit POST_COMPACT_DETECT_FAILED and exit 1', async () => {
    // given: a detector override that throws an Error
    // when: post-compact-detect runs with --json
    // then: exit 1 with the failure code, message and recovery action
    control.mode = 'throw';
    const root = makeRoot();
    const { captured, exitCode } = await runDetect(['--project', root, '--session-id', 'sid-pc-4']);
    const envelope = parseEnvelope(captured);
    expect(exitCode).toBe(1);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('POST_COMPACT_DETECT_FAILED');
    expect(envelope.message).toContain('detector boom');
    expect(envelope.nextActions).toEqual(['Verify the project path and try again']);
  });

  it('when --json is omitted, should print the human error line to stderr', async () => {
    // given: no active session and a human-mode invocation
    // when: post-compact-detect runs without --json
    // then: stderr names NO_ACTIVE_SESSION and stdout stays empty
    const root = makeRoot();
    const { captured, exitCode } = await runDetect(['--project', root], { withJson: false });
    expect(exitCode).toBe(1);
    expect(captured.text()).toBe('');
    expect(captured.stderrText()).toContain('NO_ACTIVE_SESSION:');
  });
});
