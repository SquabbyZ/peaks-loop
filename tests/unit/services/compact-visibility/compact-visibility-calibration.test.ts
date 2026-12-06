// tests/unit/services/compact-visibility/compact-visibility-calibration.test.ts
//
// Atomic write/read, end-to-end history, and window calibration, split out of
// compact-visibility.test.ts (5.0.7). Every case is moved verbatim.
//
// Dimensions covered: behavior (calibration), integration (real fs round trips).
// Omitted: render (no rendered-string assertion here), a11y (label hygiene lives
// in the a11y file).

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import {
  computeWindowCalibration,
  readCompactHistory,
  summarizeCompactHistory,
  type CompactHistoryEvent
} from '~/src/services/compact-history/compact-history-service';
import {
  decideCompactStatusline,
  renderCompactStatusline
} from '~/src/services/compact-statusline/compact-statusline-service';
import {
  readCompactLifecycle,
  writeCompactLifecycle
} from '~/src/services/compact-statusline/compact-lifecycle-store';
import {
  LIFECYCLE_SID,
  NOW_MS,
  SID,
  makeEvent,
  makeLifecycleRecord
} from './_compact-visibility-helpers.js';

declareDimensions(
  'tests/unit/services/compact-visibility/compact-visibility-calibration.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'no rendered-string assertion in this file' },
    { dim: 'a11y', reason: 'rendered-label hygiene lives in the a11y file' }
  ]
);

describe('Scenario: integration — atomic write/read with real fs', () => {
  withTmpWorkspacePerTest();

  it('when invoked, should write then read returns the same record (round trip)', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const record = makeLifecycleRecord();
    writeCompactLifecycle({ projectRoot: process.cwd(), sessionId: LIFECYCLE_SID, record });
    const out = readCompactLifecycle({
      projectRoot: process.cwd(),
      sessionId: LIFECYCLE_SID,
      nowMs: Date.parse('2026-08-01T12:00:01.000Z'),
      staleAfterMs: 120_000
    });
    expect(out).toEqual({ kind: 'valid', record });
  });

  it('when invoked, should a second write atomically replaces the first (no leftover tmp files)', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const first = makeLifecycleRecord({ runId: 'run-A', stage: 'preparing' });
    writeCompactLifecycle({ projectRoot: process.cwd(), sessionId: LIFECYCLE_SID, record: first });
    const second = makeLifecycleRecord({ runId: 'run-A', stage: 'compacting' });
    writeCompactLifecycle({ projectRoot: process.cwd(), sessionId: LIFECYCLE_SID, record: second });
    const out = readCompactLifecycle({
      projectRoot: process.cwd(),
      sessionId: LIFECYCLE_SID,
      nowMs: Date.parse('2026-08-01T12:00:01.000Z'),
      staleAfterMs: 120_000
    });
    expect(out.kind).toBe('valid');
    if (out.kind === 'valid') {
      expect(out.record.stage).toBe('compacting');
    }
    const runtime = join(process.cwd(), '.peaks', '_runtime', LIFECYCLE_SID);
    const fs = require('node:fs') as typeof import('node:fs');
    const entries = fs.readdirSync(runtime).filter((n) => n.includes('.tmp-'));
    expect(entries).toEqual([]);
  });

  it('when invoked, should write clamps errorSummary to 160 characters before persisting', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const long = 'x'.repeat(500);
    const record = makeLifecycleRecord({
      stage: 'failed',
      failedAt: 'compacting',
      errorSummary: long
    });
    writeCompactLifecycle({ projectRoot: process.cwd(), sessionId: LIFECYCLE_SID, record });
    const out = readCompactLifecycle({
      projectRoot: process.cwd(),
      sessionId: LIFECYCLE_SID,
      nowMs: Date.parse('2026-08-01T12:00:01.000Z'),
      staleAfterMs: 120_000
    });
    expect(out.kind).toBe('valid');
    if (out.kind === 'valid') {
      expect(out.record.errorSummary?.length).toBe(160);
      expect(out.record.errorSummary).toBe('x'.repeat(160));
    }
  });

  it('when invoked, should end-to-end: lifecycle write → decide → render never contains "?"', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const record = makeLifecycleRecord({
      stage: 'verifying',
      updatedAt: '2026-08-01T11:59:59.000Z'
    });
    writeCompactLifecycle({ projectRoot: process.cwd(), sessionId: LIFECYCLE_SID, record });
    const state = decideCompactStatusline({
      projectRoot: process.cwd(),
      sessionId: LIFECYCLE_SID,
      now: NOW_MS
    });
    const rendered = renderCompactStatusline(state);
    expect(rendered).not.toMatch(/\?/);
    expect(rendered).toContain('██████░░');
  });
});

describe('Scenario: integration — compact-history end-to-end (kept from previous slice)', () => {
  withTmpWorkspacePerTest();

  it('when invoked, should history file written by a real append is readable end-to-end', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const runtime = join(process.cwd(), '.peaks', '_runtime', SID);
    mkdirSync(runtime, { recursive: true });
    const path = join(runtime, 'compact-history.jsonl');
    writeFileSync(
      path,
      JSON.stringify(makeEvent({ ts: '2026-07-30T12:00:00.000Z' })) + '\n',
      'utf8'
    );
    writeFileSync(
      path,
      JSON.stringify(
        makeEvent({ ts: '2026-07-30T12:05:00.000Z', beforeRatio: 0.92, redLine: false })
      ) + '\n',
      { flag: 'a' }
    );
    writeFileSync(
      path,
      JSON.stringify(
        makeEvent({ ts: '2026-07-30T12:10:00.000Z', beforeRatio: 0.95, redLine: true, ok: true })
      ) + '\n',
      { flag: 'a' }
    );

    const out = readCompactHistory({ projectRoot: process.cwd(), sessionId: SID });
    expect(out.kind).toBe('ok');
    if (out.kind === 'ok') {
      expect(out.events).toHaveLength(3);
      const summary = summarizeCompactHistory(out.events);
      expect(summary.totalCompacts).toBe(3);
      expect(summary.redLineCount).toBe(1);
    }
  });
});

