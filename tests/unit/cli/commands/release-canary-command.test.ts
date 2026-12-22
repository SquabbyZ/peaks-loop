// tests/unit/cli/commands/release-canary-command.test.ts
//
// `peaks release canary`: the changeset hard gate, precheck blocker mapping,
// percent validation, release state transitions and every printed outcome
// envelope (JSON and human). `runAllLayers` is mocked so the test never probes
// the real npm registry; the changeset gate and release state stay real on tmp.
//
// Dimensions covered: behavior, render, integration, a11y.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Command } from 'commander';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';

type TestLayer = {
  status: 'ok' | 'warning' | 'blocker';
  message: string;
  remediation: string;
};

const control = vi.hoisted(() => ({
  snapshotAt: '2026-12-22T00:00:00.000Z',
  layers: {} as Record<string, TestLayer>
}));

function layer(status: TestLayer['status'], message = 'ok', remediation = ''): TestLayer {
  return { status, message, remediation };
}

function okLayers(): Record<string, TestLayer> {
  return {
    rootVsShared: layer('ok'),
    tagCollision: layer('ok'),
    changesetStaged: layer('ok'),
    workspaceLockstep: layer('ok'),
    registryPublished: layer('ok'),
    packageVersionBumped: layer('ok')
  };
}

vi.mock('../../../../src/services/release/version-precheck-service.js', () => ({
  runAllLayers: (opts: { projectRoot: string; strict?: boolean }) => ({
    ok: true,
    overall: 'ok',
    rootVersion: '1.0.0',
    strict: opts.strict === true,
    snapshotAt: control.snapshotAt,
    layers: control.layers
  })
}));

import {
  executeCanaryAction,
  registerReleaseCanaryCommand
} from '../../../../src/cli/commands/release-canary-command.js';
import {
  readReleaseState,
  writeReleaseState,
  type ReleaseStage
} from '../../../../src/services/release/release-state.js';

declareDimensions('tests/unit/cli/commands/release-canary-command.test.ts', [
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
  data?: Record<string, unknown>;
  nextActions: string[];
};

const T0 = '2026-12-22T00:00:00.000Z';
const roots: string[] = [];
let savedExitCode: string | number | null | undefined;

function makeProject(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-release-canary-'));
  roots.push(root);
  return root;
}

function seedStage(root: string, stage: ReleaseStage): void {
  writeReleaseState(root, {
    version: 1,
    active: {
      version: '1.0.0',
      currentStage: stage,
      stageHistory: [{ stage, at: T0 }],
      createdAt: T0
    },
    history: []
  });
}

async function runCanary(args: readonly string[]): Promise<{
  captured: CapturedIo;
  exitCode: number;
}> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  registerReleaseCanaryCommand(program, io);
  await program.parseAsync(['canary', ...args], { from: 'user' });
  return {
    captured,
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0
  };
}

function parseEnvelope(captured: CapturedIo): Envelope {
  return JSON.parse(captured.text()) as Envelope;
}

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  control.layers = okLayers();
});

