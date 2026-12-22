// tests/unit/cli/commands/code-context-now-command.test.ts
//
// Branch coverage for `peaks code context-now`: the guarded `--prompt-size`
// override, explicit Job-mode, job-shape decision auto-detection, and the
// session-id fallback through the active presence lease.
//
// Dimensions covered: behavior, render, integration, a11y.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { Command } from 'commander';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, withEnv } from '../../_setup/io.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { registerCodeContextNowCommand } from '../../../../src/cli/commands/code-context-now-command.js';
import { writeJobShapeDecision } from '../../../../src/services/code/job-shape-decision.js';

declareDimensions('tests/unit/cli/commands/code-context-now-command.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

type CtxEnvelope = {
  ok: boolean;
  code?: string;
  data: {
    ratio: number;
    ratioPct: string;
    source: string;
    jobMode: boolean;
    bytesPrompt: number | null;
  };
  warnings: string[];
  nextActions: string[];
};

const ws = withTmpWorkspacePerTest('peaks-ctx-now-command-');

afterEach(() => {
  process.exitCode = undefined;
});

function neutraliseEnv(): void {
  withEnv('CLAUDE_CODE_ENTRYPOINT', 'cli');
  withEnv('CLAUDE_CONTEXT_USAGE_PERCENT', '0.40');
  withEnv('CLAUDE_CODE_AUTO_COMPACT_WINDOW', undefined);
  withEnv('CLAUDE_AUTOCOMPACT_PCT_OVERRIDE', undefined);
  withEnv('PEAKS_OUTER_SESSION_ID', undefined);
  withEnv('CLAUDE_CODE_SESSION_ID', undefined);
}

async function runContextNow(
  args: readonly string[],
  project: string
): Promise<{ envelope: CtxEnvelope; stdout: string[]; stderr: string[] }> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  registerCodeContextNowCommand(program, io);
  await program.parseAsync(['context-now', ...args, '--project', project, '--json'], {
    from: 'user'
  });
  return {
    envelope: JSON.parse(captured.text()) as CtxEnvelope,
    stdout: captured.stdout,
    stderr: captured.stderr
  };
}

function seedPresence(root: string, sessionId: string): void {
  const runtimeDir = join(root, '.peaks', '_runtime');
  mkdirSync(runtimeDir, { recursive: true });
  writeFileSync(
    join(runtimeDir, 'session.json'),
    JSON.stringify({ sessionId, projectRoot: root }),
    'utf8'
  );
  const leases = join(runtimeDir, sessionId, 'leases');
  mkdirSync(leases, { recursive: true });
  const stamp = new Date().toISOString();
  writeFileSync(
    join(leases, 'presence-caller-a-wf-a.json'),
    JSON.stringify({
      callerId: 'caller-a',
      workflowId: 'wf-a',
      graphRef: 'graphs/wf-a.json',
      skill: 'peaks-code',
      depth: 0,
      startedAt: stamp,
      lastHeartbeat: stamp,
      status: 'running',
      schemaVersion: 1
    }),
    'utf8'
  );
}

function writeDecision(root: string, sessionId: string, isJob: boolean): void {
  writeJobShapeDecision(root, sessionId, {
    isJob,
    rationale: 'fixture decision',
    suggestedJobId: 'job-1',
    suggestedStrategy: 'single',
    confidence: 'high',
    prompt: 'context-now test'
  });
}

describe('(behavior) prompt-size guard', () => {
  it('when --prompt-size is a valid number, should report the user-overridden source', async () => {
    // given: a neutralised environment and a finite non-negative prompt size
    // when:  context-now runs with --prompt-size
    // then:  the probe uses the override and reports its byte count
    neutraliseEnv();
    const { envelope } = await runContextNow(
      ['--session-id', 'sid-prompt', '--prompt-size', '1024'],
      ws().path
    );
    expect(envelope.ok).toBe(true);
    expect(envelope.data.source).toBe('user-overridden');
    expect(envelope.data.bytesPrompt).toBe(1024);
    expect(envelope.data.ratioPct).toBe('0.4%');
  });

  it('when --prompt-size is negative or non-numeric, should ignore the override', async () => {
    // given: an env ratio and two invalid prompt-size spellings
    // when:  context-now runs once per spelling
    // then:  each run ignores the override and reports the env ratio
    for (const invalid of ['-5', 'not-a-number']) {
      neutraliseEnv();
      const { envelope } = await runContextNow(
        ['--session-id', 'sid-prompt-bad', '--prompt-size', invalid],
        ws().path
      );
      expect(envelope.ok).toBe(true);
      expect(envelope.data.bytesPrompt).toBeNull();
      expect(envelope.data.ratio).toBeCloseTo(0.4, 5);
    }
  });
});

