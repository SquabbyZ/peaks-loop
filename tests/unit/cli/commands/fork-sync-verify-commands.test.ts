// tests/unit/cli/commands/fork-sync-verify-commands.test.ts
//
// `peaks fork sync-verify` through its registered Commander command: status
// validation, unknown sync ids, verified/failed transitions, baseline moves,
// project-root resolution and JSON vs text rendering.
//
// Dimensions covered: behavior, render, integration, a11y.

import { Command } from 'commander';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, withEnv, type CapturedIo } from '../../_setup/io.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';

declareDimensions('tests/unit/cli/commands/fork-sync-verify-commands.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const control = vi.hoisted(() => ({
  home: ''
}));

vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>();
  return { ...actual, homedir: () => control.home };
});

import { registerForkSyncVerifyCommand } from '../../../../src/cli/commands/fork-commands-sync-verify.js';
import {
  readForkState,
  writeForkState,
  type ForkBaseline,
  type ForkState,
  type ForkSyncRecord
} from '../../../../src/services/fork/fork-sync-state.js';

type Envelope = {
  ok: boolean;
  command?: string;
  code?: string;
  message?: string;
  data: Record<string, unknown>;
  nextActions: string[];
};

let ws: TmpWorkspace;
let savedExitCode: string | number | null | undefined;

function baseline(overrides: Partial<ForkBaseline> = {}): ForkBaseline {
  return {
    upstream: 'github.com/example/hermes',
    basedOn: 'v1.1.0',
    recordedAt: '2026-01-01T00:00:00.000Z',
    commitsAhead: 0,
    filesChanged: 0,
    ...overrides
  };
}

function record(overrides: Partial<ForkSyncRecord> = {}): ForkSyncRecord {
  return {
    syncId: 'sync-1',
    targetTag: 'v1.20.0',
    plannedAt: '2026-01-01T00:00:00.000Z',
    predictedConflicts: [],
    businessPatches: [],
    status: 'planned',
    ...overrides
  };
}

function seedState(root: string, state: ForkState): void {
  writeForkState(root, state);
}

async function runSyncVerify(args: readonly string[]): Promise<CapturedIo> {
  const { io, captured } = makeCapturedIo();
  const fork = new Command('fork');
  fork.exitOverride();
  registerForkSyncVerifyCommand(fork, io);
  await fork.parseAsync(['sync-verify', ...args], { from: 'user' });
  return captured;
}

function envelopeOf(captured: CapturedIo): Envelope {
  return JSON.parse(captured.stdout.join('\n')) as Envelope;
}

beforeEach(() => {
  ws = useTmpWorkspace('peaks-fork-sync-verify-');
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  control.home = '';
});

afterEach(() => {
  process.exitCode = savedExitCode;
  vi.restoreAllMocks();
  cleanupTmpWorkspace();
});

