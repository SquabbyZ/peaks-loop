// tests/unit/cli/commands/workspace-reconcile-command.test.ts
//
// `peaks workspace reconcile`: --older-than validation, dry-run vs --apply
// warnings, every next-action branch, error exit propagation and the
// WORKSPACE_RECONCILE_FAILED catch envelope.
//
// Dimensions covered: behavior, render, integration, a11y.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import type { ReconcileResult } from '../../../../src/services/workspace/reconcile-types.js';

declareDimensions('tests/unit/cli/commands/workspace-reconcile-command.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

type ReconcileCall = { projectRoot: string; apply: boolean; olderThanMs: number };

const control = vi.hoisted(() => ({
  calls: [] as ReconcileCall[],
  result: null as unknown,
  throwMessage: null as string | null
}));

vi.mock('../../../../src/services/workspace/reconcile-service.js', () => ({
  reconcileWorkspace: (options: ReconcileCall) => {
    control.calls.push(options);
    if (control.throwMessage !== null) throw new Error(control.throwMessage);
    return control.result;
  }
}));

import { registerWorkspaceReconcileCommand } from '../../../../src/cli/commands/workspace/reconcile-command.js';

type Envelope = {
  ok: boolean;
  command: string;
  code?: string;
  message?: string;
  data: Record<string, unknown>;
  warnings: string[];
  nextActions: string[];
};

const DAY_MS = 24 * 60 * 60 * 1000;
const SID = '2026-06-04-session-aaaaaa';
const roots: string[] = [];
let savedExitCode: string | number | null | undefined;

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-ws-reconcile-cli-'));
  roots.push(root);
  return root;
}

function makeResult(overrides: Partial<ReconcileResult> = {}): ReconcileResult {
  return {
    projectRoot: '/tmp/project',
    sessions: [
      {
        sessionId: SID,
        path: `/tmp/project/.peaks/${SID}`,
        lastActivity: 1,
        artifactCount: 0
      }
    ],
    canonicalSessionId: SID,
    canonicalSource: 'dir-name-sort',
    repointedFrom: null,
    repointedTo: SID,
    deletionCandidates: [],
    deleted: [],
    wouldDelete: [],
    ageThresholdMs: 7 * DAY_MS,
    apply: false,
    repointed: false,
    migratedFiles: [],
    subAgentStateMigrated: 0,
    errors: [],
    changeMarker: { removed: [], created: null, error: null },
    systemCleaned: [],
    ...overrides
  };
}

async function runReconcile(args: readonly string[]): Promise<{
  stdout: string;
  stderr: string;
  exitCode: number;
}> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  const workspace = program.command('workspace');
  registerWorkspaceReconcileCommand(workspace, io);
  process.exitCode = 0;
  try {
    await program.parseAsync(['workspace', 'reconcile', ...args], { from: 'user' });
    const exitCode = typeof process.exitCode === 'number' ? process.exitCode : 0;
    return { stdout: captured.text(), stderr: captured.stderrText(), exitCode };
  } finally {
    process.exitCode = savedExitCode;
  }
}

function parseEnvelope(stdout: string): Envelope {
  return JSON.parse(stdout) as Envelope;
}

beforeEach(() => {
  savedExitCode = process.exitCode;
  control.calls.length = 0;
  control.result = makeResult();
  control.throwMessage = null;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  while (roots.length > 0) {
    rmSync(roots.pop() as string, { recursive: true, force: true });
  }
});

describe('behavior — default options and dry-run warnings', () => {
  it('when there are no session dirs, should warn about missing sessions', async () => {
    // given: a reconcile result with no discovered sessions
    // when: workspace reconcile runs as a JSON dry-run with defaults
    // then: the default 7-day threshold and apply=false are used and one warning is emitted
    const root = makeRoot();
    control.result = makeResult({
      sessions: [],
      canonicalSessionId: null,
      canonicalSource: null,
      repointedTo: null,
      changeMarker: { removed: [], created: null, error: null }
    });

    const result = await runReconcile(['--project', root, '--json']);

    expect(result.exitCode).toBe(0);
    const envelope = parseEnvelope(result.stdout);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('workspace.reconcile');
    expect(envelope.warnings).toEqual([
      'No session directories found under .peaks/. Run peaks workspace init first.'
    ]);
    expect(envelope.nextActions).toEqual([]);
    expect(control.calls).toEqual([{ projectRoot: root, apply: false, olderThanMs: 7 * DAY_MS }]);
  });
});

