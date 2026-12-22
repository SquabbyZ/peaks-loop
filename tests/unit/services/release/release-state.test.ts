// tests/unit/services/release/release-state.test.ts
//
// The release state machine's uncovered branches: stage lookup guards,
// planning over an active release, transitions with and without notes, noted
// and rolled-back history, hotfix over rollable and done releases, watch-window
// clamping, and persisted state fallbacks for malformed active/history shapes.
//
// Dimensions: behavior (state transitions), render (record shapes and written
// JSON), integration (real temp workspace persistence), a11y (error messages).

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import {
  EMPTY_RELEASE_STATE,
  getReleaseStatePath,
  hotfixRelease,
  isReleaseStage,
  isValidStageTransition,
  planRelease,
  readReleaseState,
  rollbackRelease,
  transitionRelease,
  watchWindow,
  writeReleaseState,
  type ReleaseRecord,
  type ReleaseStage,
  type ReleaseState
} from '../../../../src/services/release/release-state.js';

declareDimensions('tests/unit/services/release/release-state.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const T0 = new Date('2026-09-18T10:00:00.000Z');
const T1 = new Date('2026-09-18T11:00:00.000Z');
const T2 = new Date('2026-09-19T10:00:00.000Z');

function record(stage: ReleaseStage, version = '1.0.0'): ReleaseRecord {
  return {
    version,
    currentStage: stage,
    stageHistory: [{ stage, at: T0.toISOString() }],
    createdAt: T0.toISOString()
  };
}

function stateWith(active: ReleaseRecord | null, history: ReleaseRecord[] = []): ReleaseState {
  return { version: 1, active, history };
}

function applied(
  state: ReleaseState,
  to: ReleaseStage,
  note?: string,
  now: Date = T0
): ReleaseState {
  const result = transitionRelease(state, to, note, now);
  if ('error' in result) throw new Error(result.error);
  return result.state;
}

const ws = withTmpWorkspacePerTest('peaks-release-state-');

describe('(behavior) stage validation and planning', () => {
  it('when transitions and stage names are queried, should use only the stage table own keys', () => {
    // given: legal transitions, a forbidden transition and unknown/prototype names
    // when: the stage guards are queried
    // then: only table edges and own declared stages answer true
    expect(isValidStageTransition('planned', 'canary-10')).toBe(true);
    expect(isValidStageTransition('planned', 'promoted')).toBe(false);
    const unknown = 'hotfixed' as unknown as ReleaseStage;
    expect(isValidStageTransition(unknown, 'done')).toBe(false);
    expect(isReleaseStage('promoted')).toBe(true);
    expect(isReleaseStage('hotfixed')).toBe(false);
    expect(isReleaseStage('toString')).toBe(false);
  });

  it('when planning over an active release, should refuse naming its current stage', () => {
    // given: a state with an active release at canary-50
    // when: planRelease is called
    // then: it returns an error naming the active stage
    const result = planRelease(stateWith(record('canary-50')), '2.0.0', T0);
    expect(result).toEqual({ error: 'an active release is already in stage "canary-50"' });
  });

  it('when planning on an idle state, should create a planned record and preserve history', () => {
    // given: an idle state with one historical record
    // when: planRelease runs
    // then: the new active record is planned and history is untouched
    const prior = record('done', '0.9.0');
    const result = planRelease(stateWith(null, [prior]), '1.1.0', T0);
    if ('error' in result) throw new Error(result.error);
    expect(result.record).toEqual({
      version: '1.1.0',
      currentStage: 'planned',
      stageHistory: [{ stage: 'planned', at: T0.toISOString() }],
      createdAt: T0.toISOString()
    });
    expect(result.state).toEqual({ version: 1, active: result.record, history: [prior] });
  });
});

describe('(behavior) transitionRelease walks stages with notes and timestamps', () => {
  it('when no release is active, should refuse with no active release', () => {
    // given: the empty state
    // when: transitionRelease runs
    // then: it reports no active release
    expect(transitionRelease(EMPTY_RELEASE_STATE, 'canary-10', undefined, T0)).toEqual({
      error: 'no active release'
    });
  });

  it('when a transition is not allowed, should list the allowed edges or none', () => {
    // given: a planned release asked to promote and a done release asked to canary
    // when: transitionRelease refuses each
    // then: the planned refusal lists its edges and the done refusal says none
    expect(transitionRelease(stateWith(record('planned')), 'promoted', undefined, T0)).toEqual({
      error: 'invalid transition: planned → promoted (allowed from planned: canary-10, rolled-back)'
    });
    expect(transitionRelease(stateWith(record('done')), 'canary-10', undefined, T0)).toEqual({
      error: 'invalid transition: done → canary-10 (allowed from done: none)'
    });
  });

  it('when walking planned through done, should record notes only when supplied and stamp promoted/done', () => {
    // given: a planned release and a chain through every stage to done
    // when: transitions carry a note, none, a note, none and a done timestamp
    // then: notes appear only on the entries that supplied them and the stamps land once
    let state = stateWith(record('planned'));
    state = applied(state, 'canary-10', 'start canary', T0);
    state = applied(state, 'canary-50', undefined, T1);
    state = applied(state, 'promoted', 'promote it', T2);
    const promoted = state.active;
    expect(promoted?.promotedAt).toBe(T2.toISOString());
    expect(promoted?.doneAt).toBeUndefined();
    const promotedEntry = promoted?.stageHistory.at(-1);
    expect(promotedEntry?.note).toBe('promote it');
    expect('doneAt' in (promoted ?? {})).toBe(false);
    expect(promoted?.stageHistory[1]?.note).toBe('start canary');
    expect('note' in (promoted?.stageHistory[2] ?? {})).toBe(false);
    state = applied(state, 'watching', undefined, T2);
    state = applied(state, 'done', undefined, T2);
    expect(state.active?.doneAt).toBe(T2.toISOString());
    expect(state.active?.stageHistory.map((entry) => entry.stage)).toEqual([
      'planned',
      'canary-10',
      'canary-50',
      'promoted',
      'watching',
      'done'
    ]);
  });

  it('when a promoted release transitions to watching, should keep it without doneAt', () => {
    // given: a promoted release with promotedAt
    // when: it transitions to watching without a note
    // then: watching is active, promotedAt survives and no doneAt is added
    const promoted: ReleaseRecord = { ...record('promoted'), promotedAt: T1.toISOString() };
    const watched = applied(stateWith(promoted), 'watching', undefined, T1);
    expect(watched.active?.currentStage).toBe('watching');
    expect(watched.active?.promotedAt).toBe(T1.toISOString());
    expect(watched.active?.doneAt).toBeUndefined();
  });
});

describe('(behavior) rollbackRelease refuses when impossible and moves the record to history', () => {
  it('when no release is active, should refuse rollback', () => {
    // given: the empty state
    // when: rollbackRelease runs
    // then: it reports no active release
    expect(rollbackRelease(EMPTY_RELEASE_STATE, 'nope', T0)).toEqual({
      error: 'no active release'
    });
  });

  it('when the active release cannot roll back, should name the stage', () => {
    // given: a done release
    // when: rollbackRelease runs
    // then: it refuses with cannot rollback from done
    expect(rollbackRelease(stateWith(record('done')), 'late', T0)).toEqual({
      error: 'cannot rollback from done'
    });
  });

  it('when rollback succeeds, should append a noted or plain rolled-back record to history', () => {
    // given: an active release and one history entry, first with a note then without
    // when: rollbackRelease runs on each
    // then: active becomes null, history grows and the note is conditional
    const prior = record('done', '0.8.0');
    const withNote = rollbackRelease(stateWith(record('canary-10'), [prior]), 'bad canary', T1);
    if ('error' in withNote) throw new Error(withNote.error);
    expect(withNote.record.currentStage).toBe('rolled-back');
    expect(withNote.record.stageHistory.at(-1)).toEqual({
      stage: 'rolled-back',
      at: T1.toISOString(),
      note: 'bad canary'
    });
    expect(withNote.state).toEqual({
      version: 1,
      active: null,
      history: [prior, withNote.record]
    });
    const withoutNote = rollbackRelease(stateWith(record('planned')), undefined, T1);
    if ('error' in withoutNote) throw new Error(withoutNote.error);
    const last = withoutNote.record.stageHistory.at(-1);
    expect(last).toEqual({ stage: 'rolled-back', at: T1.toISOString() });
    expect(last !== undefined && 'note' in last).toBe(false);
  });
});

describe('(behavior) hotfixRelease rolls back a rollable release and replaces an unrollable one', () => {
  it('when no release is active, should start canary-10 with the optional note', () => {
    // given: history and no active release
    // when: hotfixRelease creates a noted hotfix
    // then: the record is canary-10 with the note and no rolledBack property is returned
    const prior = record('done', '0.7.0');
    const result = hotfixRelease(stateWith(null, [prior]), '2.0.1-hotfix', 'urgent', T1);
    if ('error' in result) throw new Error(result.error);
    expect(result.record).toEqual({
      version: '2.0.1-hotfix',
      currentStage: 'canary-10',
      stageHistory: [{ stage: 'canary-10', at: T1.toISOString(), note: 'urgent' }],
      createdAt: T1.toISOString()
    });
    expect(result.state).toEqual({ version: 1, active: result.record, history: [prior] });
    expect('rolledBack' in result).toBe(false);
  });

  it('when the active release can roll back, should put it in history and return it as rolledBack', () => {
    // given: an active release at canary-10 and no note for the hotfix stage
    // when: hotfixRelease runs
    // then: the prior release is rolled back into history and the returned result carries it
    const result = hotfixRelease(
      stateWith(record('canary-10', '1.0.0')),
      '2.0.1-hotfix',
      undefined,
      T1
    );
    if ('error' in result) throw new Error(result.error);
    const withPrior = result as typeof result & { readonly rolledBack?: ReleaseRecord };
    expect(withPrior.rolledBack?.currentStage).toBe('rolled-back');
    expect(withPrior.rolledBack?.stageHistory.at(-1)?.note).toBe('auto-rollback for hotfix');
    expect(result.state.history).toHaveLength(1);
    expect(result.state.history[0]?.version).toBe('1.0.0');
    expect(result.state.active?.version).toBe('2.0.1-hotfix');
    expect('note' in (result.record.stageHistory[0] ?? {})).toBe(false);
  });

  it('when the active release is done, should replace it without rolling back', () => {
    // given: an active done release that cannot be rolled back
    // when: hotfixRelease runs
    // then: no history entry or rolledBack is added and the hotfix is still active at canary-10
    const result = hotfixRelease(stateWith(record('done', '1.0.0')), '2.0.1-hotfix', 'urgent', T1);
    if ('error' in result) throw new Error(result.error);
    expect(result.state.active?.currentStage).toBe('canary-10');
    expect(result.state.history).toEqual([]);
    expect('rolledBack' in result).toBe(false);
  });
});

describe('(behavior) watchWindow clamps elapsed, remaining and percent', () => {
  it('when promotedAt is missing, should report a full unstarted window', () => {
    // given: a record with no promotedAt
    // when: watchWindow runs
    // then: elapsed and percent are zero and the remaining window is 24 hours
    expect(watchWindow(record('planned'), T2)).toEqual({
      elapsedMs: 0,
      remainingMs: 86_400_000,
      windowMs: 86_400_000,
      percentComplete: 0
    });
  });

  it('when now precedes promotedAt, should clamp elapsed to zero', () => {
    // given: a promotedAt later than now
    // when: watchWindow runs
    // then: elapsed is zero and the whole window remains
    const promoted: ReleaseRecord = { ...record('promoted'), promotedAt: T2.toISOString() };
    const window = watchWindow(promoted, T0);
    expect(window.elapsedMs).toBe(0);
    expect(window.remainingMs).toBe(86_400_000);
    expect(window.percentComplete).toBe(0);
  });

  it('when halfway through the window, should report half progress', () => {
    // given: promoted 12 hours before now
    // when: watchWindow runs
    // then: elapsed and remaining are 12 hours and percent is 0.5
    const promotedAt = new Date(T2.getTime() - 12 * 60 * 60 * 1000);
    const promoted: ReleaseRecord = { ...record('promoted'), promotedAt: promotedAt.toISOString() };
    expect(watchWindow(promoted, T2)).toEqual({
      elapsedMs: 43_200_000,
      remainingMs: 43_200_000,
      windowMs: 86_400_000,
      percentComplete: 0.5
    });
  });

  it('when past the window, should clamp remaining to zero and percent to one', () => {
    // given: promoted 30 hours before now
    // when: watchWindow runs
    // then: remaining is zero and percent is clamped to one
    const promotedAt = new Date(T2.getTime() - 30 * 60 * 60 * 1000);
    const promoted: ReleaseRecord = { ...record('promoted'), promotedAt: promotedAt.toISOString() };
    const window = watchWindow(promoted, T2);
    expect(window.elapsedMs).toBe(108_000_000);
    expect(window.remainingMs).toBe(0);
    expect(window.percentComplete).toBe(1);
  });
});

describe('(integration) persisted state round-trips and fails closed on malformed shapes', () => {
  it('when state is written, should create .peaks and persist readable JSON at the resolved path', () => {
    // given: an empty temp workspace and a planned state
    // when: writeReleaseState runs
    // then: the file exists at getReleaseStatePath with indented JSON and round-trips
    const root = ws().path;
    const state = stateWith(record('planned'));
    writeReleaseState(root, state);
    const path = getReleaseStatePath(root);
    expect(path).toBe(join(root, '.peaks', 'release-state.json'));
    expect(existsSync(path)).toBe(true);
    const raw = readFileSync(path, 'utf8');
    expect(raw).toContain('\n  "version": 1');
    expect(readReleaseState(root)).toEqual(state);
  });

  it('when the state file is absent, malformed or another version, should return the empty state', () => {
    // given: a workspace with no file, truncated JSON, null JSON and version 2
    // when: readReleaseState runs each
    // then: all return EMPTY_RELEASE_STATE
    expect(readReleaseState(ws().path)).toEqual(EMPTY_RELEASE_STATE);
    const peaks = ws().peaksDir;
    mkdirSync(peaks, { recursive: true });
    writeFileSync(join(peaks, 'release-state.json'), '{ not json', 'utf8');
    expect(readReleaseState(ws().path)).toEqual(EMPTY_RELEASE_STATE);
    writeFileSync(join(peaks, 'release-state.json'), 'null', 'utf8');
    expect(readReleaseState(ws().path)).toEqual(EMPTY_RELEASE_STATE);
    writeFileSync(
      join(peaks, 'release-state.json'),
      JSON.stringify({ version: 2, active: record('planned'), history: [] }),
      'utf8'
    );
    expect(readReleaseState(ws().path)).toEqual(EMPTY_RELEASE_STATE);
  });

  it('when active or history fields are missing or non-arrays, should default them safely', () => {
    // given: minimal, null-active, non-array-history and history-only bodies
    // when: readReleaseState runs each
    // then: missing active becomes null and non-array history becomes empty
    const peaks = ws().peaksDir;
    mkdirSync(peaks, { recursive: true });
    const seed = (body: unknown): void => {
      writeFileSync(join(peaks, 'release-state.json'), JSON.stringify(body), 'utf8');
    };
    seed({ version: 1 });
    expect(readReleaseState(ws().path)).toEqual({ version: 1, active: null, history: [] });
    seed({ version: 1, active: null, history: 'nope' });
    expect(readReleaseState(ws().path)).toEqual({ version: 1, active: null, history: [] });
    seed({ version: 1, active: record('planned') });
    expect(readReleaseState(ws().path).active?.currentStage).toBe('planned');
    seed({ version: 1, active: null, history: [record('done')] });
    expect(readReleaseState(ws().path).history.map((item) => item.currentStage)).toEqual(['done']);
  });

  it('when active or history records carry non-object or non-string stages, should fail closed', () => {
    // given: active bodies that are strings/objects without a stage and history entries with null/number/object stages
    // when: readReleaseState runs each
    // then: every malformed record returns the empty state
    const peaks = ws().peaksDir;
    mkdirSync(peaks, { recursive: true });
    const seed = (body: unknown): void => {
      writeFileSync(join(peaks, 'release-state.json'), JSON.stringify(body), 'utf8');
    };
    for (const active of ['string', 42, {}, { currentStage: 42 }]) {
      seed({ version: 1, active, history: [] });
      expect(readReleaseState(ws().path)).toEqual(EMPTY_RELEASE_STATE);
    }
    for (const entry of [null, 'bad', { currentStage: 7 }, { currentStage: 'bogus' }]) {
      seed({ version: 1, active: null, history: [entry] });
      expect(readReleaseState(ws().path)).toEqual(EMPTY_RELEASE_STATE);
    }
  });
});
