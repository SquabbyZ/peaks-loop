// tests/unit/cli/commands/qa-run-command.test.ts
//
// `peaks qa run` through its registered Commander command: the context
// pre-step, session-id guard, flag-driven gate configuration, mutation report
// loading (passed/failed/missing/disabled), detector-triggered next actions,
// failure catch reporter and human/JSON rendering.
//
// Dimensions covered: behavior, render, integration, a11y.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';

const control = vi.hoisted(() => ({
  contextCalls: [] as Array<{ goal: string; project: string; sid: string }>,
  contextError: null as unknown,
  sliceResult: null as null | Record<string, unknown>,
  sliceInputs: [] as Array<Record<string, unknown>>
}));

vi.mock('../../../../src/cli/commands/qa-context-prestep.js', () => ({
  ensureContextForQa: async (goal: string, project: string, sid: string): Promise<void> => {
    control.contextCalls.push({ goal, project, sid });
    if (control.contextError !== null) throw control.contextError;
  }
}));

vi.mock('../../../../src/cli/commands/qa-run-slice.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/cli/commands/qa-run-slice.js')>();
  return {
    ...actual,
    runQaSlice: (
      input: Parameters<typeof actual.runQaSlice>[0]
    ): ReturnType<typeof actual.runQaSlice> => {
      control.sliceInputs.push(input as unknown as Record<string, unknown>);
      if (control.sliceResult !== null) {
        return control.sliceResult as unknown as ReturnType<typeof actual.runQaSlice>;
      }
      return actual.runQaSlice(input);
    }
  };
});

import { registerQaRunCommand } from '../../../../src/cli/commands/qa-run-command.js';
import { BROWSER_REUSE_HINT } from '../../../../src/services/qa/browser-reuse-hint.js';

declareDimensions('tests/unit/cli/commands/qa-run-command.test.ts', [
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
  warnings: string[];
  nextActions: string[];
};

const SHA = 'a'.repeat(64);
const SESSION_DIR = '.peaks/_runtime/sess-fail/mut/mut-report.json';

let ws: TmpWorkspace;
let savedExitCode: string | number | null | undefined;

function makeReport(options: {
  passed: boolean;
  killRate?: number;
  weakRate?: number;
}): Record<string, unknown> {
  return {
    version: '1.0',
    sha256: SHA,
    generatedAt: '2026-01-01T00:00:00.000Z',
    inputSig: 'b'.repeat(64),
    mutation: {
      tool: 'stryker',
      mutantsTotal: 10,
      mutantsKilled: 9,
      mutantsSurvived: 1,
      mutantsTimeout: 0,
      killRate: options.killRate ?? 0.9,
      byFile: []
    },
    assertions: {
      totalAssertions: 10,
      weakAssertions: 1,
      weakRate: options.weakRate ?? 0.05,
      weakPatterns: []
    },
    thresholds: {
      mutationKillRateMin: 0.8,
      weakAssertionRateMax: 0.1,
      passed: options.passed,
      evaluated: { mutation: true, assertions: true }
    },
    followups: []
  };
}

function writeMutReport(sid: string, report: Record<string, unknown>): void {
  const dir = join(ws.path, '.peaks', '_runtime', sid, 'mut');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'mut-report.json'), JSON.stringify(report, null, 2), 'utf8');
}

async function runQa(
  args: readonly string[],
  parseJson = true,
  omitSessionDefault = false
): Promise<{ captured: CapturedIo; exitCode: number; envelope: Envelope }> {
  process.exitCode = 0;
  const { io, captured } = makeCapturedIo();
  const qa = new Command('qa');
  qa.exitOverride();
  registerQaRunCommand(qa, io);
  if (omitSessionDefault) {
    const runCommand = qa.commands.find((command) => command.name() === 'run');
    runCommand?.setOptionValueWithSource('sessionId', undefined, 'cli');
  }
  await qa.parseAsync(['run', ...args], { from: 'user' });
  const exitCode = typeof process.exitCode === 'number' ? process.exitCode : 0;
  const envelope = parseJson
    ? (JSON.parse(captured.stdout[0] as string) as Envelope)
    : ({} as Envelope);
  return { captured, exitCode, envelope };
}

beforeEach(() => {
  ws = useTmpWorkspace('peaks-qa-run-cmd-');
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  control.contextCalls = [];
  control.contextError = null;
  control.sliceResult = null;
  control.sliceInputs = [];
});

afterEach(() => {
  process.exitCode = savedExitCode;
  control.contextCalls = [];
  control.contextError = null;
  control.sliceResult = null;
  control.sliceInputs = [];
  cleanupTmpWorkspace();
});

