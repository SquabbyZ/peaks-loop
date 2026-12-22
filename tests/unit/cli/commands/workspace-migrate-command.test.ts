// tests/unit/cli/commands/workspace-migrate-command.test.ts
//
// `peaks workspace migrate` CLI surface: dry-run vs --apply, warnings,
// next-action guidance, `--to-runtime` planning/apply/F15 conflicts, JSON and
// human output, and the failure envelope on an unexpected error.
//
// Dimensions covered: behavior, integration, render, a11y.

import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';

const control = vi.hoisted(() => ({
  throwMessage: null as string | null
}));

vi.mock('../../../../src/services/workspace/migrate-service.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/workspace/migrate-service.js')>();
  return {
    ...actual,
    migrateWorkspace: async (options: Parameters<typeof actual.migrateWorkspace>[0]) => {
      if (control.throwMessage !== null) throw new Error(control.throwMessage);
      return actual.migrateWorkspace(options);
    }
  };
});

import { registerWorkspaceMigrateCommand } from '../../../../src/cli/commands/workspace/migrate-command.js';

declareDimensions('tests/unit/cli/commands/workspace-migrate-command.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

type Envelope = {
  ok: boolean;
  command: string;
  code?: string;
  message?: string;
  data: Record<string, unknown>;
  warnings: string[];
  nextActions: string[];
};

const SID_A = '2026-06-04-session-aaaaaa';
const SID_B = '2026-06-05-session-bbbbbb';
const roots: string[] = [];
let savedExitCode: string | number | null | undefined;

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-ws-migrate-cli-'));
  roots.push(root);
  return root;
}

function writeAt(root: string, rel: string, content: string): string {
  const abs = join(root, rel);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content, 'utf8');
  return abs;
}

async function runMigrate(args: readonly string[]): Promise<{
  stdout: string;
  stderr: string;
  exitCode: number;
}> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  const workspace = program.command('workspace');
  registerWorkspaceMigrateCommand(workspace, io);
  const previousExitCode = process.exitCode;
  process.exitCode = 0;
  await program.parseAsync(['workspace', 'migrate', ...args], { from: 'user' });
  const exitCode = typeof process.exitCode === 'number' ? process.exitCode : 0;
  process.exitCode = previousExitCode;
  return {
    stdout: captured.text(),
    stderr: captured.stderrText(),
    exitCode
  };
}

function parseEnvelope(stdout: string): Envelope {
  return JSON.parse(stdout) as Envelope;
}

beforeEach(() => {
  savedExitCode = process.exitCode;
  control.throwMessage = null;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  while (roots.length > 0) {
    rmSync(roots.pop() as string, { recursive: true, force: true });
  }
});

