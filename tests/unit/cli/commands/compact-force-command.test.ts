// tests/unit/cli/commands/compact-force-command.test.ts
//
// `peaks compact force` through its registered Commander command: session and
// project-root resolution, the default and truncated caller reason, list
// splitting for every snapshot field, the checkpoint file contents and both
// success and failure output surfaces.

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
import { join, resolve } from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import { registerCompactForceCommand } from '../../../../src/cli/commands/compact-force-command.js';

declareDimensions('tests/unit/cli/commands/compact-force-command.test.ts', [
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
  data: Record<string, unknown>;
  nextActions: string[];
};

type RunResult = { stdout: string; stderr: string; exitCode: number };

type Snapshot = {
  sessionId: string;
  currentPlan: string;
  openQuestions: string[];
  recentDecisions: string[];
  recentArtifactPaths: string[];
  gitStatus: string;
  skillsActive: string[];
  todoState: string[];
  reason: string;
};

const SID = '2026-12-23-session-compact-force';
const roots: string[] = [];
let savedExitCode: typeof process.exitCode;
let previousCwd: string;

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  previousCwd = process.cwd();
});

afterEach(() => {
  process.chdir(previousCwd);
  process.exitCode = savedExitCode;
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function makeProject(withMarker = true): string {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'peaks-compact-force-cmd-')));
  roots.push(root);
  if (withMarker) {
    mkdirSync(join(root, '.peaks'), { recursive: true });
    writeFileSync(join(root, '.peaks', 'config.json'), '{"schemaVersion":1}\n', 'utf8');
  }
  return root;
}

function bindSession(root: string, sid = SID): void {
  mkdirSync(join(root, '.peaks', '_runtime'), { recursive: true });
  writeFileSync(
    join(root, '.peaks', '_runtime', 'session.json'),
    JSON.stringify({
      sessionId: sid,
      projectRoot: realpathSync(root),
      createdAt: '2026-12-23T05:00:00.000Z'
    }),
    'utf8'
  );
}

async function runForce(args: readonly string[], clearReason = false): Promise<RunResult> {
  process.exitCode = 0;
  const { io, captured } = makeCapturedIo();
  const compact = new Command('compact');
  compact.exitOverride();
  registerCompactForceCommand(compact, io);
  if (clearReason) {
    const command = compact.commands.find((entry) => entry.name() === 'force');
    command?.setOptionValueWithSource('reason', undefined, 'cli');
  }
  await compact.parseAsync(['force', ...args], { from: 'user' });
  const exitCode = typeof process.exitCode === 'number' ? process.exitCode : 0;
  process.exitCode = 0;
  return {
    stdout: captured.stdout.join(''),
    stderr: captured.stderr.join(''),
    exitCode
  };
}

function envelopeOf(run: RunResult): Envelope {
  return JSON.parse(run.stdout) as Envelope;
}

function readSnapshot(path: unknown): Snapshot {
  return JSON.parse(readFileSync(String(path), 'utf8')) as Snapshot;
}

describe('(behavior) session refusals and default checkpoint fields', () => {
  it('when no session is bound, should refuse NO_ACTIVE_SESSION in JSON and text modes', async () => {
    // given: a temp project with no session binding
    // when: compact force runs once with --json and once without
    // then: both refuse NO_ACTIVE_SESSION and exit 1, naming workspace init
    const root = makeProject();
    const jsonRun = await runForce(['--project', root, '--json']);
    const envelope = envelopeOf(jsonRun);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'compact.force',
      code: 'NO_ACTIVE_SESSION',
      data: { projectRoot: resolve(root) }
    });
    expect(envelope.nextActions).toEqual([
      `peaks workspace init --project ${resolve(root)} --json`
    ]);
    expect(jsonRun.exitCode).toBe(1);

    const textRun = await runForce(['--project', root]);
    expect(textRun.stdout).toBe('');
    expect(textRun.stderr).toContain('NO_ACTIVE_SESSION:');
    expect(textRun.stderr).toContain('peaks workspace init --project');
    expect(textRun.exitCode).toBe(1);
  });

  it('when a session is bound and no flags are given, should write a default checkpoint', async () => {
    // given: a bound session and a project with no explicit snapshot flags
    // when: compact force runs with --json
    // then: the snapshot uses context-fill, the default caller reason and empty lists
    const root = makeProject();
    bindSession(root);

    const run = await runForce(['--project', root, '--json']);
    const envelope = envelopeOf(run);
    const data = envelope.data as {
      checkpointPath: string;
      sessionId: string;
      totalRetained: number;
    };

    expect(run.exitCode).toBe(0);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('compact.force');
    expect(envelope.nextActions[0]).toContain('peaks compact survival');
    expect(data.sessionId).toBe(SID);
    expect(data.totalRetained).toBeGreaterThanOrEqual(1);
    expect(existsSync(data.checkpointPath)).toBe(true);
    expect(readSnapshot(data.checkpointPath)).toMatchObject({
      sessionId: SID,
      currentPlan: '',
      openQuestions: [],
      recentDecisions: [],
      recentArtifactPaths: [],
      gitStatus: 'compact.force: pre-force-compact',
      skillsActive: [],
      todoState: [],
      reason: 'context-fill'
    });
  });

  it('when the reason default is cleared, should fall back to pre-force-compact', async () => {
    // given: a project and explicit session with the reason option default removed
    // when: compact force runs
    // then: the caller reason falls back to pre-force-compact
    const root = makeProject();

    const run = await runForce(['--project', root, '--session-id', 'sid-fallback', '--json'], true);
    const envelope = envelopeOf(run);
    const data = envelope.data as { callerReason: string };

    expect(envelope.ok).toBe(true);
    expect(data.callerReason).toBe('pre-force-compact');
  });
});