describe('behavior — next actions and apply warnings', () => {
  it('when a dry-run has migrations, repoint, candidates and markers, should list every action', async () => {
    // given: a rich reconcile result with all actionable fields populated
    // when: workspace reconcile runs as a JSON dry-run
    // then: warnings stay empty and all seven next actions are emitted in order
    const root = makeRoot();
    control.result = makeResult({
      migratedFiles: ['.peaks/.session.json', '.peaks/sop-state'],
      repointed: true,
      repointedFrom: null,
      repointedTo: SID,
      wouldDelete: ['2026-06-01-session-bbbbbb'],
      changeMarker: { removed: ['old-sid/'], created: SID, error: null },
      canonicalSessionId: SID,
      systemCleaned: ['/tmp/project/.peaks/s1/system'],
      subAgentStateMigrated: 2
    });

    const result = await runReconcile(['--project', root, '--json']);

    const envelope = parseEnvelope(result.stdout);
    expect(envelope.warnings).toEqual([]);
    expect(envelope.nextActions).toEqual([
      `Migrated 2 legacy runtime file(s) into .peaks/_runtime/: .peaks/.session.json, .peaks/sop-state.`,
      `Re-pointed .peaks/_runtime/session.json from <unbound> to ${SID}.`,
      'Re-run with --apply to delete 1 candidate dir(s).',
      `Synced change/<${SID}>/ live marker.`,
      'Removed 1 stale change/<oldSid>/ marker(s).',
      'Removed 1 F3 system/ subdir(s).',
      'Migrated 2 legacy sub-agent state file(s) into .peaks/_sub_agents/.'
    ]);
  });

  it('when the change marker is already in place and a prior binding exists, should name both', async () => {
    // given: a result that was repointed from a previous sid with an existing marker
    // when: workspace reconcile runs as a JSON dry-run
    // then: the repoint names the old binding and the marker reports already in place
    const root = makeRoot();
    control.result = makeResult({
      repointed: true,
      repointedFrom: '2026-05-01-session-999999',
      repointedTo: SID,
      changeMarker: { removed: [], created: null, error: null },
      canonicalSessionId: SID
    });

    const result = await runReconcile(['--project', root, '--json']);

    const envelope = parseEnvelope(result.stdout);
    expect(envelope.nextActions).toEqual([
      `Re-pointed .peaks/_runtime/session.json from 2026-05-01-session-999999 to ${SID}.`,
      `change/<${SID}>/ live marker already in place.`
    ]);
  });

  it('when --apply deletes sessions, should warn with the deleted count and threshold', async () => {
    // given: an apply-mode result with one deleted session and a 2.5 day threshold
    // when: workspace reconcile runs with --apply --older-than 2.5 --json
    // then: the deletion warning is emitted and dry-run next actions stay absent
    const root = makeRoot();
    control.result = makeResult({
      apply: true,
      deleted: ['2026-06-01-session-bbbbbb'],
      wouldDelete: ['2026-06-01-session-bbbbbb'],
      changeMarker: { removed: [], created: null, error: null },
      canonicalSessionId: null
    });

    const result = await runReconcile([
      '--project',
      root,
      '--apply',
      '--older-than',
      '2.5',
      '--json'
    ]);

    expect(result.exitCode).toBe(0);
    const envelope = parseEnvelope(result.stdout);
    expect(envelope.warnings).toEqual(['Deleted 1 session dir(s) older than 2.5 day(s).']);
    expect(envelope.nextActions).toEqual([]);
    expect(control.calls[0]).toEqual({ projectRoot: root, apply: true, olderThanMs: 2.5 * DAY_MS });
  });

  it('when --apply deletes nothing, should emit no deletion warning', async () => {
    // given: an apply-mode result with no deleted dirs
    // when: workspace reconcile runs with --apply --json
    // then: warnings stay empty even though sessions exist
    const root = makeRoot();
    control.result = makeResult({
      apply: true,
      deleted: [],
      changeMarker: { removed: [], created: null, error: null },
      canonicalSessionId: null
    });

    const result = await runReconcile(['--project', root, '--apply', '--json']);

    const envelope = parseEnvelope(result.stdout);
    expect(envelope.warnings).toEqual([]);
    expect(envelope.ok).toBe(true);
  });
});