describe('(behavior) sync-verify status and record updates', () => {
  it('when status is neither verified nor failed, should fail with INVALID_STATUS', async () => {
    // given: a project with a planned sync record and an invalid status value
    // when: sync-verify runs in JSON mode with and without --project
    // then: both runs report INVALID_STATUS and echo the supplied project root
    seedState(ws.path, { version: 1, baseline: null, history: [record()] });

    const withProject = await runSyncVerify([
      '--sync-id',
      'sync-1',
      '--status',
      'bogus',
      '--project',
      ws.path,
      '--json'
    ]);
    const withProjectEnvelope = envelopeOf(withProject);
    expect(withProjectEnvelope).toMatchObject({
      ok: false,
      command: 'fork.sync-verify',
      code: 'INVALID_STATUS',
      message: 'status must be "verified" or "failed" (got "bogus")',
      data: { projectRoot: ws.path },
      nextActions: ['Pass --status verified on success, --status failed on failure.']
    });

    const withoutProject = await runSyncVerify([
      '--sync-id',
      'sync-1',
      '--status',
      'bogus',
      '--json'
    ]);
    const withoutProjectEnvelope = envelopeOf(withoutProject);
    expect(withoutProjectEnvelope.data).toEqual({ projectRoot: '' });
  });

  it('when the sync id is unknown, should report NOT_FOUND in JSON and text modes', async () => {
    // given: a project with no sync history
    // when: sync-verify runs for a missing sync id with and without --json
    // then: the JSON envelope carries NOT_FOUND and the text run writes stderr only
    seedState(ws.path, { version: 1, baseline: null, history: [] });

    const jsonRun = await runSyncVerify([
      '--sync-id',
      'missing',
      '--status',
      'failed',
      '--project',
      ws.path,
      '--json'
    ]);
    expect(envelopeOf(jsonRun)).toMatchObject({
      ok: false,
      code: 'NOT_FOUND',
      message: 'sync id "missing" not found',
      data: { projectRoot: ws.path },
      nextActions: []
    });

    const textRun = await runSyncVerify([
      '--sync-id',
      'missing',
      '--status',
      'failed',
      '--project',
      ws.path
    ]);
    expect(textRun.stderrText()).toContain('NOT_FOUND: sync id "missing" not found');
    expect(textRun.stdout).toEqual([]);
  });

  it('when status is verified, should update the record and move the baseline', async () => {
    // given: a baseline and a planned sync record targeting v1.20.0
    // when: sync-verify marks the record verified with notes
    // then: the envelope moves newBaseline to the target tag and the state is written
    seedState(ws.path, {
      version: 1,
      baseline: baseline({ upstream: 'github.com/example/hermes', basedOn: 'v1.1.0' }),
      history: [record({ syncId: 'sync-1', targetTag: 'v1.20.0' })]
    });

    const captured = await runSyncVerify([
      '--sync-id',
      'sync-1',
      '--status',
      'verified',
      '--notes',
      'merged cleanly',
      '--project',
      ws.path,
      '--json'
    ]);

    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('fork.sync-verify');
    expect(envelope.data).toMatchObject({
      projectRoot: ws.path,
      syncId: 'sync-1',
      status: 'verified',
      notes: 'merged cleanly',
      newBaseline: {
        upstream: 'github.com/example/hermes',
        basedOn: 'v1.20.0',
        commitsAhead: 0,
        filesChanged: 0
      }
    });
    expect(envelope.nextActions).toEqual(['Baseline updated to the synced tag.']);

    const state = readForkState(ws.path);
    expect(state.history[0]).toMatchObject({
      syncId: 'sync-1',
      status: 'verified',
      verificationNotes: 'merged cleanly'
    });
    expect(state.baseline).toMatchObject({
      upstream: 'github.com/example/hermes',
      basedOn: 'v1.20.0'
    });
  });

  it('when verified without a baseline or notes, should default unknown upstream and null notes', async () => {
    // given: a sync record and no fork baseline
    // when: sync-verify marks it verified without --notes
    // then: the new baseline uses the unknown upstream and notes render as null
    seedState(ws.path, { version: 1, baseline: null, history: [record({ syncId: 'sync-2' })] });

    const captured = await runSyncVerify([
      '--sync-id',
      'sync-2',
      '--status',
      'verified',
      '--project',
      ws.path,
      '--json'
    ]);

    const envelope = envelopeOf(captured);
    expect(envelope.data).toMatchObject({
      notes: null,
      newBaseline: { upstream: 'unknown', basedOn: 'v1.20.0' }
    });
    const stored = readForkState(ws.path);
    expect(stored.history[0]).toMatchObject({ syncId: 'sync-2', status: 'verified' });
    expect(stored.history[0]?.verificationNotes).toBeUndefined();
  });

  it('when status is failed, should keep the baseline and print the retry action', async () => {
    // given: a baseline and a planned sync record
    // when: sync-verify marks it failed without --json
    // then: stdout carries the unchanged baseline data and the retry next line
    const original = baseline({ basedOn: 'v1.1.0' });
    seedState(ws.path, {
      version: 1,
      baseline: original,
      history: [record({ syncId: 'sync-1', targetTag: 'v1.20.0' })]
    });

    const captured = await runSyncVerify([
      '--sync-id',
      'sync-1',
      '--status',
      'failed',
      '--notes',
      'conflict',
      '--project',
      ws.path
    ]);

    const text = captured.stdout.join('\n');
    expect(text).toContain('"status": "failed"');
    expect(text).toContain('"basedOn": "v1.1.0"');
    expect(text).toContain('next: Sync marked as failed. Re-run `peaks fork sync-plan` to retry.');
    const stored = readForkState(ws.path);
    expect(stored.baseline).toMatchObject({ basedOn: 'v1.1.0' });
    expect(stored.history[0]).toMatchObject({
      status: 'failed',
      verificationNotes: 'conflict'
    });
  });
});