afterEach(() => {
  process.exitCode = savedExitCode;
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

describe('(behavior) executeCanaryAction outcomes', () => {
  it('when a precheck layer is a blocker, should return PRECHECK_BLOCKER with the layer details', () => {
    // given: a precheck envelope whose rootVsShared layer blocks
    // when: the canary action runs
    // then: the blocker outcome names the layer and carries its message
    const root = makeProject();
    const blocker = layer('blocker', 'versions differ', 're-sync versions');
    control.layers.rootVsShared = blocker;
    const { io } = makeCapturedIo();
    const outcome = executeCanaryAction({ percent: '10' }, io, root);
    expect(outcome.ok).toBe(false);
    expect(outcome.status).toBe('PRECHECK_BLOCKER');
    expect(outcome.blockerLayer).toEqual({ name: 'rootVsShared', result: blocker });
    expect(outcome.payload).toEqual({
      projectRoot: root,
      precheckSnapshotAt: control.snapshotAt,
      layer: 'rootVsShared',
      message: 'versions differ',
      remediation: 're-sync versions'
    });
  });

  it('when --percent is outside the canary vocabulary, should return INVALID_PERCENT', () => {
    // given: a clean precheck and a percent value that is neither 10 nor 50
    // when: the canary action runs with percent 25
    // then: the outcome rejects the percent and reports the provided value
    const root = makeProject();
    const { io } = makeCapturedIo();
    const outcome = executeCanaryAction({ percent: '25' }, io, root);
    expect(outcome).toMatchObject({
      ok: false,
      status: 'INVALID_PERCENT',
      payload: { projectRoot: root, got: '25' }
    });
  });

  it('when no active release exists, should return INVALID_TRANSITION with the transition error', () => {
    // given: a clean precheck and no release state file
    // when: the canary action asks for percent 10
    // then: the state machine refuses with no active release
    const root = makeProject();
    const { io } = makeCapturedIo();
    const outcome = executeCanaryAction({ percent: '10' }, io, root);
    expect(outcome).toMatchObject({
      ok: false,
      status: 'INVALID_TRANSITION',
      payload: { projectRoot: root, error: 'no active release' }
    });
  });

  it('when percent 10 runs on a planned release, should write canary-10 and suggest percent 50', () => {
    // given: an active release at stage planned
    // when: the canary action runs with percent 10 and a note
    // then: the state file advances and the next action names percent 50
    const root = makeProject();
    seedStage(root, 'planned');
    const { io } = makeCapturedIo();
    const outcome = executeCanaryAction({ percent: '10', note: 'first canary' }, io, root);
    expect(outcome).toMatchObject({
      ok: true,
      status: 'OK',
      payload: {
        projectRoot: root,
        percent: 10,
        currentStage: 'canary-10',
        nextAction: 'peaks release canary --percent 50'
      }
    });
    const state = readReleaseState(root);
    expect(state.active?.currentStage).toBe('canary-10');
    expect(state.active?.stageHistory.at(-1)).toMatchObject({
      stage: 'canary-10',
      note: 'first canary'
    });
  });

  it('when percent 50 runs on a canary-10 release, should write canary-50 and suggest promote', () => {
    // given: an active release already at canary-10
    // when: the canary action runs with percent 50
    // then: the state file advances to canary-50 and the next action is promote
    const root = makeProject();
    seedStage(root, 'canary-10');
    const { io } = makeCapturedIo();
    const outcome = executeCanaryAction({ percent: '50' }, io, root);
    expect(outcome).toMatchObject({
      ok: true,
      status: 'OK',
      payload: {
        percent: 50,
        currentStage: 'canary-50',
        nextAction: 'peaks release promote'
      }
    });
    expect(readReleaseState(root).active?.currentStage).toBe('canary-50');
  });
});

describe('(a11y) command precheck and changeset refusals', () => {
  it('when staged changesets exist, should refuse with CHANGESET_BLOCKED and exit 1', async () => {
    // given: a project with a staged .changeset markdown file
    // when: release canary runs with --json
    // then: the changeset gate blocks before precheck and names the staged file
    const root = makeProject();
    mkdirSync(join(root, '.changeset'), { recursive: true });
    writeFileSync(join(root, '.changeset', 'feature.md'), '# changeset', 'utf8');
    const { captured, exitCode } = await runCanary([
      '--percent',
      '10',
      '--project',
      root,
      '--json'
    ]);
    const envelope = parseEnvelope(captured);
    expect(exitCode).toBe(1);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'release.canary',
      code: 'CHANGESET_BLOCKED',
      data: { projectRoot: root, state: 'staged-present', stagedFiles: ['feature.md'] }
    });
    expect(typeof envelope.data?.['snapshotAt']).toBe('string');
    expect(envelope.nextActions[0]).toContain('peaks changeset check --project');
  });

  it('when staged changesets exist without --json, should print the refusal to stderr', async () => {
    // given: a project with a staged changeset and no --json flag
    // when: release canary runs
    // then: the human printer receives CHANGESET_BLOCKED and the exit code is 1
    const root = makeProject();
    mkdirSync(join(root, '.changeset'), { recursive: true });
    writeFileSync(join(root, '.changeset', 'feature.md'), '# changeset', 'utf8');
    const { captured, exitCode } = await runCanary(['--percent', '10', '--project', root]);
    expect(exitCode).toBe(1);
    expect(captured.text()).toBe('');
    expect(captured.stderrText()).toContain('CHANGESET_BLOCKED');
  });

  it('when a precheck layer blocks, should print PRECHECK_BLOCKER with all three next actions', async () => {
    // given: a precheck whose rootVsShared layer is a blocker
    // when: release canary runs with --json
    // then: the envelope names the layer, its message and the remediation
    const root = makeProject();
    control.layers.rootVsShared = layer('blocker', 'version mismatch', 'bump the shared version');
    const { captured } = await runCanary(['--percent', '10', '--project', root, '--json']);
    const envelope = parseEnvelope(captured);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'release.canary',
      code: 'PRECHECK_BLOCKER',
      message: "precheck blocker on layer 'rootVsShared': version mismatch",
      data: {
        projectRoot: root,
        precheckSnapshotAt: control.snapshotAt,
        layer: 'rootVsShared',
        message: 'version mismatch',
        remediation: 'bump the shared version'
      }
    });
    expect(envelope.nextActions).toEqual([
      `Run 'peaks release precheck --project ${root}' for the full 6-layer envelope.`,
      `Run 'peaks release precheck --strict' to also surface warning-layer issues.`,
      `Remediation: bump the shared version`
    ]);
  });

  it('when --percent is invalid, should print INVALID_PERCENT with the provided value', async () => {
    // given: a clean project root
    // when: release canary runs with percent 25 and --json
    // then: the envelope names INVALID_PERCENT and echoes the bad value
    const root = makeProject();
    const { captured } = await runCanary(['--percent', '25', '--project', root, '--json']);
    const envelope = parseEnvelope(captured);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'release.canary',
      code: 'INVALID_PERCENT',
      message: '--percent must be 10 or 50 (got "25")',
      data: { projectRoot: root, got: '25' }
    });
  });

  it('when the release transition is invalid, should print INVALID_TRANSITION', async () => {
    // given: a clean project with no active release
    // when: release canary runs with percent 10 and --json
    // then: the envelope carries the state-machine refusal message
    const root = makeProject();
    const { captured } = await runCanary(['--percent', '10', '--project', root, '--json']);
    const envelope = parseEnvelope(captured);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'release.canary',
      code: 'INVALID_TRANSITION',
      message: 'no active release'
    });
  });
});