describe('integration — older-than validation and service errors', () => {
  it('when --older-than is not finite or not positive, should reject with INVALID_AGE_THRESHOLD', async () => {
    // given: values of zero, negative and non-numeric
    // when: workspace reconcile runs for each value as JSON
    // then: each fails with exit 1 and the reconcile service is never called
    const root = makeRoot();

    for (const value of ['0', '-1', 'abc']) {
      process.exitCode = 0;
      const result = await runReconcile(['--project', root, '--older-than', value, '--json']);
      expect(result.exitCode).toBe(1);
      const envelope = parseEnvelope(result.stdout);
      expect(envelope).toMatchObject({
        ok: false,
        command: 'workspace.reconcile',
        code: 'INVALID_AGE_THRESHOLD',
        message: '--older-than must be a positive number of days'
      });
      expect(envelope.nextActions).toEqual([
        'Use --older-than 7 (or omit it to accept the 7-day default)'
      ]);
      process.exitCode = savedExitCode;
    }
    expect(control.calls).toHaveLength(0);
  });

  it('when reconcile reports errors, should still print the ok envelope but exit 1', async () => {
    // given: a reconcile result carrying a migration error
    // when: workspace reconcile runs as JSON
    // then: the envelope stays ok while the exit code signals the error
    const root = makeRoot();
    control.result = makeResult({
      errors: [{ kind: 'migrate', path: '.peaks/.session.json', message: 'denied' }]
    });

    const result = await runReconcile(['--project', root, '--json']);

    expect(result.exitCode).toBe(1);
    const envelope = parseEnvelope(result.stdout);
    expect(envelope.ok).toBe(true);
    expect(envelope.data['errors']).toEqual([
      { kind: 'migrate', path: '.peaks/.session.json', message: 'denied' }
    ]);
  });

  it('when reconcileWorkspace throws with --json, should print WORKSPACE_RECONCILE_FAILED', async () => {
    // given: a reconcile service that rejects
    // when: workspace reconcile runs as JSON
    // then: the failure envelope names the code, raw project path and hint with exit 1
    const root = makeRoot();
    control.throwMessage = 'boom';

    const result = await runReconcile(['--project', root, '--json']);

    expect(result.exitCode).toBe(1);
    const envelope = parseEnvelope(result.stdout);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'workspace.reconcile',
      code: 'WORKSPACE_RECONCILE_FAILED',
      message: 'boom',
      data: { projectRoot: root },
      nextActions: ['Verify the project path exists and is writable']
    });
  });
});

describe('render — human-readable output', () => {
  it('when a dry-run has deletion candidates, should print the data and next line', async () => {
    // given: a dry-run result with one candidate dir
    // when: workspace reconcile runs without --json
    // then: stdout carries the data JSON and a next line, stderr stays empty
    const root = makeRoot();
    control.result = makeResult({ wouldDelete: ['2026-06-01-session-bbbbbb'] });

    const result = await runReconcile(['--project', root]);

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain('"wouldDelete"');
    expect(result.stdout).toContain('next: Re-run with --apply to delete 1 candidate dir(s).');
    expect(result.stderr).toBe('');
  });
});

describe('a11y — human-readable failure envelopes', () => {
  it('when an invalid age is passed without --json, should print code and hint on stderr', async () => {
    // given: an invalid zero threshold
    // when: workspace reconcile runs without --json
    // then: stderr explains the constraint and the suggested value
    const root = makeRoot();

    const result = await runReconcile(['--project', root, '--older-than', '0']);

    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain(
      'INVALID_AGE_THRESHOLD: --older-than must be a positive number of days'
    );
    expect(result.stderr).toContain(
      '- Use --older-than 7 (or omit it to accept the 7-day default)'
    );
  });

  it('when reconcileWorkspace throws without --json, should print code and hint on stderr', async () => {
    // given: a reconcile service that rejects
    // when: workspace reconcile runs without --json
    // then: stdout stays empty and stderr carries the failure code, message and hint
    const root = makeRoot();
    control.throwMessage = 'boom';

    const result = await runReconcile(['--project', root]);

    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('WORKSPACE_RECONCILE_FAILED: boom');
    expect(result.stderr).toContain('- Verify the project path exists and is writable');
  });
});