describe('(render) sync-verify output shapes', () => {
  it('when --json is omitted on a verified update, should print data and next action to stdout', async () => {
    // given: a baseline and planned sync record
    // when: sync-verify marks it verified without --json
    // then: stdout holds the data JSON followed by the next action line
    seedState(ws.path, {
      version: 1,
      baseline: baseline(),
      history: [record({ syncId: 'sync-1' })]
    });

    const captured = await runSyncVerify([
      '--sync-id',
      'sync-1',
      '--status',
      'verified',
      '--project',
      ws.path
    ]);

    const text = captured.stdout.join('\n');
    expect(text).toContain('"newBaseline"');
    expect(text).toContain('next: Baseline updated to the synced tag.');
    expect(captured.stderr).toEqual([]);
  });
});

describe('(a11y) sync-verify human-readable failures', () => {
  it('when status is invalid without --json, should print the code and hint on stderr', async () => {
    // given: a sync-verify call with an invalid status and no JSON flag
    // when: sync-verify runs
    // then: stderr names INVALID_STATUS and the fix hint while stdout stays empty
    const captured = await runSyncVerify([
      '--sync-id',
      'sync-1',
      '--status',
      'bogus',
      '--project',
      ws.path
    ]);

    expect(captured.stdout).toEqual([]);
    expect(captured.stderrText()).toContain(
      'INVALID_STATUS: status must be "verified" or "failed" (got "bogus")'
    );
    expect(captured.stderrText()).toContain(
      '- Pass --status verified on success, --status failed on failure.'
    );
  });
});

describe('(integration) sync-verify project root resolution', () => {
  it('when --project is omitted in a marked project, should resolve the root from cwd', async () => {
    // given: a cwd with a .peaks/config.json marker and a seeded sync record
    // when: sync-verify runs without --project
    // then: the envelope reports the cwd as the project root
    mkdirSync(join(ws.path, '.peaks'), { recursive: true });
    writeFileSync(join(ws.path, '.peaks', 'config.json'), '{}', 'utf8');
    seedState(ws.path, { version: 1, baseline: null, history: [record({ syncId: 'sync-1' })] });

    const captured = await runSyncVerify(['--sync-id', 'sync-1', '--status', 'failed', '--json']);

    const envelope = envelopeOf(captured);
    expect(resolve(String(envelope.data.projectRoot))).toBe(resolve(ws.path));
  });

  it('when --project is omitted at the home boundary, should fall back to cwd', async () => {
    // given: cwd at the mocked home boundary with no project markers
    // when: sync-verify runs for an unknown id without --project
    // then: the envelope falls back to the cwd path
    control.home = ws.path;
    withEnv('HOME', ws.path);
    withEnv('USERPROFILE', ws.path);

    const captured = await runSyncVerify(['--sync-id', 'missing', '--status', 'failed', '--json']);

    const envelope = envelopeOf(captured);
    expect(resolve(String(envelope.data.projectRoot))).toBe(resolve(ws.path));
  });
});
