// tests/unit/cli/commands/qa-run-slice.test.ts
//
// `runQaSlice` — the pure `peaks qa run` slice: session-id guard, browser
// restart detector wiring, browser-events JSONL logging and the mutation
// (MUT.sig) gate. Every branch of the gate verdicts and failure-reason
// derivation is exercised against temp projects.
//
// Dimensions covered: behavior, integration, render, a11y.

import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { MutReportJson } from 'peaks-loop-mut';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  DEFAULT_MAX_BROWSER_RESTARTS,
  runQaSlice,
  type QaGateStatus,
  type QaRunResult,
  type RunQaSliceInput
} from '../../../../src/cli/commands/qa-run-slice.js';
import { BROWSER_REUSE_HINT } from '../../../../src/services/qa/browser-reuse-hint.js';
import type { BrowserEvent } from '../../../../src/services/qa/browser-restart-detector.js';

declareDimensions('tests/unit/cli/commands/qa-run-slice.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const roots: string[] = [];

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-qa-slice-'));
  roots.push(root);
  return root;
}

afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop();
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
  }
});

const SHA = 'a'.repeat(64);
const PAIR_EVENTS: readonly BrowserEvent[] = [
  { tool: 'browser_close', ts: '2026-01-01T00:00:10.000Z' },
  { tool: 'browser_navigate', ts: '2026-01-01T00:00:15.000Z' }
];

function makeInput(project: string, overrides: Partial<RunQaSliceInput> = {}): RunQaSliceInput {
  return {
    project,
    sessionId: 'sess-1',
    browserEnabled: true,
    maxRestarts: DEFAULT_MAX_BROWSER_RESTARTS,
    detectorEnabled: true,
    events: [],
    mutationReport: null,
    mutationEnabled: false,
    ...overrides
  };
}

function makeReport(options: {
  passed: boolean;
  killRate?: number;
  weakRate?: number;
  evaluated?: { mutation: boolean; assertions: boolean };
  sha256?: string;
}): MutReportJson {
  return {
    version: '1.0',
    sha256: options.sha256 ?? SHA,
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
      evaluated: options.evaluated ?? { mutation: true, assertions: true }
    },
    followups: []
  };
}

function gateNamed(result: QaRunResult, name: string): QaGateStatus {
  const gate = result.gates.find((entry) => entry.name === name);
  if (gate === undefined) throw new Error(`missing gate ${name}`);
  return gate;
}

function logPathFor(root: string, sessionId = 'sess-1'): string {
  return join(root, '.peaks', '_runtime', sessionId, 'qa', 'browser-events.jsonl');
}

describe('behavior — runQaSlice session-id guard', () => {
  it('when the session id escapes its path segment, should throw', () => {
    // given: a traversal-shaped session id
    // when: runQaSlice is called
    // then: it refuses before touching the filesystem
    const root = makeRoot();

    expect(() => runQaSlice(makeInput(root, { sessionId: '../escape' }))).toThrow(
      /Invalid session id/
    );
  });
});

