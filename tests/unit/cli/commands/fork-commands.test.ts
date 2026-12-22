// tests/unit/cli/commands/fork-commands.test.ts
//
// `peaks fork status|upstream-check|sync-plan|sync` through the registered
// Commander commands: state reads, drift warnings, stable-tag filtering,
// plan/execution writes, missing sync ids and project-root resolution.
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

declareDimensions('tests/unit/cli/commands/fork-commands.test.ts', [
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

import { registerForkCommands } from '../../../../src/cli/commands/fork-commands.js';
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

beforeEach(() => {
  ws = useTmpWorkspace('peaks-fork-cmd-');
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  control.home = '';
});

afterEach(() => {
  process.exitCode = savedExitCode;
  vi.restoreAllMocks();
  cleanupTmpWorkspace();
});

async function runFork(args: readonly string[]): Promise<CapturedIo> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  registerForkCommands(program, io);
  await program.parseAsync(['fork', ...args], { from: 'user' });
  return captured;
}

function envelopeOf(captured: CapturedIo): Envelope {
  return JSON.parse(captured.stdout.join('\n')) as Envelope;
}

describe('(behavior) fork status and upstream check', () => {
  it('when the project has no fork state, should report an empty status report', async () => {
    // given: a temp project with no .peaks/fork-state.json
    // when: fork status runs with --json
    // then: the report has no baseline, no syncs and no drift warning
    const captured = await runFork(['status', '--project', ws.path, '--json']);

    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('fork.status');
    expect(envelope.data).toMatchObject({
      projectRoot: ws.path,
      report: {
        hasBaseline: false,
        baseline: null,
        syncCount: 0,
        lastSync: null,
        driftWarning: false
      }
    });
    expect(envelope.nextActions).toEqual(['No sync action recommended at this time.']);
    expect(process.exitCode).toBe(0);
  });

  it('when drift exceeds 30 commits, should warn and render the report as text', async () => {
    // given: a fork state with 31 commits ahead and one sync record
    // when: fork status runs without --json
    // then: stdout carries driftWarning true and the drift next line
    seedState(ws.path, {
      version: 1,
      baseline: baseline({ commitsAhead: 31 }),
      history: [record()]
    });

    const captured = await runFork(['status', '--project', ws.path]);

    const text = captured.stdout.join('\n');
    expect(text).toContain('"driftWarning": true');
    expect(text).toContain('"syncCount": 1');
    expect(text).toContain('"lastSync"');
    expect(text).toContain('next: Drift exceeds 30 commits');
  });

  it('when available tags include pre-releases, should filter them and recommend stable tags', async () => {
    // given: no baseline and a tag list mixing stable, pre-release and blank entries
    // when: fork upstream-check runs with --json
    // then: only stable tags are recommended and blanks are dropped
    const captured = await runFork([
      'upstream-check',
      '--tags',
      'v1.0.0, v1.2.0-beta, v1.1.0, v2.0.0-rc.1, , v1.3.0',
      '--project',
      ws.path,
      '--json'
    ]);

    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('fork.upstream-check');
    expect(envelope.data).toMatchObject({
      projectRoot: ws.path,
      currentBaseline: null,
      totalAvailableTags: 5,
      recommendedTags: ['v1.0.0', 'v1.1.0', 'v1.3.0'],
      nextRecommended: 'v1.0.0'
    });
    expect(envelope.nextActions).toEqual(['Recommended next sync target: v1.0.0']);
  });

  it('when the baseline is the newest stable tag, should report no newer recommendation', async () => {
    // given: a baseline at v2.0.0 and tags all at or below it
    // when: fork upstream-check runs without --json and then with an unlisted baseline
    // then: the first run recommends nothing while the second lists all stable tags
    seedState(ws.path, { version: 1, baseline: baseline({ basedOn: 'v2.0.0' }), history: [] });

    const emptyRun = await runFork([
      'upstream-check',
      '--tags',
      'v1.0.0,v2.0.0,v3.0.0-alpha',
      '--project',
      ws.path
    ]);
    const emptyText = emptyRun.stdout.join('\n');
    expect(emptyText).toContain('"currentBaseline": "v2.0.0"');
    expect(emptyText).toContain('"recommendedTags": []');
    expect(emptyText).toContain('"nextRecommended": null');
    expect(emptyText).toContain('next: No stable tags newer than the current baseline.');

    const unlistedRun = await runFork([
      'upstream-check',
      '--tags',
      'v1.0.0,v1.5.0',
      '--project',
      ws.path,
      '--json'
    ]);
    expect(envelopeOf(unlistedRun).data).toMatchObject({
      currentBaseline: 'v2.0.0',
      recommendedTags: ['v1.0.0', 'v1.5.0'],
      nextRecommended: 'v1.0.0'
    });
  });
});

describe('(render) sync planning and execution', () => {
  it('when a sync plan lists conflicts and patches, should persist the planned record', async () => {
    // given: a sync-plan invocation with conflicts and patches
    // when: fork sync-plan runs with --json
    // then: the record is written to fork-state.json and both next steps are printed
    const captured = await runFork([
      'sync-plan',
      '--upstream',
      'v1.20.0',
      '--conflicts',
      'a.ts, b.ts',
      '--patches',
      'patch-1, patch-2',
      '--project',
      ws.path,
      '--json'
    ]);

    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('fork.sync-plan');
    const syncId = String(envelope.data.syncId);
    expect(syncId.startsWith('sync-')).toBe(true);
    expect(syncId.endsWith('-v1.20.0')).toBe(true);
    expect(envelope.data.record).toMatchObject({
      targetTag: 'v1.20.0',
      predictedConflicts: ['a.ts', 'b.ts'],
      businessPatches: ['patch-1', 'patch-2'],
      status: 'planned'
    });
    expect(envelope.nextActions[0]).toContain(`fork sync --sync-id ${syncId}`);
    expect(envelope.nextActions[1]).toContain('fork sync-verify --sync-id');
    const state = readForkState(ws.path);
    expect(state.history).toHaveLength(1);
    expect(state.history[0]?.syncId).toBe(syncId);
  });

  it('when sync-plan omits patches and filters an empty conflict list, should default both lists', async () => {
    // given: a sync-plan with --conflicts set to whitespace/commas and no --patches
    // when: fork sync-plan runs without --json
    // then: both lists are empty in the data JSON and the plan is appended
    const captured = await runFork([
      'sync-plan',
      '--upstream',
      'v1.21.0',
      '--conflicts',
      ' , ',
      '--project',
      ws.path
    ]);

    const text = captured.stdout.join('\n');
    expect(text).toContain('"predictedConflicts": []');
    expect(text).toContain('"businessPatches": []');
    expect(text).toContain('"targetTag": "v1.21.0"');
    expect(text).toContain('next: Run `peaks fork sync --sync-id');
    expect(readForkState(ws.path).history).toHaveLength(1);
  });

  it('when the sync id exists, should mark it in-progress in JSON and text modes', async () => {
    // given: a seeded planned sync record with sync id sync-1
    // when: fork sync runs once with --json and once without it
    // then: both report in-progress and the stored record is updated
    seedState(ws.path, {
      version: 1,
      baseline: null,
      history: [record({ syncId: 'sync-1', targetTag: 'v1.20.0' })]
    });

    const jsonRun = await runFork(['sync', '--sync-id', 'sync-1', '--project', ws.path, '--json']);
    const envelope = envelopeOf(jsonRun);
    expect(envelope.ok).toBe(true);
    expect(envelope.data).toMatchObject({
      projectRoot: ws.path,
      syncId: 'sync-1',
      status: 'in-progress',
      targetTag: 'v1.20.0'
    });
    expect(readForkState(ws.path).history[0]?.status).toBe('in-progress');

    const textRun = await runFork(['sync', '--sync-id', 'sync-1', '--project', ws.path]);
    const text = textRun.stdout.join('\n');
    expect(text).toContain('"status": "in-progress"');
    expect(text).toContain('next: Now run the actual git fetch + merge');
  });
});

describe('(a11y) missing sync ids', () => {
  it('when the sync id is unknown, should fail with NOT_FOUND in JSON and text modes', async () => {
    // given: a project with no matching sync record
    // when: fork sync runs with --json and then without it
    // then: JSON carries NOT_FOUND and the text run writes the failure to stderr
    const jsonRun = await runFork(['sync', '--sync-id', 'missing', '--project', ws.path, '--json']);
    const envelope = envelopeOf(jsonRun);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('NOT_FOUND');
    expect(envelope.message).toBe('sync id "missing" not found in fork-state.json');
    expect(envelope.data).toMatchObject({ projectRoot: ws.path });
    expect(envelope.nextActions[0]).toContain('fork sync-plan');

    const textRun = await runFork(['sync', '--sync-id', 'missing', '--project', ws.path]);
    expect(textRun.stderrText()).toContain('NOT_FOUND: sync id "missing" not found');
    expect(textRun.stdout).toEqual([]);
  });
});

describe('(integration) project root resolution', () => {
  it('when --project is omitted in a marked project, should resolve root from cwd', async () => {
    // given: a cwd with a safe .peaks/config.json marker
    // when: status, upstream-check, sync-plan and sync run without --project
    // then: every envelope reports the cwd as the project root
    mkdirSync(join(ws.path, '.peaks'), { recursive: true });
    writeFileSync(join(ws.path, '.peaks', 'config.json'), '{}', 'utf8');
    const root = (captured: CapturedIo): string => String(envelopeOf(captured).data.projectRoot);

    const statusRun = await runFork(['status', '--json']);
    expect(resolve(root(statusRun))).toBe(resolve(ws.path));

    const checkRun = await runFork(['upstream-check', '--tags', 'v1.0.0', '--json']);
    expect(resolve(root(checkRun))).toBe(resolve(ws.path));

    const planRun = await runFork(['sync-plan', '--upstream', 'v1.0.0', '--json']);
    expect(resolve(root(planRun))).toBe(resolve(ws.path));
    const syncId = String(envelopeOf(planRun).data.syncId);

    const syncRun = await runFork(['sync', '--sync-id', syncId, '--json']);
    expect(resolve(root(syncRun))).toBe(resolve(ws.path));
  });

  it('when --project is omitted and the cwd is the home boundary, should fall back to cwd', async () => {
    // given: cwd at the mocked home boundary with no project markers
    // when: status, upstream-check, sync-plan and sync run without --project
    // then: every envelope falls back to the cwd path
    control.home = ws.path;
    withEnv('HOME', ws.path);
    withEnv('USERPROFILE', ws.path);
    const root = (captured: CapturedIo): string => String(envelopeOf(captured).data.projectRoot);

    const statusRun = await runFork(['status', '--json']);
    expect(resolve(root(statusRun))).toBe(resolve(ws.path));

    const checkRun = await runFork(['upstream-check', '--tags', 'v1.0.0', '--json']);
    expect(resolve(root(checkRun))).toBe(resolve(ws.path));

    const planRun = await runFork(['sync-plan', '--upstream', 'v1.0.0', '--json']);
    expect(resolve(root(planRun))).toBe(resolve(ws.path));
    const syncId = String(envelopeOf(planRun).data.syncId);

    const syncRun = await runFork(['sync', '--sync-id', syncId, '--json']);
    expect(resolve(root(syncRun))).toBe(resolve(ws.path));
  });
});