describe('(behavior) warnings and next actions across dry-run and apply', () => {
  it('when .peaks is missing, should warn that no legacy sessions exist', async () => {
    // given: a project root without a .peaks directory
    // when: workspace migrate runs as a JSON dry-run
    // then: the envelope succeeds with the no-legacy warning and no next actions
    const root = makeRoot();
    const result = await runMigrate(['--project', root, '--json']);
    expect(result.exitCode).toBe(0);
    const envelope = parseEnvelope(result.stdout);
    expect(envelope).toMatchObject({
      ok: true,
      command: 'workspace.migrate',
      data: { projectRoot: root }
    });
    expect(envelope.warnings).toEqual([
      'No legacy session directories found under .peaks/. Nothing to migrate.'
    ]);
    expect(envelope.nextActions).toEqual([]);
  });

  it('when .peaks is missing with --apply --to-runtime, should omit undefined runtime counts cleanly', async () => {
    // given: a project root without .peaks
    // when: workspace migrate runs with both flags and --json
    // then: the empty result yields no next actions even in apply mode
    const root = makeRoot();
    const result = await runMigrate(['--project', root, '--apply', '--to-runtime', '--json']);
    expect(result.exitCode).toBe(0);
    const envelope = parseEnvelope(result.stdout);
    expect(envelope.warnings).toEqual([
      'No legacy session directories found under .peaks/. Nothing to migrate.'
    ]);
    expect(envelope.nextActions).toEqual([]);
  });

  it('when legacy session dirs contain no reviewable content, should warn about nothing to migrate', async () => {
    // given: an empty legacy session directory
    // when: workspace migrate runs as a JSON dry-run
    // then: the second warning explains that no reviewable files were found
    const root = makeRoot();
    mkdirSync(join(root, '.peaks', SID_A), { recursive: true });
    const result = await runMigrate(['--project', root, '--json']);
    const envelope = parseEnvelope(result.stdout);
    expect(envelope.warnings).toEqual([
      'Legacy session dirs found but no reviewable content to migrate (all files were cross-cutting or transient).'
    ]);
    expect(envelope.data['sessions']).toHaveLength(1);
    expect(envelope.nextActions).toEqual([]);
  });

  it('when a reviewable file is planned in dry-run, should suggest rerunning with --apply', async () => {
    // given: a legacy session holding one reviewable rd file
    // when: workspace migrate runs as a JSON dry-run
    // then: the next action counts the moves and session deletions
    const root = makeRoot();
    writeAt(root, `.peaks/${SID_A}/rd/001-alpha.md`, 'alpha body');
    const result = await runMigrate(['--project', root, '--json']);
    const envelope = parseEnvelope(result.stdout);
    expect(envelope.warnings).toEqual([]);
    expect(envelope.data['wouldMove']).toHaveLength(1);
    expect(envelope.nextActions).toEqual([
      'Re-run with --apply to perform 1 move(s) and delete 0 session dir(s).'
    ]);
  });

  it('when --apply moves a reviewable file, should report the migration and deleted session', async () => {
    // given: a legacy session with one reviewable rd file
    // when: workspace migrate runs with --apply and --json
    // then: the file moves into retrospective and both apply actions are listed
    const root = makeRoot();
    const source = writeAt(root, `.peaks/${SID_A}/rd/001-alpha.md`, 'alpha body');
    const target = join(root, '.peaks', 'retrospective', 'alpha', 'rd', '001-alpha.md');
    const result = await runMigrate(['--project', root, '--apply', '--json']);
    expect(result.exitCode).toBe(0);
    const envelope = parseEnvelope(result.stdout);
    expect(envelope.data['moved']).toHaveLength(1);
    expect(envelope.data['deletedSessions']).toEqual([SID_A]);
    expect(existsSync(source)).toBe(false);
    expect(existsSync(target)).toBe(true);
    expect(envelope.nextActions).toEqual([
      'Migrated 1 file(s) into .peaks/retrospective/.',
      'Deleted 1 emptied session dir(s).'
    ]);
  });

  it('when --apply hits an existing different target, should report the conflict and keep the session', async () => {
    // given: a legacy source and a retrospective target with different content
    // when: workspace migrate runs with --apply and --json
    // then: no move occurs and the conflict next action is emitted
    const root = makeRoot();
    writeAt(root, `.peaks/${SID_A}/rd/001-alpha.md`, 'source body');
    writeAt(root, '.peaks/retrospective/alpha/rd/001-alpha.md', 'different body');
    const result = await runMigrate(['--project', root, '--apply', '--json']);
    const envelope = parseEnvelope(result.stdout);
    expect(envelope.data['moved']).toEqual([]);
    expect(envelope.data['deletedSessions']).toEqual([]);
    expect(envelope.data['conflicts']).toHaveLength(1);
    expect(envelope.nextActions).toEqual([
      '1 file(s) already exist at the target path; review before --apply (or re-run after a partial migrate).'
    ]);
  });
});

describe('(integration) --to-runtime planning, apply, conflicts and idempotence', () => {
  it('when --to-runtime dry-runs mixed canonical and movable sessions, should count both', async () => {
    // given: one top-level-only session and one session already present in _runtime
    // when: workspace migrate --to-runtime runs as a dry-run with --json
    // then: the plan shows one move and one already-canonical skip
    const root = makeRoot();
    writeAt(root, `.peaks/${SID_A}/rd/001-alpha.md`, 'alpha');
    writeAt(root, `.peaks/${SID_B}/rd/001-beta.md`, 'beta');
    writeAt(root, `.peaks/_runtime/${SID_B}/rd/keep.md`, 'runtime');
    const result = await runMigrate(['--project', root, '--to-runtime', '--json']);
    const envelope = parseEnvelope(result.stdout);
    const plans = envelope.data['toRuntimePlans'] as Array<{ action: string }>;
    expect(plans.map((plan) => plan.action).sort()).toEqual(['moved', 'skipped-already-canonical']);
    expect(envelope.nextActions).toContain(
      'Re-run with --apply to move 1 top-level session dir(s) to .peaks/_runtime/; 1 already canonical.'
    );
  });

  it('when every top-level session is already canonical, should say no moves are needed', async () => {
    // given: a top-level legacy session dir with a matching runtime copy
    // when: workspace migrate --to-runtime runs as a dry-run with --json
    // then: the runtime next action reports all sessions as canonical
    const root = makeRoot();
    mkdirSync(join(root, '.peaks', SID_A), { recursive: true });
    mkdirSync(join(root, '.peaks', '_runtime', SID_A), { recursive: true });
    const result = await runMigrate(['--project', root, '--to-runtime', '--json']);
    const envelope = parseEnvelope(result.stdout);
    expect(envelope.nextActions).toEqual([
      'All 1 top-level session dir(s) are already canonical — no moves needed.'
    ]);
  });

  it('when rd/project-scan.md differs from its runtime copy, should report an F15 conflict in dry-run', async () => {
    // given: differing project-scan.md in top-level and runtime copies of one session
    // when: workspace migrate --to-runtime runs as a dry-run with --json
    // then: the plan marks the F15 carve-out and recommends reviewing the response
    const root = makeRoot();
    writeAt(root, `.peaks/${SID_A}/rd/project-scan.md`, 'top copy');
    writeAt(root, `.peaks/_runtime/${SID_A}/rd/project-scan.md`, 'runtime copy');
    const result = await runMigrate(['--project', root, '--to-runtime', '--json']);
    const envelope = parseEnvelope(result.stdout);
    const plans = envelope.data['toRuntimePlans'] as Array<{ action: string }>;
    expect(plans.map((plan) => plan.action)).toEqual(['f15-conflict-project-scan']);
    expect(envelope.nextActions).toEqual([
      'Re-run with --apply to perform 1 move(s) and delete 0 session dir(s).',
      '1 F15 carve-out conflict(s) (rd/project-scan.md differs from runtime copy) — see response.'
    ]);
  });

  it('when --to-runtime applies a move alongside an F15 conflict, should report both runtime actions', async () => {
    // given: one movable top-level session and one F15-conflicting session
    // when: workspace migrate runs with --apply --to-runtime and --json
    // then: the move and conflict counts both appear in nextActions
    const root = makeRoot();
    writeAt(root, `.peaks/${SID_A}/system/keep.txt`, 'keep');
    writeAt(root, `.peaks/project-scan/rd/project-scan.md`, 'existing top target');
    writeAt(root, `.peaks/${SID_B}/rd/project-scan.md`, 'top copy');
    writeAt(root, `.peaks/_runtime/${SID_B}/rd/project-scan.md`, 'runtime copy');
    const result = await runMigrate(['--project', root, '--apply', '--to-runtime', '--json']);
    const envelope = parseEnvelope(result.stdout);
    expect(envelope.data['toRuntimeMoved']).toEqual([SID_A]);
    expect(envelope.data['toRuntimeConflicts']).toHaveLength(1);
    expect(envelope.nextActions).toEqual([
      '1 file(s) already exist at the target path; review before --apply (or re-run after a partial migrate).',
      'Moved 1 top-level session dir(s) to .peaks/_runtime/ (slice 003 --to-runtime).',
      '1 --to-runtime conflict(s) — see response. 1 are F15 carve-outs (deferred to a separate slice).'
    ]);
  });

  it('when --to-runtime runs on a tree with no top-level session dirs, should emit no runtime actions', async () => {
    // given: a .peaks tree containing only an empty _runtime directory
    // when: workspace migrate --to-runtime runs as a dry-run with --json
    // then: there are no runtime plans and no runtime next actions
    const root = makeRoot();
    mkdirSync(join(root, '.peaks', '_runtime'), { recursive: true });
    const result = await runMigrate(['--project', root, '--to-runtime', '--json']);
    const envelope = parseEnvelope(result.stdout);
    expect(envelope.data['toRuntimePlans']).toEqual([]);
    expect(envelope.nextActions).toEqual([]);
  });
});