describe('(render) successful canary envelopes', () => {
  it('when percent 10 succeeds with --json, should print the ok envelope', async () => {
    // given: a planned release
    // when: release canary runs with --json
    // then: the ok envelope reports the new stage and next action
    const root = makeProject();
    seedStage(root, 'planned');
    const { captured } = await runCanary(['--percent', '10', '--project', root, '--json']);
    const envelope = parseEnvelope(captured);
    expect(envelope).toMatchObject({
      ok: true,
      command: 'release.canary',
      data: {
        projectRoot: root,
        percent: 10,
        currentStage: 'canary-10',
        nextAction: 'peaks release canary --percent 50'
      },
      nextActions: []
    });
  });

  it('when percent 50 succeeds without --json and only a README changeset, should print data and next line', async () => {
    // given: a canary-10 release and a .changeset directory holding only README.md
    // when: release canary runs without --json
    // then: the human printer emits the data payload and the next action line
    const root = makeProject();
    seedStage(root, 'canary-10');
    mkdirSync(join(root, '.changeset'), { recursive: true });
    writeFileSync(join(root, '.changeset', 'README.md'), '# changesets', 'utf8');
    const { captured } = await runCanary(['--percent', '50', '--project', root]);
    expect(captured.text()).toContain('"currentStage": "canary-50"');
    expect(captured.text()).toContain('"nextAction": "peaks release promote"');
    expect(captured.stderrText()).toBe('');
  });
});
