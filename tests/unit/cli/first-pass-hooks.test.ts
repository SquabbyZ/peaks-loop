// tests/unit/cli/first-pass-hooks.test.ts
//
// The first-pass projection has an automatic slice-boundary hook at two CLI
// call sites: `peaks request transition rd:qa-handoff` and
// `peaks job checkpoint --state done`. The projection and its never-throws
// boundary are covered elsewhere; this file pins the WIRING — that each site
// fires it, surfaces its result, and turns a failure into a warning instead of
// blocking the transition. The boundary module is the only mocked seam.
//
// Dimensions:
//   - behavior:    the hook result the collector returns per trigger
//   - integration: both CLI actions invoke the boundary and carry its result
//   - a11y:        a failed projection is a warning line, never a refusal
//   - render:      OMITTED — envelope shape assertions live under integration

import { Command } from 'commander';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type * as FirstPassBoundaryModule from '../../../src/services/observability/first-pass-boundary.js';
import type * as RequestArtifactServiceModule from '../../../src/services/artifacts/request-artifact-service.js';
import { declareDimensions } from '../_setup/4dim-template.js';
import { makeCapturedIo } from '../_setup/io.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../_setup/tmp-workspace.js';

declareDimensions(
  'tests/unit/cli/first-pass-hooks.test.ts',
  ['behavior', 'integration', 'a11y'],
  [
    {
      dim: 'render',
      reason: 'envelope shape assertions live under integration, not a separate render block'
    }
  ]
);

const __m = vi.hoisted(() => ({
  refreshFirstPassAtSliceBoundary: vi.fn(),
  transitionRequestArtifact: vi.fn()
}));

vi.mock('../../../src/services/observability/first-pass-boundary.js', async (importOriginal) => ({
  ...(await importOriginal<typeof FirstPassBoundaryModule>()),
  refreshFirstPassAtSliceBoundary: __m.refreshFirstPassAtSliceBoundary
}));

vi.mock('../../../src/services/artifacts/request-artifact-service.js', async () => {
  const actual = await vi.importActual<typeof RequestArtifactServiceModule>(
    '../../../src/services/artifacts/request-artifact-service.js'
  );
  return { ...actual, transitionRequestArtifact: __m.transitionRequestArtifact };
});

import { registerJobCommands } from '../../../src/cli/commands/job-commands.js';
import { registerRequestCommands } from '../../../src/cli/commands/request-commands.js';
import { collectQaHandoffHooks } from '../../../src/cli/commands/request-transition-hooks.js';

const REQUEST_ID = '2026-12-02-first-pass-hook-request';
const SESSION_ID = '2026-12-02-session-first-pass-hook';
const JOB_ID = 'first-pass-hook-job';
const RID_LABEL = 'rid-first-pass-hook';
const COMMIT_SHA = 'deadbeef1234567';
const FAILURE_NOTE =
  'auto first-pass projection failed: boom. Re-run `peaks observability first-pass --json` after the transition.';

type Captured = ReturnType<typeof makeCapturedIo>['captured'];

type Envelope = {
  ok: boolean;
  warnings?: string[];
  data: { firstPassRefresh?: unknown; firstPass?: unknown; status?: string };
};

function parseJson(captured: Captured): Envelope {
  return JSON.parse(captured.stdout.join('\n')) as Envelope;
}

function bindSession(wsPath: string): void {
  const runtimeDir = join(wsPath, '.peaks', '_runtime');
  mkdirSync(runtimeDir, { recursive: true });
  writeFileSync(
    join(runtimeDir, 'session.json'),
    `${JSON.stringify({ sessionId: SESSION_ID, projectRoot: wsPath }, null, 2)}\n`,
    'utf8'
  );
}

async function runTransition(state: string, wsPath: string): Promise<Captured> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  registerRequestCommands(program, io);
  await program.parseAsync(
    [
      'request',
      'transition',
      REQUEST_ID,
      '--role',
      'rd',
      '--state',
      state,
      '--project',
      wsPath,
      '--session-id',
      SESSION_ID,
      '--json'
    ],
    { from: 'user' }
  );
  return captured;
}

async function runJob(args: readonly string[], wsPath: string): Promise<Captured> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  registerJobCommands(program, io);
  await program.parseAsync(['job', ...args, '--project', wsPath, '--json'], { from: 'user' });
  return captured;
}

async function seedJob(wsPath: string): Promise<void> {
  bindSession(wsPath);
  await runJob(['init', '--job-id', JOB_ID, '--slice-list', RID_LABEL], wsPath);
}

function doneCheckpoint(wsPath: string): Promise<Captured> {
  return runJob(
    [
      'checkpoint',
      '--job-id',
      JOB_ID,
      '--slice-id',
      'slice-001',
      '--state',
      'done',
      '--commit-sha',
      COMMIT_SHA
    ],
    wsPath
  );
}

describe('Scenario: behavior — the collector refreshes only at rd:qa-handoff', () => {
  let ws: TmpWorkspace;

  beforeEach(() => {
    ws = useTmpWorkspace('peaks-first-pass-hook-');
    __m.refreshFirstPassAtSliceBoundary.mockReset();
    __m.transitionRequestArtifact.mockReset();
  });

  afterEach(() => {
    cleanupTmpWorkspace();
  });

  it('when the boundary is rd:qa-handoff, should invoke the refresh once and attach its result', async () => {
    // given: a refresh that recorded an artifact
    // when: the RD -> QA boundary collector runs
    // then: the boundary ran once with the project root and its result is attached
    const recorded = { recorded: true, artifactPath: '/tmp/all__all.json', verdict: 'hold' };
    __m.refreshFirstPassAtSliceBoundary.mockReturnValue(recorded);
    const hooks = await collectQaHandoffHooks('rd', 'qa-handoff', SESSION_ID, ws.path);
    expect(__m.refreshFirstPassAtSliceBoundary).toHaveBeenCalledTimes(1);
    expect(__m.refreshFirstPassAtSliceBoundary).toHaveBeenCalledWith(ws.path);
    expect(hooks.firstPassRefresh).toEqual(recorded);
    expect(hooks.firstPassWarning).toBeNull();
  });

  it('when the transition is not the slice boundary, should not invoke the refresh', async () => {
    // given: the collector is asked for a non-boundary move
    // when: it runs
    // then: the boundary is never touched and no result is attached
    const hooks = await collectQaHandoffHooks('rd', 'implemented', SESSION_ID, ws.path);

    expect(__m.refreshFirstPassAtSliceBoundary).not.toHaveBeenCalled();
    expect(hooks.firstPassRefresh).toBeNull();
    expect(hooks.firstPassWarning).toBeNull();
  });
});

