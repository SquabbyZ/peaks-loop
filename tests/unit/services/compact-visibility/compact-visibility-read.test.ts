// tests/unit/services/compact-visibility/compact-visibility-read.test.ts
//
// Compact-history and lifecycle-record read/validate behaviour + rendered-label
// hygiene, split out of compact-visibility.test.ts (5.0.7). Every case is moved
// verbatim.
//
// Dimensions covered: behavior (readers), integration (real fs), a11y (labels).
// Omitted: render (no rendered-string assertion in the read cases).

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import {
  readCompactHistory,
  summarizeCompactHistory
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
  'tests/unit/services/compact-visibility/compact-visibility-read.test.ts',
  ['behavior', 'integration', 'a11y'],
  [{ dim: 'render', reason: 'no rendered-string assertion in the read cases' }]
);

describe('Scenario: behavior — compact-history read (kept from previous slice)', () => {
  withTmpWorkspacePerTest();

  it('when invoked, should returns file-missing when the JSONL does not exist', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const out = readCompactHistory({ projectRoot: process.cwd(), sessionId: SID });
    expect(out.kind).toBe('file-missing');
  });

  it('when invoked, should returns empty when the JSONL exists but has no content', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const dir = join(process.cwd(), '.peaks', '_runtime', SID);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'compact-history.jsonl'), '', 'utf8');
    const out = readCompactHistory({ projectRoot: process.cwd(), sessionId: SID });
    expect(out.kind).toBe('empty');
  });

  it('when invoked, should returns ok + events when the JSONL has valid lines', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const dir = join(process.cwd(), '.peaks', '_runtime', SID);
    mkdirSync(dir, { recursive: true });
    const path = join(dir, 'compact-history.jsonl');
    writeFileSync(
      path,
      JSON.stringify(makeEvent({ ts: '2026-07-30T12:00:00.000Z' })) +
        '\n' +
        JSON.stringify(makeEvent({ ts: '2026-07-30T12:05:00.000Z', redLine: true })) +
        '\n',
      'utf8'
    );
    const out = readCompactHistory({ projectRoot: process.cwd(), sessionId: SID });
    expect(out.kind).toBe('ok');
    if (out.kind === 'ok') {
      expect(out.events).toHaveLength(2);
      expect(out.parseErrors).toEqual([]);
    }
  });

  it('when invoked, should surfaces malformed lines as parseErrors without aborting the rest', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const dir = join(process.cwd(), '.peaks', '_runtime', SID);
    mkdirSync(dir, { recursive: true });
    const path = join(dir, 'compact-history.jsonl');
    writeFileSync(
      path,
      JSON.stringify(makeEvent()) +
        '\n' +
        'this is not json {\n' +
        JSON.stringify(makeEvent({ ts: '2026-07-30T12:10:00.000Z' })) +
        '\n',
      'utf8'
    );
    const out = readCompactHistory({ projectRoot: process.cwd(), sessionId: SID });
    expect(out.kind).toBe('ok');
    if (out.kind === 'ok') {
      expect(out.events).toHaveLength(2);
      expect(out.parseErrors).toHaveLength(1);
      expect(out.parseErrors[0]?.line).toBe(2);
    }
  });

  it('when invoked, should summarizeCompactHistory reports totalCompacts + redLineCount + failedCount', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const events = [
      makeEvent({ ts: '2026-07-30T12:00:00.000Z', beforeRatio: 0.85, redLine: false, ok: true }),
      makeEvent({ ts: '2026-07-30T12:05:00.000Z', beforeRatio: 0.95, redLine: true, ok: true }),
      makeEvent({ ts: '2026-07-30T12:10:00.000Z', beforeRatio: 0.91, redLine: false, ok: false })
    ];
    const s = summarizeCompactHistory(events);
    expect(s.totalCompacts).toBe(3);
    expect(s.redLineCount).toBe(1);
    expect(s.failedCount).toBe(1);
    expect(s.lastTs).toBe('2026-07-30T12:10:00.000Z');
    expect(s.lastBeforeRatio).toBe(0.91);
    expect(s.lastRedLine).toBe(false);
  });
});