describe('(behavior) default run and flag-driven gates', () => {
  it('when qa run starts with defaults, should call the pre-step and skip mutation without a report', async () => {
    // given: a temp workspace used as cwd and no mut report on disk
    // when: qa run executes with only --json
    // then: ad-hoc session, default flags and skipped mutation gate reach the slice and exit 0
    const run = await runQa(['--json'], true, true);

    expect(run.exitCode).toBe(0);
    expect(control.contextCalls).toEqual([{ goal: 'qa gate run', project: '.', sid: 'ad-hoc' }]);
    expect(control.sliceInputs).toEqual([
      {
        project: '.',
        sessionId: 'ad-hoc',
        browserEnabled: true,
        maxRestarts: 3,
        detectorEnabled: true,
        events: [],
        mutationReport: null,
        mutationEnabled: true
      }
    ]);
    expect(run.envelope).toMatchObject({
      ok: true,
      command: 'qa.run',
      data: {
        sessionId: 'ad-hoc',
        project: '.',
        browserEnabled: true,
        detectorTriggered: false,
        subAgentPromptHint: BROWSER_REUSE_HINT,
        gates: [
          { name: 'functional', status: 'passed' },
          { name: 'security', status: 'passed' },
          { name: 'browser-e2e', status: 'passed' },
          { name: 'mutation', status: 'skipped', reason: 'peaks mut not run' }
        ]
      },
      nextActions: ['No action required; browser gate passed']
    });
    expect('diagnostic' in run.envelope.data).toBe(false);
    expect('mutSig' in run.envelope.data).toBe(false);
  });

  it('when --no-* flags are passed, should disable each gate and forward custom values', async () => {
    // given: a failing mut report on disk plus all opt-out flags and a custom restart limit
    // when: qa run executes with session-id, no-browser, no-restart-detector, max-restarts and no-mutation
    // then: the slice sees the resolved flags, both gates skip with their reasons and exit is 0
    writeMutReport('sess-flags', makeReport({ passed: false, killRate: 0.2 }));
    const run = await runQa([
      '--project',
      ws.path,
      '--session-id',
      'sess-flags',
      '--no-browser',
      '--no-restart-detector',
      '--max-browser-restarts',
      '5',
      '--no-mutation',
      '--json'
    ]);

    expect(run.exitCode).toBe(0);
    expect(control.contextCalls).toEqual([
      { goal: 'qa gate run', project: ws.path, sid: 'sess-flags' }
    ]);
    expect(control.sliceInputs[0]).toMatchObject({
      project: ws.path,
      sessionId: 'sess-flags',
      browserEnabled: false,
      maxRestarts: 5,
      detectorEnabled: false,
      mutationReport: null,
      mutationEnabled: false
    });
    expect(run.envelope.data).toMatchObject({
      browserEnabled: false,
      gates: [
        { name: 'functional', status: 'passed' },
        { name: 'security', status: 'passed' },
        { name: 'browser-e2e', status: 'skipped', reason: '--no-browser' },
        { name: 'mutation', status: 'skipped', reason: '--no-mutation' }
      ]
    });
    expect(run.envelope.nextActions).toEqual([
      'Browser E2E skipped; run without --no-browser when the slice needs E2E'
    ]);
  });

  it('when the session id is unsafe, should refuse before calling the pre-step or slice', async () => {
    // given: a traversal-shaped --session-id value
    // when: qa run executes with --json
    // then: INVALID_SESSION_ID exits 1 with no context or slice call
    const run = await runQa(['--project', ws.path, '--session-id', '../escape', '--json']);

    expect(run.exitCode).toBe(1);
    expect(run.envelope).toMatchObject({
      ok: false,
      command: 'qa.gate',
      code: 'INVALID_SESSION_ID',
      message: 'Invalid session id: ../escape (must be a single path segment)',
      data: { provided: '../escape' },
      nextActions: ['Pass a session id that is a single path segment']
    });
    expect(control.contextCalls).toEqual([]);
    expect(control.sliceInputs).toEqual([]);
  });
});

describe('(integration) mutation report loading and verdicts', () => {
  it('when a passing mut report exists, should mark mutation passed and surface MUT.sig', async () => {
    // given: a passing mut-report.json for the session in the workspace cwd
    // when: qa run executes for that session with defaults
    // then: the mutation gate passes with the signature and exit is 0
    writeMutReport('sess-pass', makeReport({ passed: true }));

    const run = await runQa(['--project', ws.path, '--session-id', 'sess-pass', '--json']);

    expect(run.exitCode).toBe(0);
    const sliceInput = control.sliceInputs[0] as {
      mutationReport: { sha256: string } | null;
    };
    expect(sliceInput.mutationReport?.sha256).toBe(SHA);
    expect(run.envelope.data.mutSig).toBe(SHA);
    expect(
      (run.envelope.data.gates as Array<Record<string, unknown>>).find(
        (gate) => gate['name'] === 'mutation'
      )
    ).toEqual({ name: 'mutation', status: 'passed', mutSig: SHA });
  });

  it('when a failing mut report exists, should exit 2 and suggest the mutation actions', async () => {
    // given: a failing mut-report.json with a low kill rate
    // when: qa run executes for that session with --json
    // then: the mutation gate fails, exitCode is 2 and next actions name the report path
    writeMutReport('sess-fail', makeReport({ passed: false, killRate: 0.5, weakRate: 0.05 }));

    const run = await runQa(['--project', ws.path, '--session-id', 'sess-fail', '--json']);

    expect(run.exitCode).toBe(2);
    expect(run.envelope.data.mutSig).toBe(SHA);
    expect(
      (run.envelope.data.gates as Array<Record<string, unknown>>).find(
        (gate) => gate['name'] === 'mutation'
      )
    ).toEqual({
      name: 'mutation',
      status: 'failed',
      reason: `mutation kill rate 0.50 < 0.80 (MUT.sig=${SHA})`,
      mutSig: SHA
    });
    expect(run.envelope.nextActions).toEqual([
      'Re-run peaks mut and address the threshold breaches (see reason)',
      'Re-run with --no-mutation to bypass the gate for this slice',
      `mut-report path: ${SESSION_DIR}`
    ]);
  });
});

