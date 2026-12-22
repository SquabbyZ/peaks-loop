// tests/unit/services/observability/after-window-probe-branches.test.ts
//
// Branch coverage for the after-window probe: invalid/future/foreign
// measurement records, latest-record selection and ordering, baseline overlap
// edge cases, a bound session path, custom policy and presence wrapper.
//
// Dimensions covered:
//   - behavior: readiness, already-measured selection and overlap warnings.
//   - render: window result fields and nextActions target.
//   - integration: real temp projects, benchmark artifacts and record files.
//   - a11y: named AfterWindowProbeError codes for malformed window starts.

import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  AFTER_WINDOW_POLICY_RELATIVE_PATH,
  AfterWindowProbeError,
  probeAfterWindow,
  probePresenceAfterWindow
} from '../../../../src/services/observability/after-window-probe.js';
import {
  BENCHMARK_RELATIVE_DIR,
  freezeBenchmark
} from '../../../../src/services/observability/benchmark-artifact.js';
import { hashWithoutField } from '../../../../src/services/observability/benchmark-hash.js';
import {
  UNKNOWN_SESSION_ID,
  benchmarkMeasurementPath
} from '../../../../src/services/observability/benchmark-measurement.js';
import { firstPassWindowId } from '../../../../src/services/observability/first-pass-artifact.js';
import { cleanupRoots, makeRoot } from '../../observability/first-pass-fixture.js';
import { benchmarkStream } from '../../observability/benchmark-fixture.js';

declareDimensions('tests/unit/services/observability/after-window-probe-branches.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const BENCHMARK_ID = 'bench-branches';
const SINCE = '2026-12-01T00:00:00Z';
const NOW = '2026-12-02T12:00:00Z';

afterEach(cleanupRoots);

function frozen(root: string, to: string | null = '2026-12-02'): void {
  freezeBenchmark(root, {
    id: BENCHMARK_ID,
    from: '2026-11-01',
    to,
    now: '2026-12-02T12:00:00Z',
    streams: [benchmarkStream({ count: 50 })]
  });
}

function measurementDir(root: string, sessionId = UNKNOWN_SESSION_ID): string {
  const direct = benchmarkMeasurementPath({
    projectRoot: root,
    sessionId,
    benchmarkId: BENCHMARK_ID,
    phase: 'after',
    windowId: firstPassWindowId({ from: SINCE, to: NOW })
  });
  return dirname(direct);
}

function writeRecord(directory: string, name: string, content: string): string {
  mkdirSync(directory, { recursive: true });
  const path = join(directory, name);
  writeFileSync(path, content, 'utf8');
  return path;
}

function recordJson(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    benchmarkId: BENCHMARK_ID,
    phase: 'after',
    window: { from: SINCE, to: NOW },
    ...overrides
  });
}

function probeCodeOf(action: () => unknown): string {
  try {
    action();
  } catch (error) {
    if (error instanceof AfterWindowProbeError) return error.code;
    throw error;
  }
  throw new Error('expected an AfterWindowProbeError');
}

describe('Scenario: behavior — optional window bounds and custom policy', () => {
  it('when now is omitted, should use the current instant as the window end', () => {
    // given: a frozen benchmark and a fifty-key stream
    // when: the probe runs without an explicit now
    // then: the window end is a normalized UTC whole-second instant
    const root = makeRoot();
    frozen(root);
    const result = probeAfterWindow({
      projectRoot: root,
      benchmarkId: BENCHMARK_ID,
      since: SINCE,
      streams: [benchmarkStream({ count: 50 })]
    });
    expect(result.window.from).toBe(SINCE);
    expect(result.window.to).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    expect(result.ready).toBe(true);
  });

  it('when a custom policy is supplied with an existing measurement, should name its propose target', () => {
    // given: a frozen benchmark, a matching measurement record and a custom policy path
    // when: the probe runs with that policy and since
    // then: the next action proposes against the custom policy basename
    const root = makeRoot();
    frozen(root);
    const path = writeRecord(measurementDir(root), 'existing.json', recordJson());
    const result = probeAfterWindow({
      projectRoot: root,
      benchmarkId: BENCHMARK_ID,
      since: SINCE,
      now: NOW,
      policy: 'docs/custom-policy.md',
      streams: [benchmarkStream({ count: 50 })]
    });
    expect(result.alreadyMeasured).toBe(true);
    expect(result.measurementPath).toBe(path);
    expect(result.nextActions[0]).toContain('--target policy:custom-policy');
    expect(result.nextActions[0]).toContain(`--after-measurement "${path}"`);
  });
});