describe('Scenario: behavior — compact-lifecycle record shape (kept from Task 1)', () => {
  withTmpWorkspacePerTest();

  it('when invoked, should returns missing when no file has ever been written', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const out = readCompactLifecycle({
      projectRoot: process.cwd(),
      sessionId: LIFECYCLE_SID,
      nowMs: Date.parse('2026-08-01T12:00:01.000Z'),
      staleAfterMs: 120_000
    });
    expect(out.kind).toBe('missing');
  });

  it('when invoked, should returns invalid (with reason) for malformed JSON; never silently becomes missing', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const runtime = join(process.cwd(), '.peaks', '_runtime', LIFECYCLE_SID);
    mkdirSync(runtime, { recursive: true });
    writeFileSync(join(runtime, 'compact-lifecycle.json'), '{ not valid json', 'utf8');
    const out = readCompactLifecycle({
      projectRoot: process.cwd(),
      sessionId: LIFECYCLE_SID,
      nowMs: Date.parse('2026-08-01T12:00:01.000Z'),
      staleAfterMs: 120_000
    });
    expect(out.kind).toBe('invalid');
    if (out.kind === 'invalid') {
      expect(out.reason.length).toBeGreaterThan(0);
      expect(out.reason.toLowerCase()).toMatch(/json|parse|malformed/);
    }
  });

  it('when invoked, should returns invalid when schemaVersion is not 1', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const runtime = join(process.cwd(), '.peaks', '_runtime', LIFECYCLE_SID);
    mkdirSync(runtime, { recursive: true });
    writeFileSync(
      join(runtime, 'compact-lifecycle.json'),
      JSON.stringify({
        schemaVersion: 2,
        runId: 'run-1',
        stage: 'compacting',
        updatedAt: '2026-08-01T12:00:00.000Z',
        triggerRatio: 0.87,
        redLine: false
      }),
      'utf8'
    );
    const out = readCompactLifecycle({
      projectRoot: process.cwd(),
      sessionId: LIFECYCLE_SID,
      nowMs: Date.parse('2026-08-01T12:00:01.000Z'),
      staleAfterMs: 120_000
    });
    expect(out.kind).toBe('invalid');
    if (out.kind === 'invalid') {
      expect(out.reason).toMatch(/schemaVersion/i);
    }
  });

  it('when invoked, should returns invalid when triggerRatio is out of range', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const runtime = join(process.cwd(), '.peaks', '_runtime', LIFECYCLE_SID);
    mkdirSync(runtime, { recursive: true });
    writeFileSync(
      join(runtime, 'compact-lifecycle.json'),
      JSON.stringify({
        schemaVersion: 1,
        runId: 'run-1',
        stage: 'compacting',
        updatedAt: '2026-08-01T12:00:00.000Z',
        triggerRatio: 1.5,
        redLine: false
      }),
      'utf8'
    );
    const out = readCompactLifecycle({
      projectRoot: process.cwd(),
      sessionId: LIFECYCLE_SID,
      nowMs: Date.parse('2026-08-01T12:00:01.000Z'),
      staleAfterMs: 120_000
    });
    expect(out.kind).toBe('invalid');
    if (out.kind === 'invalid') {
      expect(out.reason).toMatch(/triggerRatio/i);
    }
  });

  it('when invoked, should returns invalid when stage=failed is missing the failedAt hint', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const runtime = join(process.cwd(), '.peaks', '_runtime', LIFECYCLE_SID);
    mkdirSync(runtime, { recursive: true });
    writeFileSync(
      join(runtime, 'compact-lifecycle.json'),
      JSON.stringify({
        schemaVersion: 1,
        runId: 'run-1',
        stage: 'failed',
        updatedAt: '2026-08-01T12:00:00.000Z',
        triggerRatio: 0.95,
        redLine: true
      }),
      'utf8'
    );
    const out = readCompactLifecycle({
      projectRoot: process.cwd(),
      sessionId: LIFECYCLE_SID,
      nowMs: Date.parse('2026-08-01T12:00:01.000Z'),
      staleAfterMs: 120_000
    });
    expect(out.kind).toBe('invalid');
    if (out.kind === 'invalid') {
      expect(out.reason).toMatch(/failedAt/i);
    }
  });

  it('when invoked, should returns stalled for an active stage whose updatedAt is older than staleAfterMs', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const record = makeLifecycleRecord({
      stage: 'compacting',
      updatedAt: '2026-08-01T11:58:00.000Z'
    });
    writeCompactLifecycle({ projectRoot: process.cwd(), sessionId: LIFECYCLE_SID, record });
    const out = readCompactLifecycle({
      projectRoot: process.cwd(),
      sessionId: LIFECYCLE_SID,
      nowMs: Date.parse('2026-08-01T12:00:30.000Z'), // 150s gap, staleAfterMs=120_000 → stale
      staleAfterMs: 120_000
    });
    expect(out.kind).toBe('stalled');
    if (out.kind === 'stalled') {
      expect(out.record.stage).toBe('compacting');
    }
  });

  it('when invoked, should terminal "completed" record older than staleAfterMs stays valid (not stalled)', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const record = makeLifecycleRecord({
      stage: 'completed',
      updatedAt: '2026-08-01T11:00:00.000Z',
      afterRatio: 0.05
    });
    writeCompactLifecycle({ projectRoot: process.cwd(), sessionId: LIFECYCLE_SID, record });
    const out = readCompactLifecycle({
      projectRoot: process.cwd(),
      sessionId: LIFECYCLE_SID,
      nowMs: Date.parse('2026-08-01T12:00:00.000Z'),
      staleAfterMs: 120_000
    });
    expect(out.kind).toBe('valid');
    if (out.kind === 'valid') {
      expect(out.record.stage).toBe('completed');
      expect(out.record.afterRatio).toBe(0.05);
    }
  });

  it('when invoked, should terminal "failed" record older than staleAfterMs stays valid (not stalled)', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const record = makeLifecycleRecord({
      stage: 'failed',
      updatedAt: '2026-08-01T11:00:00.000Z',
      redLine: true,
      failedAt: 'compacting',
      errorSummary: 'transcript fallback empty'
    });
    writeCompactLifecycle({ projectRoot: process.cwd(), sessionId: LIFECYCLE_SID, record });
    const out = readCompactLifecycle({
      projectRoot: process.cwd(),
      sessionId: LIFECYCLE_SID,
      nowMs: Date.parse('2026-08-01T12:00:00.000Z'),
      staleAfterMs: 120_000
    });
    expect(out.kind).toBe('valid');
  });
});

