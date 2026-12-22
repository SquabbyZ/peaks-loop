// tests/unit/cli/commands/observability-commands-baseline.test.ts
//
// `runBaseline` — the `peaks observability baseline` handler: print mode with
// and without session data, `--write`, and every `--check` verdict (missing
// artifact, no session data, drift, passing comparison, malformed artifact).
//
// Dimensions covered: behavior, render, integration, a11y.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import { runBaseline } from '../../../../src/cli/commands/observability-commands-baseline.js';
import {
  RESULTS_BASELINE_RELATIVE_PATH,
  type ResultsBaseline
} from '../../../../src/services/observability/results-baseline.js';

declareDimensions('tests/unit/cli/commands/observability-commands-baseline.test.ts', [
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

type BaselineData = {
  mode: 'print' | 'write' | 'check';
  path?: string;
  trackedPath?: string;
  drifts?: unknown[];
  baseline: ResultsBaseline;
};

const SESSION_ID = '2026-01-01-session-baseline-cmd';
let ws: string;
let savedExitCode: string | number | null | undefined;

function seedSessionData(root: string): void {
  const dir = join(root, '.peaks', '_runtime', SESSION_ID, 'metrics');
  mkdirSync(dir, { recursive: true });
  const events = [
    {
      schemaVersion: 1,
      ts: '2026-01-01T00:00:00.000Z',
      sessionId: SESSION_ID,
      category: 'slice-transition',
      sliceRid: 'slice-baseline-cmd',
      detail: { to: 'implemented', artifactRole: 'rd' }
    },
    {
      schemaVersion: 1,
      ts: '2026-01-01T00:00:01.000Z',
      sessionId: SESSION_ID,
      category: 'slice-transition',
      sliceRid: 'slice-baseline-cmd',
      detail: { to: 'handed-off', artifactRole: 'rd' }
    }
  ];
  writeFileSync(
    join(dir, 'slices.jsonl'),
    `${events.map((event) => JSON.stringify(event)).join('\n')}\n`,
    'utf8'
  );
}

function trackedPathOf(root: string): string {
  return join(root, '.peaks', 'observability', 'results-baseline.json');
}

function runObservabilityBaseline(options: {
  project?: string;
  json?: boolean;
  write?: boolean;
  check?: boolean;
}): { exitCode: number; envelope: Envelope } {
  process.exitCode = 0;
  const { io, captured } = makeCapturedIo();
  runBaseline(io, options);
  const exitCode = typeof process.exitCode === 'number' ? process.exitCode : 0;
  const envelope = JSON.parse(captured.text()) as Envelope;
  return { exitCode, envelope };
}

beforeEach(() => {
  ws = mkdtempSync(join(tmpdir(), 'peaks-obs-baseline-cmd-'));
  savedExitCode = process.exitCode;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  rmSync(ws, { recursive: true, force: true });
});

describe('(behavior) observability baseline print mode', () => {
  it('when there is no session data, should print an empty baseline with a warning', () => {
    // given: a project root with no metrics files
    // when: runBaseline prints the computed baseline
    // then: the print envelope warns that the empty baseline is not a measurement
    const run = runObservabilityBaseline({ project: ws, json: true });

    expect(run.exitCode).toBe(0);
    expect(run.envelope.ok).toBe(true);
    expect(run.envelope.command).toBe('observability.baseline');
    const data = run.envelope.data as unknown as BaselineData;
    expect(data.mode).toBe('print');
    expect(data.baseline.population.sliceCount).toBe(0);
    expect(run.envelope.warnings).toEqual([
      'No observability session data found — the computed baseline is empty and is NOT a meaningful measurement.'
    ]);
  });

  it('when session data exists, should print the baseline without the empty warning', () => {
    // given: a project root with one recorded slice
    // when: runBaseline prints the computed baseline
    // then: warnings are empty and the population reports the slice
    const project = join(ws, 'seeded-print');
    mkdirSync(project, { recursive: true });
    seedSessionData(project);

    const run = runObservabilityBaseline({ project, json: true });

    expect(run.exitCode).toBe(0);
    expect(run.envelope.warnings).toEqual([]);
    const data = run.envelope.data as unknown as BaselineData;
    expect(data.mode).toBe('print');
    expect(data.baseline.population.sliceCount).toBeGreaterThan(0);
  });
});

describe('(integration) observability baseline write and check', () => {
  it('when --write runs, should create the tracked artifact and report its path', () => {
    // given: a project with recorded session data
    // when: runBaseline runs with write true
    // then: the tracked file exists and the envelope reports mode write and path
    const project = join(ws, 'write');
    mkdirSync(project, { recursive: true });
    seedSessionData(project);

    const run = runObservabilityBaseline({ project, write: true, json: true });

    expect(run.exitCode).toBe(0);
    expect(run.envelope.ok).toBe(true);
    const data = run.envelope.data as unknown as BaselineData;
    expect(data.mode).toBe('write');
    expect(data.path).toBe(trackedPathOf(project));
    expect(data.baseline.population.sliceCount).toBeGreaterThan(0);
    expect(existsSync(trackedPathOf(project))).toBe(true);
    const stored = JSON.parse(readFileSync(trackedPathOf(project), 'utf8')) as ResultsBaseline;
    expect(stored.schemaVersion).toBe(1);
    expect(stored.population.sliceCount).toBeGreaterThan(0);
  });

  it('when --check has no tracked artifact, should fail RESULTS_BASELINE_MISSING and exit 1', () => {
    // given: a seeded project without a tracked results baseline
    // when: runBaseline runs with check true
    // then: the check refuses because there is nothing to compare against
    const project = join(ws, 'missing-artifact');
    mkdirSync(project, { recursive: true });
    seedSessionData(project);

    const run = runObservabilityBaseline({ project, check: true, json: true });

    expect(run.exitCode).toBe(1);
    expect(run.envelope).toMatchObject({
      ok: false,
      command: 'observability.baseline',
      code: 'RESULTS_BASELINE_MISSING',
      data: {
        mode: 'check',
        trackedPath: RESULTS_BASELINE_RELATIVE_PATH,
        drifts: []
      },
      nextActions: ['Run `peaks observability baseline --write` to create the tracked artifact.']
    });
  });

  it('when --check has a tracked artifact but no session data, should fail RESULTS_BASELINE_NO_SESSION_DATA', () => {
    // given: an empty project whose tracked artifact was just written
    // when: runBaseline runs with check true
    // then: the check refuses because the empty baseline proves nothing
    const project = join(ws, 'no-session');
    mkdirSync(project, { recursive: true });
    const write = runObservabilityBaseline({ project, write: true, json: true });
    expect(write.exitCode).toBe(0);

    const run = runObservabilityBaseline({ project, check: true, json: true });

    expect(run.exitCode).toBe(1);
    expect(run.envelope).toMatchObject({
      ok: false,
      command: 'observability.baseline',
      code: 'RESULTS_BASELINE_NO_SESSION_DATA',
      data: { mode: 'check', trackedPath: RESULTS_BASELINE_RELATIVE_PATH, drifts: [] },
      nextActions: ['Run this check on a machine that has recorded session data.']
    });
  });

  it('when --check detects row drift, should fail RESULTS_BASELINE_DRIFT and exit 1', () => {
    // given: a seeded project whose tracked baseline row value was altered
    // when: runBaseline runs with check true
    // then: the drift refusal lists the drifted rows
    const project = join(ws, 'drift');
    mkdirSync(project, { recursive: true });
    seedSessionData(project);
    const write = runObservabilityBaseline({ project, write: true, json: true });
    expect(write.exitCode).toBe(0);
    const stored = JSON.parse(readFileSync(trackedPathOf(project), 'utf8')) as ResultsBaseline;
    const first = stored.baselineRows[0];
    expect(first).toBeDefined();
    if (first !== undefined) first.value += 100;
    writeFileSync(trackedPathOf(project), JSON.stringify(stored, null, 2), 'utf8');

    const run = runObservabilityBaseline({ project, check: true, json: true });

    expect(run.exitCode).toBe(1);
    expect(run.envelope.ok).toBe(false);
    expect(run.envelope.code).toBe('RESULTS_BASELINE_DRIFT');
    const data = run.envelope.data as unknown as BaselineData;
    expect(data.mode).toBe('check');
    expect((data.drifts ?? []).length).toBeGreaterThan(0);
    expect(run.envelope.nextActions).toEqual([
      'Review the drift, then regenerate with `peaks observability baseline --write` if it is intended.'
    ]);
  });

  it('when --check matches the freshly written baseline, should pass with no drifts', () => {
    // given: a seeded project and its freshly written tracked baseline
    // when: runBaseline runs with check true
    // then: the check succeeds with an empty drifts array
    const project = join(ws, 'check-ok');
    mkdirSync(project, { recursive: true });
    seedSessionData(project);
    const write = runObservabilityBaseline({ project, write: true, json: true });
    expect(write.exitCode).toBe(0);

    const run = runObservabilityBaseline({ project, check: true, json: true });

    expect(run.exitCode).toBe(0);
    expect(run.envelope.ok).toBe(true);
    const data = run.envelope.data as unknown as BaselineData;
    expect(data.mode).toBe('check');
    expect(data.trackedPath).toBe(RESULTS_BASELINE_RELATIVE_PATH);
    expect(data.drifts).toEqual([]);
    expect(data.baseline.population.sliceCount).toBeGreaterThan(0);
  });
});

describe('(render) observability baseline failure catch', () => {
  it('when the tracked artifact is malformed JSON, should fail OBSERVABILITY_BASELINE_FAILED', () => {
    // given: a seeded project whose tracked results baseline is not valid JSON
    // when: runBaseline runs with check true
    // then: the outer catch wraps the parse error and exits 1
    const project = join(ws, 'malformed');
    mkdirSync(project, { recursive: true });
    seedSessionData(project);
    mkdirSync(join(project, '.peaks', 'observability'), { recursive: true });
    writeFileSync(trackedPathOf(project), '{not-json', 'utf8');

    const run = runObservabilityBaseline({ project, check: true, json: true });

    expect(run.exitCode).toBe(1);
    expect(run.envelope).toMatchObject({
      ok: false,
      command: 'observability.baseline',
      code: 'OBSERVABILITY_BASELINE_FAILED',
      data: { projectRoot: project },
      nextActions: []
    });
    expect(run.envelope.message).toBeTruthy();
  });
});

describe('(a11y) observability baseline human-readable output', () => {
  it('when --json is omitted, should print the baseline data and warning to stderr', () => {
    // given: a project root with no session data
    // when: runBaseline runs without json
    // then: stdout carries the data JSON and stderr carries the empty-baseline warning
    process.exitCode = 0;
    const { io, captured } = makeCapturedIo();

    runBaseline(io, { project: ws });

    expect(typeof process.exitCode === 'number' ? process.exitCode : 0).toBe(0);
    expect(captured.text()).toContain('"mode": "print"');
    expect(captured.stderrText()).toContain(
      'warning: No observability session data found — the computed baseline is empty and is NOT a meaningful measurement.'
    );
  });
});