describe('(behavior) Job-mode detection', () => {
  it('when --enforce-job-mode is passed, should label the run as Job mode', async () => {
    // given: no decision file and the explicit Job-mode flag
    // when:  context-now runs
    // then:  the envelope reports jobMode true
    neutraliseEnv();
    const { envelope } = await runContextNow(
      ['--session-id', 'sid-enforced', '--enforce-job-mode'],
      ws().path
    );
    expect(envelope.ok).toBe(true);
    expect(envelope.data.jobMode).toBe(true);
  });

  it('when a recorded decision says isJob true, should auto-enable Job mode', async () => {
    // given: a valid job-shape decision with isJob=true for the session
    // when:  context-now runs without --enforce-job-mode
    // then:  the recorded decision promotes the mode label
    neutraliseEnv();
    writeDecision(ws().path, 'sid-job-true', true);
    const { envelope } = await runContextNow(['--session-id', 'sid-job-true'], ws().path);
    expect(envelope.ok).toBe(true);
    expect(envelope.data.jobMode).toBe(true);
  });

  it('when a recorded decision says isJob false, should keep single-rid mode', async () => {
    // given: a valid job-shape decision with isJob=false for the session
    // when:  context-now runs
    // then:  jobMode stays false
    neutraliseEnv();
    writeDecision(ws().path, 'sid-job-false', false);
    const { envelope } = await runContextNow(['--session-id', 'sid-job-false'], ws().path);
    expect(envelope.ok).toBe(true);
    expect(envelope.data.jobMode).toBe(false);
  });
});

describe('(integration) session-id fallback', () => {
  it('when no --session-id is given and presence is active, should read the decision for that session', async () => {
    // given: an active presence lease and an isJob=true decision for its session
    // when:  context-now runs without --session-id
    // then:  the presence session is used and the Job-mode label flips on
    neutraliseEnv();
    const root = ws().path;
    const sid = 'sid-from-presence';
    seedPresence(root, sid);
    writeDecision(root, sid, true);
    const { envelope } = await runContextNow([], root);
    expect(envelope.ok).toBe(true);
    expect(envelope.data.jobMode).toBe(true);
  });

  it('when no --session-id is given and no presence exists, should fall back to unknown sid', async () => {
    // given: an empty project with no session flag, env or presence
    // when:  context-now runs
    // then:  the command still prints a valid single-rid envelope
    neutraliseEnv();
    const root = ws().path;
    const { envelope } = await runContextNow([], root);
    expect(envelope.ok).toBe(true);
    expect(envelope.data.jobMode).toBe(false);
    expect(envelope.data.source).toBe('claude-code-env');
  });
});

describe('(render) envelope shape', () => {
  it('when the command succeeds, should print one JSON envelope with command and next actions', async () => {
    // given: a valid prompt size
    // when:  context-now runs with --json
    // then:  exactly one json document is printed and next actions are present
    neutraliseEnv();
    const { envelope, stdout, stderr } = await runContextNow(
      ['--session-id', 'sid-render', '--prompt-size', '256'],
      ws().path
    );
    expect(stdout).toHaveLength(1);
    expect(stderr).toEqual([]);
    expect(envelope.ok).toBe(true);
    expect(envelope.nextActions.length).toBeGreaterThan(0);
    expect(envelope.warnings).toEqual([]);
  });
});

describe('(a11y) invalid prompt size stays non-blocking', () => {
  it('when --prompt-size is garbage, should still exit successfully and report a ratio', async () => {
    // given: a non-numeric prompt size
    // when:  context-now runs
    // then:  it does not set a failure exit code and still reports a ratio
    neutraliseEnv();
    const { envelope } = await runContextNow(
      ['--session-id', 'sid-a11y', '--prompt-size', 'xyz'],
      ws().path
    );
    expect(envelope.ok).toBe(true);
    expect(process.exitCode).toBeUndefined();
    expect(typeof envelope.data.ratio).toBe('number');
  });
});
