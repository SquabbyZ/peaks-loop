// tests/unit/services/compact-visibility/compact-visibility-legacy.test.ts
//
// Legacy-migration priority + the armed/compacting stage contract, split out of
// compact-visibility.test.ts (5.0.7). Every case is moved verbatim.
//
// Dimensions covered: behavior. Omitted: render (no rendered-string assertion
// here), integration (fs boundary inside these behaviour cases), a11y (label
// hygiene lives in the a11y file).

import { mkdirSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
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
  'tests/unit/services/compact-visibility/compact-visibility-legacy.test.ts',
  ['behavior'],
  [
    { dim: 'render', reason: 'no rendered-string assertion in this file' },
    { dim: 'integration', reason: 'fs boundary exercised inside the behaviour cases' },
    { dim: 'a11y', reason: 'rendered-label hygiene lives in the a11y file' }
  ]
);

describe('Scenario: behavior — legacy migration priority (no lifecycle, fall back to legacy files)', () => {
  withTmpWorkspacePerTest();

  it('when invoked, should null sessionId → none, filledCells=0', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const out = decideCompactStatusline({
      projectRoot: process.cwd(),
      sessionId: null,
      now: NOW_MS
    });
    expect(out.kind).toBe('none');
    expect(out.filledCells).toBe(0);
  });

  it('when invoked, should no lifecycle, no legacy files → none, 0 cells', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const out = decideCompactStatusline({
      projectRoot: process.cwd(),
      sessionId: SID,
      now: NOW_MS
    });
    expect(out.kind).toBe('none');
    expect(out.filledCells).toBe(0);
  });

  it('when invoked, should legacy pending.json → queued (0 cells), lifecycle wins when it existed', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const dir = join(process.cwd(), '.peaks', '_runtime', SID, 'txt');
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, 'auto-compact-pending.json'),
      JSON.stringify({
        schemaVersion: 1,
        pending: true,
        target: 'main',
        ratio: 0.85,
        redLine: false
      }),
      'utf8'
    );
    const out = decideCompactStatusline({
      projectRoot: process.cwd(),
      sessionId: SID,
      now: NOW_MS
    });
    expect(out.kind).toBe('queued');
    expect(out.filledCells).toBe(0);
  });

  it('when invoked, should legacy pending.json with redLine=true → queued + redLine flag (still 0 cells)', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const dir = join(process.cwd(), '.peaks', '_runtime', SID, 'txt');
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, 'auto-compact-pending.json'),
      JSON.stringify({
        schemaVersion: 1,
        pending: true,
        target: 'main',
        ratio: 0.97,
        redLine: true
      }),
      'utf8'
    );
    const out = decideCompactStatusline({
      projectRoot: process.cwd(),
      sessionId: SID,
      now: NOW_MS
    });
    expect(out.kind).toBe('queued');
    expect(out.filledCells).toBe(0);
    expect(out.redLine).toBe(true);
  });

  it('when invoked, should legacy recent history → completed WITHOUT invented afterRatio', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    //
    // REPAIR R9: the row must be one that SAYS a compaction was witnessed. This
    // fixture used to be a bare `dispatch` row — an ASK — read off the file's
    // mtime, and it asserted `completed`. That is the defect: the same file
    // takes a dispatch row every time peaks-loop asks, so 1075 such asks in one
    // real session (and zero compactions) each painted a full 8-cell bar. The
    // elapsed window is now measured against the row's own `ts`, not the
    // filesystem's, so the row is written at the timestamp being tested rather
    // than back-dated.
    const dir = join(process.cwd(), '.peaks', '_runtime', SID);
    mkdirSync(dir, { recursive: true });
    const now = Date.now();
    const path = join(dir, 'compact-history.jsonl');
    writeFileSync(
      path,
      JSON.stringify({
        ...makeEvent({ beforeRatio: 0.92 }),
        kind: 'observed',
        afterRatio: 0.04,
        ts: new Date(now).toISOString()
      }) + '\n',
      'utf8'
    );
    const out = decideCompactStatusline({
      projectRoot: process.cwd(),
      sessionId: SID,
      now
    });
    expect(out.kind).toBe('completed');
    expect(out.filledCells).toBe(8);
    // CRITICAL: no invented afterRatio when only legacy history is present
    expect(out.afterRatio).toBeUndefined();
  });

  it('when invoked, should a DISPATCH row is not a completed compaction, however fresh the file is', () => {
    // AC4, measured. A dispatch row records that peaks-loop ASKED for a compact.
    // The file it lands in is at its freshest immediately after that ask — which
    // is exactly when the old mtime read reported `completed` — so freshness is
    // evidence for the opposite of what it was used to claim.
    const dir = join(process.cwd(), '.peaks', '_runtime', SID);
    mkdirSync(dir, { recursive: true });
    const now = Date.now();
    const path = join(dir, 'compact-history.jsonl');
    writeFileSync(
      path,
      JSON.stringify({
        ...makeEvent({ beforeRatio: 0.95 }),
        kind: 'dispatch',
        ts: new Date(now).toISOString()
      }) + '\n',
      'utf8'
    );
    utimesSync(path, new Date(now), new Date(now));
    // NON-VACUITY CONTROL, so a green here cannot mean "the file happened to be
    // old": the pre-fix predicate was `now - statSync(path).mtimeMs <= 30_000`,
    // and this fixture satisfies it. PRE-FIX this test was RED — the fixture
    // reported `completed` / 8 cells.
    expect(now - statSync(path).mtimeMs).toBeLessThanOrEqual(30_000);
    const out = decideCompactStatusline({
      projectRoot: process.cwd(),
      sessionId: SID,
      now
    });
    expect(out.kind).toBe('none');
    expect(out.filledCells).toBe(0);
  });

  it('when invoked, should an observed row the ask landed after is STILL the compaction it witnessed', () => {
    // REPAIR R11. The reverse of the case above, and the one R9's own fix got
    // wrong: reading only the LAST row makes an `observed` row invisible as soon
    // as any later row exists — and a `dispatch` row lands on every probe, so a
    // witnessed compaction was dropped the moment peaks-loop asked again. On
    // this fixture the last-row read answers `none` / 0 cells while the mtime
    // read it replaced reported the compaction, i.e. the fix deleted an
    // indicator it was meant to make honest.
    const dir = join(process.cwd(), '.peaks', '_runtime', SID);
    mkdirSync(dir, { recursive: true });
    const now = Date.now();
    const path = join(dir, 'compact-history.jsonl');
    writeFileSync(
      path,
      JSON.stringify({
        ...makeEvent({ beforeRatio: 0.92 }),
        kind: 'observed',
        afterRatio: 0.04,
        ts: new Date(now - 1000).toISOString()
      }) +
        '\n' +
        JSON.stringify({
          ...makeEvent({ beforeRatio: 0.93 }),
          kind: 'dispatch',
          ts: new Date(now).toISOString()
        }) +
        '\n',
      'utf8'
    );
    // NON-VACUITY CONTROL, as above: the file is fresh, so a `none` here is the
    // new predicate's doing rather than the fixture's age.
    expect(now - statSync(path).mtimeMs).toBeLessThanOrEqual(30_000);
    const out = decideCompactStatusline({
      projectRoot: process.cwd(),
      sessionId: SID,
      now
    });
    expect(out.kind).toBe('completed');
    expect(out.filledCells).toBe(8);
  });

  it('when invoked, should an observed history row older than 30s + no pending → none', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const dir = join(process.cwd(), '.peaks', '_runtime', SID);
    mkdirSync(dir, { recursive: true });
    const path = join(dir, 'compact-history.jsonl');
    const past = new Date(Date.now() - 60_000);
    // A witnessed compaction, but not a recent one: the window is what this
    // pins, so the row must be one that WOULD qualify on kind alone.
    writeFileSync(
      path,
      JSON.stringify({
        ...makeEvent(),
        kind: 'observed',
        afterRatio: 0.04,
        ts: past.toISOString()
      }) + '\n',
      'utf8'
    );
    utimesSync(path, past, past);
    const out = decideCompactStatusline({
      projectRoot: process.cwd(),
      sessionId: SID,
      now: Date.now()
    });
    expect(out.kind).toBe('none');
    expect(out.filledCells).toBe(0);
  });

  it('when invoked, should pending wins over recent history when lifecycle is missing (legacy priority)', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const runtime = join(process.cwd(), '.peaks', '_runtime', SID);
    mkdirSync(join(runtime, 'txt'), { recursive: true });
    writeFileSync(
      join(runtime, 'txt', 'auto-compact-pending.json'),
      JSON.stringify({
        schemaVersion: 1,
        pending: true,
        target: 'main',
        ratio: 0.85,
        redLine: false
      }),
      'utf8'
    );
    writeFileSync(
      join(runtime, 'compact-history.jsonl'),
      JSON.stringify(makeEvent()) + '\n',
      'utf8'
    );
    const now = Date.now();
    utimesSync(join(runtime, 'compact-history.jsonl'), new Date(now), new Date(now));
    const out = decideCompactStatusline({
      projectRoot: process.cwd(),
      sessionId: SID,
      now
    });
    expect(out.kind).toBe('queued');
  });

  it('when invoked, should LIFECYCLE WINS over legacy pending + history (priority order)', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    // Set up legacy pending + recent history
    const runtime = join(process.cwd(), '.peaks', '_runtime', LIFECYCLE_SID);
    mkdirSync(join(runtime, 'txt'), { recursive: true });
    writeFileSync(
      join(runtime, 'txt', 'auto-compact-pending.json'),
      JSON.stringify({
        schemaVersion: 1,
        pending: true,
        target: 'main',
        ratio: 0.85,
        redLine: false
      }),
      'utf8'
    );
    writeFileSync(
      join(runtime, 'compact-history.jsonl'),
      JSON.stringify(makeEvent()) + '\n',
      'utf8'
    );
    const now = Date.now();
    utimesSync(join(runtime, 'compact-history.jsonl'), new Date(now), new Date(now));
    // Plus a lifecycle record
    const record = makeLifecycleRecord({
      stage: 'verifying',
      updatedAt: '2026-08-01T11:59:59.000Z'
    });
    writeCompactLifecycle({ projectRoot: process.cwd(), sessionId: LIFECYCLE_SID, record });
    const out = decideCompactStatusline({
      projectRoot: process.cwd(),
      sessionId: LIFECYCLE_SID,
      now: NOW_MS
    });
    expect(out.kind).toBe('verifying');
    expect(out.filledCells).toBe(6);
  });
});