describe('Scenario: integration — the transition command surfaces the first-pass result', () => {
  let ws: TmpWorkspace;

  beforeEach(() => {
    ws = useTmpWorkspace('peaks-first-pass-hook-request-');
    __m.refreshFirstPassAtSliceBoundary.mockReset();
    __m.transitionRequestArtifact.mockReset();
    __m.transitionRequestArtifact.mockResolvedValue({
      role: 'rd',
      requestId: REQUEST_ID,
      state: 'qa-handoff',
      sessionId: SESSION_ID
    });
  });

  afterEach(() => {
    cleanupTmpWorkspace();
  });

  it('when the refresh succeeds, should carry firstPassRefresh in the transition envelope', async () => {
    // given: a recorded refresh
    // when: request transition rd -> qa-handoff runs
    // then: the envelope is ok, carries the result, and warns about nothing
    const recorded = { recorded: true, artifactPath: '/tmp/all__all.json', verdict: 'hold' };
    __m.refreshFirstPassAtSliceBoundary.mockReturnValue(recorded);
    const captured = await runTransition('qa-handoff', ws.path);
    const envelope = parseJson(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.data.firstPassRefresh).toEqual(recorded);
    expect(envelope.warnings).toEqual([]);
  });

  it('when the refresh fails, should surface its note as a warning and stay ok', async () => {
    // given: a boundary that reported a failure
    // when: request transition rd -> qa-handoff runs
    // then: the transition still succeeds and the note is a warning
    const failed = { recorded: false, note: FAILURE_NOTE };
    __m.refreshFirstPassAtSliceBoundary.mockReturnValue(failed);
    const captured = await runTransition('qa-handoff', ws.path);
    const envelope = parseJson(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.data.firstPassRefresh).toEqual(failed);
    expect(envelope.warnings).toEqual([FAILURE_NOTE]);
  });
});

describe('Scenario: integration — the job checkpoint refreshes only on a completed slice', () => {
  let ws: TmpWorkspace;

  beforeEach(() => {
    ws = useTmpWorkspace('peaks-first-pass-hook-job-');
    __m.refreshFirstPassAtSliceBoundary.mockReset();
    __m.transitionRequestArtifact.mockReset();
  });

  afterEach(() => {
    cleanupTmpWorkspace();
  });

  it('when checkpoint --state done runs, should invoke the refresh once and carry its result', async () => {
    // given: a seeded job and a recorded refresh
    // when: the slice is checkpointed done
    // then: the boundary ran once and the envelope carries firstPass
    await seedJob(ws.path);
    const recorded = { recorded: true, artifactPath: '/tmp/all__all.json', verdict: 'hold' };
    __m.refreshFirstPassAtSliceBoundary.mockReturnValue(recorded);
    const captured = await doneCheckpoint(ws.path);
    expect(__m.refreshFirstPassAtSliceBoundary).toHaveBeenCalledTimes(1);
    expect(__m.refreshFirstPassAtSliceBoundary).toHaveBeenCalledWith(ws.path);
    const envelope = parseJson(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.data.status).toBe('done');
    expect(envelope.data.firstPass).toEqual(recorded);
    expect(envelope.warnings).toEqual([]);
  });

  it('when checkpoint --state failed runs, should not invoke the refresh', async () => {
    // given: a seeded job
    // when: the slice is checkpointed failed
    // then: no slice boundary was crossed and the boundary never ran
    await seedJob(ws.path);
    const captured = await runJob(
      [
        'checkpoint',
        '--job-id',
        JOB_ID,
        '--slice-id',
        'slice-001',
        '--state',
        'failed',
        '--reason',
        'blocked by plan'
      ],
      ws.path
    );
    expect(__m.refreshFirstPassAtSliceBoundary).not.toHaveBeenCalled();
    const envelope = parseJson(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.data.firstPass).toBeNull();
  });
});

describe('Scenario: a11y — a failed first-pass projection never blocks the checkpoint', () => {
  let ws: TmpWorkspace;

  beforeEach(() => {
    ws = useTmpWorkspace('peaks-first-pass-hook-a11y-');
    __m.refreshFirstPassAtSliceBoundary.mockReset();
    __m.transitionRequestArtifact.mockReset();
  });

  afterEach(() => {
    cleanupTmpWorkspace();
  });

  it('when the refresh reports a failure, should keep the checkpoint ok and warn', async () => {
    // given: a seeded job and a failing refresh
    // when: the slice is checkpointed done
    // then: the checkpoint is still ok and the failure is a warning
    await seedJob(ws.path);
    __m.refreshFirstPassAtSliceBoundary.mockReturnValue({ recorded: false, note: FAILURE_NOTE });
    const captured = await doneCheckpoint(ws.path);
    const envelope = parseJson(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.data.status).toBe('done');
    expect(envelope.warnings).toEqual([FAILURE_NOTE]);
  });
});