describe('Scenario: behavior — overlap warnings cover null, invalid and non-overlapping baselines', () => {
  it('when the baseline window has no end, should report no overlap warning', () => {
    // given: a frozen benchmark with a null window end
    // when: the probe runs
    // then: overlap is false with an empty warning list
    const root = makeRoot();
    frozen(root, null);
    const result = probeAfterWindow({
      projectRoot: root,
      benchmarkId: BENCHMARK_ID,
      since: SINCE,
      now: NOW,
      streams: [benchmarkStream({ count: 50 })]
    });
    expect(result.overlapWithBaseline).toBe(false);
    expect(result.warnings).toEqual([]);
  });

  it('when the baseline ends before the window starts, should report no overlap warning', () => {
    // given: a baseline ending on 2026-11-15 and a window starting 2026-12-01
    // when: the probe runs
    // then: the non-overlapping windows carry no warning
    const root = makeRoot();
    frozen(root, '2026-11-15');
    const result = probeAfterWindow({
      projectRoot: root,
      benchmarkId: BENCHMARK_ID,
      since: SINCE,
      now: NOW,
      streams: [benchmarkStream({ count: 50 })]
    });
    expect(result.overlapWithBaseline).toBe(false);
    expect(result.warnings).toEqual([]);
  });

  it('when the baseline end is an unparseable string, should report no overlap warning', () => {
    // given: a frozen benchmark whose stored window end is edited to a non-date
    // when: the probe runs after re-hashing the edited artifact
    // then: the invalid baseline end produces no warning
    const root = makeRoot();
    frozen(root);
    const artifactPath = join(root, BENCHMARK_RELATIVE_DIR, `${BENCHMARK_ID}.json`);
    const record = JSON.parse(readFileSync(artifactPath, 'utf8')) as Record<string, unknown>;
    const window = record['window'] as Record<string, unknown>;
    window['to'] = 'not-a-date';
    record['contentHash'] = hashWithoutField(record, 'contentHash');
    writeFileSync(artifactPath, JSON.stringify(record, null, 2), 'utf8');

    const result = probeAfterWindow({
      projectRoot: root,
      benchmarkId: BENCHMARK_ID,
      since: SINCE,
      now: NOW,
      streams: [benchmarkStream({ count: 50 })]
    });
    expect(result.overlapWithBaseline).toBe(false);
    expect(result.warnings).toEqual([]);
  });
});

describe('Scenario: behavior — measurement records are filtered by body identity and window', () => {
  it('when the measurement directory is absent, should report not already measured', () => {
    // given: a frozen benchmark with no measurements directory
    // when: the probe runs
    // then: no record is found and the measure action is offered
    const root = makeRoot();
    frozen(root);
    const result = probeAfterWindow({
      projectRoot: root,
      benchmarkId: BENCHMARK_ID,
      since: SINCE,
      now: NOW,
      streams: [benchmarkStream({ count: 50 })]
    });
    expect(result.alreadyMeasured).toBe(false);
    expect(result.measurementPath).toBeNull();
    expect(result.nextActions[0]).toContain('benchmark measure');
  });

  it('when records are unreadable or name another benchmark, phase or window start, should ignore them', () => {
    // given: a measurements directory filled with malformed and foreign records
    // when: the probe searches for a matching record
    // then: none counts and the probe stays unmeasured
    const root = makeRoot();
    frozen(root);
    const dir = measurementDir(root);
    mkdirSync(dir, { recursive: true });
    writeRecord(dir, 'ignore.txt', 'not json');
    mkdirSync(join(dir, 'directory.json'), { recursive: true });
    writeRecord(dir, 'bad-json.json', '{bad');
    writeRecord(dir, 'non-object.json', 'null');
    writeRecord(dir, 'no-window.json', JSON.stringify({ benchmarkId: BENCHMARK_ID }));
    writeRecord(dir, 'numeric-benchmark.json', recordJson({ benchmarkId: 42 }));
    writeRecord(dir, 'numeric-phase.json', recordJson({ phase: 7 }));
    writeRecord(dir, 'other-benchmark.json', recordJson({ benchmarkId: 'other' }));
    writeRecord(dir, 'before-phase.json', recordJson({ phase: 'before' }));
    writeRecord(dir, 'no-from.json', recordJson({ window: { to: NOW } }));
    writeRecord(
      dir,
      'numeric-to.json',
      recordJson({ window: { from: '2026-01-01T00:00:00Z', to: 123 } })
    );
    writeRecord(
      dir,
      'wrong-from.json',
      recordJson({ window: { from: '2026-01-01T00:00:00Z', to: NOW } })
    );

    const result = probeAfterWindow({
      projectRoot: root,
      benchmarkId: BENCHMARK_ID,
      since: SINCE,
      now: NOW,
      streams: [benchmarkStream({ count: 50 })]
    });
    expect(result.alreadyMeasured).toBe(false);
    expect(result.measurementPath).toBeNull();
  });

  it('when matching records share a start, should pick the latest end then the greatest path', () => {
    // given: matching records with earlier, tied-latest and invalid end instants
    // when: the probe searches for the latest record
    // then: the record with the latest end and greatest filename path wins
    const root = makeRoot();
    frozen(root);
    const dir = measurementDir(root);
    writeRecord(
      dir,
      'a-early.json',
      recordJson({ window: { from: SINCE, to: '2026-12-02T01:00:00Z' } })
    );
    const winner = writeRecord(
      dir,
      'c-tied.json',
      recordJson({ window: { from: '2026-12-01T00:00:00.000Z', to: '2026-12-02T05:00:00Z' } })
    );
    writeRecord(
      dir,
      'b-tied.json',
      recordJson({ window: { from: SINCE, to: '2026-12-02T05:00:00Z' } })
    );
    writeRecord(
      dir,
      'd-invalid-end.json',
      recordJson({ window: { from: SINCE, to: 'not-a-date' } })
    );
    writeRecord(dir, 'e-no-end.json', recordJson({ window: { from: SINCE } }));

    const result = probeAfterWindow({
      projectRoot: root,
      benchmarkId: BENCHMARK_ID,
      since: SINCE,
      now: NOW,
      streams: [benchmarkStream({ count: 50 })]
    });
    expect(result.alreadyMeasured).toBe(true);
    expect(result.measurementPath).toBe(winner);
  });

  it('when a canonical session is bound, should look in that session measurement directory', () => {
    // given: a project with a session.json binding and a record in that session tree
    // when: the probe runs
    // then: the bound session record is found
    const root = makeRoot();
    frozen(root);
    const boundSid = 'sid-bound';
    const sessionDir = join(root, '.peaks', '_runtime');
    mkdirSync(sessionDir, { recursive: true });
    writeFileSync(
      join(sessionDir, 'session.json'),
      JSON.stringify({ sessionId: boundSid, projectRoot: root }),
      'utf8'
    );
    const path = writeRecord(measurementDir(root, boundSid), 'bound.json', recordJson());

    const result = probeAfterWindow({
      projectRoot: root,
      benchmarkId: BENCHMARK_ID,
      since: SINCE,
      now: NOW,
      streams: [benchmarkStream({ count: 50 })]
    });
    expect(result.alreadyMeasured).toBe(true);
    expect(result.measurementPath).toBe(path);
  });
});