describe('render — browser and mutation gate statuses', () => {
  it('when browser is disabled, should skip its gate and ignore events', () => {
    // given: browser disabled but a detector-halting event pair supplied
    // when: a non-dry run executes
    // then: no halt, no diagnostic, skipped browser gate, no event log and prompt hint present
    const root = makeRoot();

    const result = runQaSlice(
      makeInput(root, {
        browserEnabled: false,
        maxRestarts: 1,
        events: PAIR_EVENTS
      })
    );

    expect(result.browserEnabled).toBe(false);
    expect(result.detectorTriggered).toBe(false);
    expect('diagnostic' in result).toBe(false);
    expect(gateNamed(result, 'browser-e2e')).toEqual({
      name: 'browser-e2e',
      status: 'skipped',
      reason: '--no-browser'
    });
    expect(gateNamed(result, 'functional').status).toBe('passed');
    expect(gateNamed(result, 'security').status).toBe('passed');
    expect(result.subAgentPromptHint).toBe(BROWSER_REUSE_HINT);
    expect(existsSync(logPathFor(root))).toBe(false);
  });

  it('when events run below the restart threshold, should pass and log one spurious restart', () => {
    // given: inert events, a close/navigate pair, a standalone navigate and a dangling close
    // when: the slice runs with maxRestarts 3
    // then: the browser gate passes and only the one pair is logged
    const root = makeRoot();
    const events: BrowserEvent[] = [
      { tool: 'browser_click', ts: '2026-01-01T00:00:00.000Z' },
      { tool: 'browser_close', ts: '2026-01-01T00:00:10.000Z' },
      { tool: 'browser_navigate', ts: '2026-01-01T00:00:15.000Z' },
      { tool: 'browser_navigate', ts: '2026-01-01T00:00:20.000Z' },
      { tool: 'browser_close', ts: '2026-01-01T00:00:25.000Z' },
      { tool: 'browser_click', ts: '2026-01-01T00:00:26.000Z' }
    ];

    const result = runQaSlice(makeInput(root, { events }));

    expect(result.detectorTriggered).toBe(false);
    expect('diagnostic' in result).toBe(false);
    expect(gateNamed(result, 'browser-e2e')).toEqual({ name: 'browser-e2e', status: 'passed' });
    const lines = readFileSync(logPathFor(root), 'utf8').trim().split('\n');
    expect(lines).toHaveLength(1);
    const record = JSON.parse(lines[0] ?? '{}') as Record<string, unknown>;
    expect(record).toEqual({
      kind: 'spurious_restart',
      ts: '2026-01-01T00:00:15.000Z',
      sessionId: 'sess-1',
      closeTs: '2026-01-01T00:00:10.000Z',
      navigateTs: '2026-01-01T00:00:15.000Z',
      deltaMs: 5000
    });
  });

  it('when restarts reach the threshold, should fail the gate and expose the diagnostic', () => {
    // given: one close/navigate pair and maxRestarts 1
    // when: the slice runs
    // then: the detector halts, the gate fails with the diagnostic reason and result carries it too
    const root = makeRoot();

    const result = runQaSlice(makeInput(root, { maxRestarts: 1, events: PAIR_EVENTS }));

    expect(result.detectorTriggered).toBe(true);
    expect(result.diagnostic).toMatch(/playwright browser restart loop detected \(1 restarts/);
    const browserGate = gateNamed(result, 'browser-e2e');
    expect(browserGate.status).toBe('failed');
    expect(browserGate.reason).toBe(result.diagnostic);
  });
});

describe('behavior — mutation gate verdicts', () => {
  it('when mutation passed, should mark the gate passed and surface MUT.sig', () => {
    // given: an enabled mutation gate with a passed report
    // when: the slice runs
    // then: gate and result both carry the signature
    const root = makeRoot();

    const result = runQaSlice(
      makeInput(root, { mutationEnabled: true, mutationReport: makeReport({ passed: true }) })
    );

    expect(gateNamed(result, 'mutation')).toEqual({
      name: 'mutation',
      status: 'passed',
      mutSig: SHA
    });
    expect(result.mutSig).toBe(SHA);
  });

  it('when mutation thresholds fail, should derive each failure reason', () => {
    // given: reports failing on the mutation axis, assertion axis, both, and neither evaluated
    // when: each report is evaluated
    // then: every failure reason matches its fragments and the gate stays failed
    const root = makeRoot();
    const cases: Array<{ report: MutReportJson; expected: string }> = [
      {
        report: makeReport({ passed: false, killRate: 0.5, weakRate: 0.05 }),
        expected: `mutation kill rate 0.50 < 0.80 (MUT.sig=${SHA})`
      },
      {
        report: makeReport({ passed: false, killRate: 0.9, weakRate: 0.5 }),
        expected: `weak assertion rate 0.50 > 0.10 (MUT.sig=${SHA})`
      },
      {
        report: makeReport({ passed: false, killRate: 0.5, weakRate: 0.5 }),
        expected: `mutation kill rate 0.50 < 0.80; weak assertion rate 0.50 > 0.10 (MUT.sig=${SHA})`
      },
      {
        report: makeReport({
          passed: false,
          killRate: 0.9,
          weakRate: 0.05,
          evaluated: { mutation: false, assertions: false }
        }),
        expected: `mutation thresholds failed (MUT.sig=${SHA})`
      }
    ];

    for (const entry of cases) {
      const result = runQaSlice(
        makeInput(root, { mutationEnabled: true, mutationReport: entry.report })
      );
      expect(gateNamed(result, 'mutation')).toEqual({
        name: 'mutation',
        status: 'failed',
        reason: entry.expected,
        mutSig: SHA
      });
      expect(result.mutSig).toBe(SHA);
    }
  });

  it('when mutation is disabled or the report is missing, should skip without MUT.sig', () => {
    // given: a report with --no-mutation and then an enabled gate with no report
    // when: both variants run
    // then: both skip with their distinct reasons and expose no signature
    const root = makeRoot();

    const disabled = runQaSlice(
      makeInput(root, { mutationEnabled: false, mutationReport: makeReport({ passed: true }) })
    );
    const missing = runQaSlice(makeInput(root, { mutationEnabled: true, mutationReport: null }));

    expect(gateNamed(disabled, 'mutation')).toEqual({
      name: 'mutation',
      status: 'skipped',
      reason: '--no-mutation'
    });
    expect('mutSig' in disabled).toBe(false);
    expect(gateNamed(missing, 'mutation')).toEqual({
      name: 'mutation',
      status: 'skipped',
      reason: 'peaks mut not run'
    });
    expect('mutSig' in missing).toBe(false);
  });
});