describe('(render) human-readable dry-run output', () => {
  it('when a dry-run runs without --json, should print the data block and next action lines', async () => {
    // given: a legacy session with one reviewable file
    // when: workspace migrate runs without --json
    // then: stdout carries the compact data JSON followed by a next: line
    const root = makeRoot();
    writeAt(root, `.peaks/${SID_A}/rd/001-alpha.md`, 'alpha');
    const result = await runMigrate(['--project', root]);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain('"wouldMove"');
    expect(result.stdout).toContain(
      'next: Re-run with --apply to perform 1 move(s) and delete 0 session dir(s).'
    );
    expect(result.stderr).toBe('');
  });
});

describe('(a11y) failure envelope and human-facing errors', () => {
  it('when migrateWorkspace throws with --json, should print WORKSPACE_MIGRATE_FAILED and exit 1', async () => {
    // given: migrateWorkspace rejects unexpectedly
    // when: workspace migrate runs with --json
    // then: the failure envelope names the code, keeps the raw project path, and exits 1
    const root = makeRoot();
    control.throwMessage = 'boom';
    const result = await runMigrate(['--project', root, '--apply', '--json']);
    expect(result.exitCode).toBe(1);
    expect(parseEnvelope(result.stdout)).toMatchObject({
      ok: false,
      command: 'workspace.migrate',
      code: 'WORKSPACE_MIGRATE_FAILED',
      message: 'boom',
      data: { projectRoot: root },
      nextActions: ['Verify the project path exists and is writable']
    });
  });

  it('when migrateWorkspace throws without --json, should print the failure code and hint on stderr', async () => {
    // given: migrateWorkspace rejects unexpectedly
    // when: workspace migrate runs without --json
    // then: stderr carries the code, message, and actionable hint with exit 1
    const root = makeRoot();
    control.throwMessage = 'boom';
    const result = await runMigrate(['--project', root, '--apply']);
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('WORKSPACE_MIGRATE_FAILED: boom');
    expect(result.stderr).toContain('- Verify the project path exists and is writable');
  });

  it('when a dry-run has no legacy sessions and no --json, should print the warning on stderr', async () => {
    // given: a project root without .peaks
    // when: workspace migrate runs without --json
    // then: the no-legacy warning is rendered as a warning line and exit stays 0
    const root = makeRoot();
    const result = await runMigrate(['--project', root]);
    expect(result.exitCode).toBe(0);
    expect(result.stderr).toContain(
      'warning: No legacy session directories found under .peaks/. Nothing to migrate.'
    );
  });
});