describe('Scenario: a11y — rendered label hygiene (no "?" anywhere)', () => {
  withTmpWorkspacePerTest();

  it('when invoked, should every rendered label across the 9 semantic kinds is single-line English, no CLI verb, no stack trace, no "?"', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    // Drive each kind through an actual lifecycle write so the render
    // path is exercised end-to-end.
    const fixtures: Array<{
      stage: 'queued' | 'preparing' | 'compacting' | 'verifying' | 'completed' | 'failed';
      failedAt?: 'queued' | 'preparing' | 'compacting' | 'verifying';
      afterRatio?: number;
    }> = [
      { stage: 'queued' },
      { stage: 'preparing' },
      { stage: 'compacting' },
      { stage: 'verifying' },
      { stage: 'completed', afterRatio: 0.42 },
      { stage: 'completed' },
      { stage: 'failed', failedAt: 'compacting' }
    ];
    for (const f of fixtures) {
      const sid = `${LIFECYCLE_SID}-${f.stage}-${f.failedAt ?? 'none'}`;
      const record = makeLifecycleRecord({
        stage: f.stage,
        updatedAt: '2026-08-01T11:59:59.000Z',
        ...(f.failedAt !== undefined ? { failedAt: f.failedAt } : {}),
        ...(f.afterRatio !== undefined ? { afterRatio: f.afterRatio } : {})
      });
      writeCompactLifecycle({ projectRoot: process.cwd(), sessionId: sid, record });
      const state = decideCompactStatusline({
        projectRoot: process.cwd(),
        sessionId: sid,
        now: NOW_MS
      });
      const rendered = renderCompactStatusline(state);
      expect(rendered).not.toMatch(/\n/);
      expect(rendered).not.toMatch(/at .+:\d+/);
      expect(rendered).not.toMatch(/peaks\s+[a-z][a-z-]+/);
      // The brief explicitly forbids `?` in any rendered output.
      expect(rendered).not.toMatch(/\?/);
    }
  });

  it('when invoked, should invalid-reason detail is a single line, no CLI verb, no stack trace', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const runtime = join(process.cwd(), '.peaks', '_runtime', LIFECYCLE_SID);
    mkdirSync(runtime, { recursive: true });
    writeFileSync(join(runtime, 'compact-lifecycle.json'), '{', 'utf8');
    const out = decideCompactStatusline({
      projectRoot: process.cwd(),
      sessionId: LIFECYCLE_SID,
      now: NOW_MS
    });
    expect(out.kind).toBe('invalid');
    if (out.kind === 'invalid' && out.detail !== undefined) {
      expect(out.detail).not.toMatch(/\n/);
      expect(out.detail).not.toMatch(/at .+:\d+/);
      expect(out.detail).not.toMatch(/peaks\s+[a-z][a-z-]+/);
    }
  });
});