describe('Scenario: a11y — policy start refusal and presence wrapper', () => {
  it('when the policy has no commit and since is omitted, should raise the named error', () => {
    // given: a frozen benchmark in a non-git project
    // when: the probe resolves the window start without since
    // then: the named commit error explains the way out
    const root = makeRoot();
    frozen(root);
    expect(
      probeCodeOf(() =>
        probeAfterWindow({ projectRoot: root, benchmarkId: BENCHMARK_ID, now: NOW })
      )
    ).toBe('AFTER_WINDOW_POLICY_NOT_COMMITTED');
    expect(() =>
      probeAfterWindow({ projectRoot: root, benchmarkId: BENCHMARK_ID, now: NOW })
    ).toThrow(/pass --since/);
  });

  it('when since is not an ISO instant, should raise the named since error', () => {
    // given: a frozen benchmark
    // when: the probe receives a US-format since value
    // then: the named since error is raised before any evaluation
    const root = makeRoot();
    frozen(root);
    expect(
      probeCodeOf(() =>
        probeAfterWindow({
          projectRoot: root,
          benchmarkId: BENCHMARK_ID,
          since: '12/01/2026',
          now: NOW,
          streams: []
        })
      )
    ).toBe('AFTER_WINDOW_INVALID_SINCE');
  });

  it('when probePresenceAfterWindow has no benchmark or a refusing probe, should return null', () => {
    // given: a fresh project and a frozen benchmark whose policy is uncommitted
    // when: the presence wrapper runs on each
    // then: both return null instead of throwing
    expect(probePresenceAfterWindow(makeRoot())).toBeNull();

    const root = makeRoot();
    frozen(root);
    expect(probePresenceAfterWindow(root)).toBeNull();
  });

  it('when the benchmark directory holds only non-json files, should return null from presence', () => {
    // given: a project whose benchmarks directory holds no .json artifact
    // when: probePresenceAfterWindow runs
    // then: no benchmark id is selected and the wrapper returns null
    const root = makeRoot();
    const dir = join(root, BENCHMARK_RELATIVE_DIR);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'notes.txt'), 'note', 'utf8');
    expect(probePresenceAfterWindow(root)).toBeNull();
  });

  it('when the policy is tracked in git, should let presence return a result', () => {
    // given: a git project with a committed policy and frozen benchmark
    // when: probePresenceAfterWindow runs
    // then: it exposes a non-null readiness result
    const root = makeRoot();
    frozen(root);
    mkdirSync(join(root, '.peaks', 'policy'), { recursive: true });
    writeFileSync(join(root, AFTER_WINDOW_POLICY_RELATIVE_PATH), '# policy\n', 'utf8');
    runGit(root, ['init']);
    runGit(root, ['add', '.']);
    runGit(root, [
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.com',
      'commit',
      '-m',
      'seed'
    ]);
    expect(probePresenceAfterWindow(root)).not.toBeNull();
  });
});

function runGit(root: string, args: readonly string[]): void {
  execFileSync('git', args, { cwd: root, stdio: 'ignore', windowsHide: true });
}