describe('Scenario: behavior — window calibration (intent vs observed)', () => {
  const ws = withTmpWorkspacePerTest();

  function dispatchRow(over: Partial<CompactHistoryEvent> = {}): CompactHistoryEvent {
    return {
      schemaVersion: 1,
      kind: 'dispatch',
      ts: '2026-09-13T00:00:00.000Z',
      target: 'main',
      mode: 'standard',
      ide: 'claude-code',
      pathway: 'ide-native',
      beforeRatio: 0.95,
      redLine: true,
      ok: true,
      checkpointPath: '/tmp/cp.json',
      dispatchMessage: 'dispatched',
      windowTokens: 200_000,
      windowSource: 'harness-env',
      ...over
    };
  }

  function observedRow(over: Partial<CompactHistoryEvent> = {}): CompactHistoryEvent {
    return {
      ...dispatchRow(),
      kind: 'observed',
      ts: '2026-09-13T00:10:00.000Z',
      beforeRatio: 0.95,
      afterRatio: 0.12,
      ...over
    };
  }

  it('when a dispatch is followed by a measurement, should pair them and report the token drift', () => {
    // given: peaks-loop asked at 95% of a 200K window; the next probe measured 12%
    // when: the calibration is computed
    const out = computeWindowCalibration([dispatchRow(), observedRow()]);
    // then: intent and observation are both expressed in tokens
    expect(out.pairs).toHaveLength(1);
    expect(out.pairs[0]).toMatchObject({
      windowTokens: 200_000,
      windowSource: 'harness-env',
      requestedRatio: 0.95,
      requestedTokens: 190_000,
      observedRatio: 0.12,
      observedTokens: 24_000,
      driftTokens: -166_000,
      measured: true
    });
    expect(out.unmeasured).toBe(0);
    expect(out.lastWindowTokens).toBe(200_000);
  });

  it('when a dispatch has no measurement yet, should report it as unmeasured rather than guessing', () => {
    // given: an ask with no following probe
    // when: the calibration is computed
    const out = computeWindowCalibration([dispatchRow()]);
    // then: every observed field is null — no fabricated observation
    expect(out.pairs[0]).toMatchObject({
      observedRatio: null,
      observedTokens: null,
      driftTokens: null,
      measured: false
    });
    expect(out.unmeasured).toBe(1);
  });

  it('when a row predates this slice, should still produce a pair (append-only file, never rewritten)', () => {
    // given: a legacy row with no `kind` and no window
    const legacy: CompactHistoryEvent = {
      schemaVersion: 1,
      ts: '2026-01-01T00:00:00.000Z',
      target: 'main',
      mode: 'standard',
      ide: 'claude-code',
      pathway: 'ide-native',
      beforeRatio: 0.9,
      redLine: false,
      ok: true,
      checkpointPath: '/tmp/old.json',
      dispatchMessage: 'legacy dispatch'
    };
    // when: the calibration is computed
    const out = computeWindowCalibration([legacy]);
    // then: it is treated as a dispatch with an unknown window, not an error
    expect(out.pairs).toHaveLength(1);
    expect(out.pairs[0]).toMatchObject({
      windowTokens: null,
      requestedTokens: null,
      measured: false
    });
  });

  it('when two dispatches share one measurement, should attach it to the most recent unmeasured ask', () => {
    // given: two asks and a single measurement row
    // when: the calibration is computed
    const out = computeWindowCalibration([
      dispatchRow({ ts: '2026-09-13T00:00:00.000Z' }),
      dispatchRow({ ts: '2026-09-13T00:05:00.000Z' }),
      observedRow()
    ]);
    // then: the newest ask is the one that got settled; the older stays open
    expect(out.pairs[0]!.measured).toBe(false);
    expect(out.pairs[1]!.measured).toBe(true);
    expect(out.unmeasured).toBe(1);
  });

  it('when the same file is read back through readCompactHistory, should keep the window fields (render)', () => {
    // given: a compact-history.jsonl on disk carrying a dispatch + observation
    const root = ws().path;
    const dir = join(root, '.peaks', '_runtime', 'sid');
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, 'compact-history.jsonl'),
      `${JSON.stringify(dispatchRow())}\n${JSON.stringify(observedRow())}\n`,
      'utf8'
    );
    // when: the reader parses it
    const read = readCompactHistory({ projectRoot: root, sessionId: 'sid' });
    if (read.kind !== 'ok') throw new Error(`expected ok, got ${read.kind}`);
    // then: no parse errors and the calibration survives the round trip
    expect(read.parseErrors).toEqual([]);
    expect(read.events[0]!.kind).toBe('dispatch');
    expect(read.events[0]!.windowTokens).toBe(200_000);
    expect(computeWindowCalibration(read.events).pairs[0]!.observedTokens).toBe(24_000);
  });
});