describe('Scenario: behavior — `armed` rests; `compacting` is the only stage that can stall', () => {
  withTmpWorkspacePerTest();

  it('when invoked, should armed older than staleAfterMs stays valid (not stalled) and renders WITHOUT a progress bar', () => {
    // given: an armed record written an hour before `now`
    // when:  the canonical reader + statusline decide on it
    // then:  it rests as `armed` — no stall, no bar, no guessed progress
    const record = makeLifecycleRecord({
      stage: 'armed',
      updatedAt: '2026-08-01T11:00:00.000Z',
      triggerRatio: 0.8387
    });
    writeCompactLifecycle({ projectRoot: process.cwd(), sessionId: LIFECYCLE_SID, record });

    const read = readCompactLifecycle({
      projectRoot: process.cwd(),
      sessionId: LIFECYCLE_SID,
      nowMs: NOW_MS, // 1h after updatedAt, way past staleAfterMs=120_000
      staleAfterMs: 120_000
    });
    // Before the fix this returned `stalled` and pinned the statusline.
    expect(read.kind).toBe('valid');

    const out = decideCompactStatusline({
      projectRoot: process.cwd(),
      sessionId: LIFECYCLE_SID,
      now: NOW_MS
    });
    expect(out.kind).toBe('armed');
    expect(out.kind).not.toBe('stalled');

    const rendered = renderCompactStatusline(out);
    expect(rendered).not.toMatch(/stalled/i);
    // No bar characters at all: a bar is a progress claim.
    expect(rendered).not.toMatch(/[█░]/);
    // It states what it is waiting for, so the user can tell it apart
    // from a compact that is actually running.
    expect(rendered).toMatch(/95%/);
  });

  it('when invoked, should genuinely stuck compacting STILL reports stalled (capability preserved)', () => {
    // given: a `compacting` record whose heartbeat never arrived
    // when:  the canonical reader + statusline decide on it
    // then:  it is still reported as stalled — the real failure mode
    const record = makeLifecycleRecord({
      stage: 'compacting',
      updatedAt: '2026-08-01T11:00:00.000Z'
    });
    writeCompactLifecycle({ projectRoot: process.cwd(), sessionId: LIFECYCLE_SID, record });

    const read = readCompactLifecycle({
      projectRoot: process.cwd(),
      sessionId: LIFECYCLE_SID,
      nowMs: NOW_MS,
      staleAfterMs: 120_000
    });
    expect(read.kind).toBe('stalled');

    const out = decideCompactStatusline({
      projectRoot: process.cwd(),
      sessionId: LIFECYCLE_SID,
      now: NOW_MS
    });
    expect(out.kind).toBe('stalled');
    expect(renderCompactStatusline(out)).toMatch(/stalled/i);
  });
});