describe('(behavior) detector-triggered slice result', () => {
  it('when the slice reports detectorTriggered, should exit 2 with detector guidance', async () => {
    // given: a slice override with detectorTriggered true, a diagnostic and no mutation gate
    // when: qa run executes with --json
    // then: the detector next actions are emitted and exit is 2
    control.sliceResult = {
      sessionId: 'sess-det',
      project: ws.path,
      browserEnabled: true,
      gates: [
        { name: 'functional', status: 'passed' },
        { name: 'security', status: 'passed' },
        { name: 'browser-e2e', status: 'failed', reason: 'loop detected' }
      ],
      detectorTriggered: true,
      diagnostic: 'playwright browser restart loop detected (3 restarts)',
      subAgentPromptHint: BROWSER_REUSE_HINT
    };

    const run = await runQa(['--project', ws.path, '--session-id', 'sess-det', '--json']);

    expect(run.exitCode).toBe(2);
    expect(run.envelope.data).toMatchObject({
      detectorTriggered: true,
      diagnostic: 'playwright browser restart loop detected (3 restarts)'
    });
    expect(run.envelope.nextActions).toEqual([
      'Stop the slice and inspect the diagnostic above',
      'Re-run with --no-restart-detector if the close/reopen was intentional',
      'See .peaks/memory/playwright-restart-loop-2026-06-16.md'
    ]);
  });
});

describe('(behavior) failure catch reporter', () => {
  it('when the pre-step throws an Error, should emit QA_RUN_FAILED and exit 1', async () => {
    // given: ensureContextForQa rejecting with an Error
    // when: qa run executes with --json
    // then: QA_RUN_FAILED carries the message and project data and no slice runs
    control.contextError = new Error('context build exploded');

    const run = await runQa(['--json']);

    expect(run.exitCode).toBe(1);
    expect(run.envelope).toMatchObject({
      ok: false,
      command: 'qa.run',
      code: 'QA_RUN_FAILED',
      message: 'context build exploded',
      data: { project: '.' },
      nextActions: ['Check the project path and rerun']
    });
    expect(control.sliceInputs).toEqual([]);
  });

  it('when the pre-step throws a non-Error, should report Unknown error', async () => {
    // given: ensureContextForQa rejecting with a plain string
    // when: qa run executes with --json
    // then: the failure message falls back to Unknown error and exits 1
    control.contextError = 'plain string failure';

    const run = await runQa(['--json']);

    expect(run.exitCode).toBe(1);
    expect(run.envelope).toMatchObject({
      ok: false,
      code: 'QA_RUN_FAILED',
      message: 'Unknown error'
    });
  });
});

describe('(render) and (a11y) human output and registration', () => {
  it('when qa run succeeds without --json, should print data and the next line', async () => {
    // given: a default run with no mut report
    // when: qa run executes without --json
    // then: stdout carries the data JSON and next action while stderr stays empty
    const run = await runQa([], false);

    expect(run.exitCode).toBe(0);
    expect(run.captured.stderr).toEqual([]);
    expect(run.captured.text()).toContain('"sessionId": "ad-hoc"');
    expect(run.captured.text()).toContain('next: No action required; browser gate passed');
  });

  it('when the pre-step fails without --json, should print the failure on stderr', async () => {
    // given: ensureContextForQa rejecting with an Error
    // when: qa run executes without --json
    // then: stdout stays empty, stderr names QA_RUN_FAILED and its action, exit 1
    control.contextError = new Error('human boom');

    const run = await runQa([], false);

    expect(run.exitCode).toBe(1);
    expect(run.captured.stdout).toEqual([]);
    expect(run.captured.stderrText()).toContain('QA_RUN_FAILED: human boom');
    expect(run.captured.stderrText()).toContain('- Check the project path and rerun');
  });

  it('when the command is registered, should expose the run verb and all six options', () => {
    // given: a fresh qa parent command
    // when: registerQaRunCommand attaches the run verb
    // then: run is the only subcommand and exposes every documented option flag
    const { io } = makeCapturedIo();
    const qa = new Command('qa');
    registerQaRunCommand(qa, io);

    expect(qa.commands.map((command) => command.name())).toEqual(['run']);
    const run = qa.commands[0];
    expect(run?.description()).toContain('peaks-qa slice');
    expect(run?.options.map((option) => option.long)).toEqual([
      '--project',
      '--session-id',
      '--no-browser',
      '--max-browser-restarts',
      '--no-restart-detector',
      '--no-mutation',
      '--json'
    ]);
  });
});