describe('(render) snapshot forwarding and caller reason', () => {
  it('when all snapshot flags are supplied, should forward lists and truncate the reason', async () => {
    // given: every snapshot flag with blank lines, CRLF and a 250-char reason
    // when: compact force runs with an explicit session id
    // then: the snapshot trims lists, keeps currentPlan and caps the caller reason at 200 chars
    const root = makeProject();
    const longReason = 'r'.repeat(250);

    const run = await runForce([
      '--project',
      root,
      '--session-id',
      'sid-flags',
      '--reason',
      longReason,
      '--current-plan',
      'Ship the coverage wave',
      '--open-questions',
      'q1\n\n  q2  \r\n',
      '--recent-decisions',
      'd1\r\nd2',
      '--recent-artifact-paths',
      'a1\n\na2',
      '--git-status',
      ' M file.ts',
      '--skills-active',
      'peaks-code\n',
      '--todo-state',
      't1\r\n\r\nt2',
      '--json'
    ]);
    const envelope = envelopeOf(run);
    const data = envelope.data as {
      checkpointPath: string;
      reason: string;
      callerReason: string;
      message: string;
    };

    expect(envelope.ok).toBe(true);
    expect(data.reason).toBe('pre-force-compact');
    expect(data.callerReason).toBe('r'.repeat(200));
    expect(data.message).toContain('does NOT invoke the IDE slash command');
    expect(readSnapshot(data.checkpointPath)).toMatchObject({
      sessionId: 'sid-flags',
      currentPlan: 'Ship the coverage wave',
      openQuestions: ['q1', 'q2'],
      recentDecisions: ['d1', 'd2'],
      recentArtifactPaths: ['a1', 'a2'],
      gitStatus: `compact.force: ${'r'.repeat(200)}`,
      skillsActive: ['peaks-code'],
      todoState: ['t1', 't2'],
      reason: 'context-fill'
    });
  });

  it('when the command is registered, should expose the force options and json flag', () => {
    // given: a fresh compact parent command
    // when: registerCompactForceCommand attaches force
    // then: the documented options are present
    const { io } = makeCapturedIo();
    const compact = new Command('compact');
    registerCompactForceCommand(compact, io);
    const force = compact.commands.find((command) => command.name() === 'force');
    expect(force?.options.map((option) => option.long)).toContain('--reason');
    expect(force?.options.map((option) => option.long)).toContain('--current-plan');
    expect(force?.options.map((option) => option.long)).toContain('--json');
    expect(force?.description()).toContain('Write a pre-compact checkpoint');
  });
});

describe('(integration) project-root resolution and failure envelope', () => {
  it('when --project is omitted in a marked cwd, should resolve the project marker root', async () => {
    // given: a cwd carrying .peaks/config.json and a bound session
    // when: compact force runs without --project
    // then: the checkpoint lands under the marked project root
    const root = makeProject();
    bindSession(root);
    process.chdir(root);

    const run = await runForce(['--json']);
    const envelope = envelopeOf(run);
    const data = envelope.data as { checkpointPath: string };

    expect(envelope.ok).toBe(true);
    expect(data.checkpointPath.toLowerCase()).toContain(
      resolve(root).replace(/\\/g, '/').toLowerCase()
    );
  });

  it('when --project is omitted in a bare cwd, should fall back to the cwd root', async () => {
    // given: a temp cwd with no project markers and no session binding
    // when: compact force runs without --project
    // then: the refusal reports the cwd as the project root
    const root = makeProject(false);
    process.chdir(root);

    const run = await runForce(['--json']);
    const envelope = envelopeOf(run);

    expect(envelope.code).toBe('NO_ACTIVE_SESSION');
    expect(String((envelope.data as { projectRoot: string }).projectRoot).toLowerCase()).toBe(
      resolve(root).toLowerCase()
    );
  });

  it('when the explicit session id is unsafe, should report COMPACT_FORCE_FAILED', async () => {
    // given: an explicit session id containing a path traversal segment
    // when: compact force runs with --json
    // then: writeCheckpoint throws and the failure envelope exits 1
    const root = makeProject();

    const run = await runForce(['--project', root, '--session-id', '../escape', '--json']);
    const envelope = envelopeOf(run);

    expect(run.exitCode).toBe(1);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'compact.force',
      code: 'COMPACT_FORCE_FAILED',
      data: {}
    });
    expect(envelope.message).toContain('Invalid session id');
    expect(envelope.nextActions).toEqual([
      'Verify the project path is writable and a session is bound'
    ]);
  });
});

describe('(a11y) human-readable success and failure output', () => {
  it('when a checkpoint succeeds in text mode, should print the data and the next action', async () => {
    // given: a project and an explicit session id in text mode
    // when: compact force runs without --json
    // then: stdout carries the snapshot data and a next line, with empty stderr
    const root = makeProject();

    const run = await runForce(['--project', root, '--session-id', 'sid-text']);

    expect(run.exitCode).toBe(0);
    expect(run.stderr).toBe('');
    expect(run.stdout).toContain('"checkpointPath"');
    expect(run.stdout).toContain('next: After the LLM fires the IDE-side /compact');
  });

  it('when the checkpoint fails in text mode, should name the failure on stderr', async () => {
    // given: a path-traversal session id and no --json flag
    // when: compact force runs
    // then: stdout stays empty and stderr names the code and remedy
    const root = makeProject();

    const run = await runForce(['--project', root, '--session-id', '../escape']);

    expect(run.exitCode).toBe(1);
    expect(run.stdout).toBe('');
    expect(run.stderr).toContain('COMPACT_FORCE_FAILED:');
    expect(run.stderr).toContain('- Verify the project path is writable and a session is bound');
  });
});
