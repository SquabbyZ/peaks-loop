// tests/unit/observability/after-window-probe.test.ts
// WHY THIS FILE EXISTS. The after window is only worth measuring when it is
// large enough, and the caller must not have to recount keys to find out. This
// file pins the shared evaluation (the probe refusal is byte-identical to the
// measure refusal), the window start (policy commit or --since), the existing-
// record check, the baseline-overlap warning, and the read-only contract.
// Dimensions:
//   - behavior:    readiness from the shared rule; already-measured short-circuit
//   - render:      the result shape and the nextActions command
//   - integration: git-resolved window start, the record path, and no writes
//   - a11y:        named errors for a missing commit and a malformed --since

import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import {
  AFTER_WINDOW_POLICY_RELATIVE_PATH,
  AfterWindowProbeError,
  probeAfterWindow,
  probePresenceAfterWindow
} from '~/src/services/observability/after-window-probe.js';
import { freezeBenchmark } from '~/src/services/observability/benchmark-artifact.js';
import { measureBenchmark } from '~/src/services/observability/benchmark-measurement.js';
import { declareDimensions } from '../_setup/4dim-template.js';
import { cleanupRoots, makeRoot, seedStream } from './first-pass-fixture.js';
import { benchmarkStream, keyEvents, malformedCheckKeys } from './benchmark-fixture.js';

declareDimensions('tests/unit/observability/after-window-probe.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const BENCHMARK_ID = 'bench-probe';
const SINCE = '2026-12-01T00:00:00Z';
const NOW = '2026-12-02T12:00:00Z';
const EARLIER_TO = '2026-12-01T23:00:00Z';

/** Freeze a benchmark whose window ends after SINCE, so overlap is in play. */
function frozen(root: string, to = '2026-12-02'): void {
  freezeBenchmark(root, {
    id: BENCHMARK_ID,
    from: '2026-11-01',
    to,
    now: '2026-12-02T12:00:00Z',
    streams: [benchmarkStream({ count: 50 })]
  });
}

/** Every file under a root with its size and mtime, for a read-only proof. */
function snapshot(root: string): string {
  const rows: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(path);
      } else if (entry.isFile()) {
        const stat = statSync(path);
        rows.push(`${path}|${String(stat.size)}|${String(stat.mtimeMs)}`);
      }
    }
  };
  walk(root);
  return rows.sort().join('\n');
}

/** The message measure raises for a window, or null when it accepts it. */
function measureRefusal(
  root: string,
  streams: ReturnType<typeof benchmarkStream>[]
): string | null {
  try {
    measureBenchmark(root, {
      benchmarkId: BENCHMARK_ID,
      phase: 'after',
      from: SINCE,
      to: NOW,
      streams
    });
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/** The code a named probe error carries, or a test failure if none raised. */
function probeCodeOf(action: () => unknown): string {
  try {
    action();
  } catch (error) {
    if (error instanceof AfterWindowProbeError) return error.code;
    throw error;
  }
  throw new Error('expected an AfterWindowProbeError');
}

afterEach(cleanupRoots);

describe('Scenario: behavior — readiness comes from the measure evaluation', () => {
  it('when the window holds fewer than the minimum keys, should refuse with the measure message', () => {
    // given: a frozen benchmark and a twenty-key window
    // when:  the probe evaluates the window
    // then:  it is not ready and its refusal is exactly what measure raises
    const root = makeRoot();
    frozen(root);
    const streams = [benchmarkStream({ count: 20 })];
    const result = probeAfterWindow({
      projectRoot: root,
      benchmarkId: BENCHMARK_ID,
      since: SINCE,
      now: NOW,
      streams
    });

    expect(result.ready).toBe(false);
    expect(result.refusal).toBe('measurement window is insufficient-data: measured keys 20 < 30');
    expect(result.refusal).toBe(measureRefusal(root, streams));
    expect(result.counts.measuredKeys).toBe(20);
    expect(result.counts.measuredMinKeys).toBe(30);
  });

  it('when the window reaches the minimum keys, should report ready with no refusal', () => {
    // given: a frozen benchmark and a fifty-key window with no unmeasured share
    // when:  the probe evaluates the window
    // then:  it is ready and carries no refusal
    const root = makeRoot();
    frozen(root);
    const result = probeAfterWindow({
      projectRoot: root,
      benchmarkId: BENCHMARK_ID,
      since: SINCE,
      now: NOW,
      streams: [benchmarkStream({ count: 50 })]
    });

    expect(result.ready).toBe(true);
    expect(result.refusal).toBeNull();
    expect(result.counts.measuredKeys).toBe(50);
    expect(result.alreadyMeasured).toBe(false);
  });

  it('when a record starts at the same instant but ends earlier, should report it already measured', () => {
    // given: an after measurement taken from SINCE but ending before the current instant
    // when:  the probe evaluates the same start at a later end
    // then:  the record still counts as done and readiness reflects the current window
    const root = makeRoot();
    frozen(root);
    const streams = [benchmarkStream({ count: 50 })];
    const written = measureBenchmark(root, {
      benchmarkId: BENCHMARK_ID,
      phase: 'after',
      from: SINCE,
      to: EARLIER_TO,
      streams
    });
    const result = probeAfterWindow({
      projectRoot: root,
      benchmarkId: BENCHMARK_ID,
      since: SINCE,
      now: NOW,
      streams
    });

    expect(result.alreadyMeasured).toBe(true);
    expect(result.measurementPath).toBe(written.measurementPath);
    expect(result.ready).toBe(true);
    expect(result.window.to).toBe(NOW);
    expect(result.nextActions[0]).toBe(
      `peaks evolution propose --target policy:rd-dispatch --dimension first-pass --author peaks-rd --benchmark ${BENCHMARK_ID} --after-measurement "${written.measurementPath}" --project .`
    );
  });

  it('when the unmeasured share exceeds the cap, should refuse with the exact proportion', () => {
    // given: thirty-one measured keys and fourteen check-bearing but unscorable keys
    // when:  the probe evaluates the window
    // then:  it is not ready and the refusal names the share and the cap
    const root = makeRoot();
    frozen(root);
    const streams = [
      {
        streamId: 'share',
        events: [...keyEvents({ count: 31 }), ...malformedCheckKeys(14)]
      }
    ];
    const result = probeAfterWindow({
      projectRoot: root,
      benchmarkId: BENCHMARK_ID,
      since: SINCE,
      now: NOW,
      streams
    });

    expect(result.ready).toBe(false);
    expect(result.counts.measuredKeys).toBe(31);
    expect(result.counts.unmeasuredKeys).toBe(14);
    expect(result.refusal).toBe(
      'measurement window is insufficient-data: unmeasured key share 0.31 > 0.20'
    );
    expect(result.refusal).toBe(measureRefusal(root, streams));
  });

  it('when a foreign record shares the start but names another benchmark, should not count it', () => {
    // given: a measurements directory holding only a record whose body names a different benchmark
    // when:  the probe looks for this benchmark's record at the same start
    // then:  the filename prefix does not make that record this benchmark's
    const root = makeRoot();
    frozen(root);
    const streams = [benchmarkStream({ count: 50 })];
    const written = measureBenchmark(root, {
      benchmarkId: BENCHMARK_ID,
      phase: 'after',
      from: SINCE,
      to: EARLIER_TO,
      streams
    });
    rmSync(written.measurementPath, { force: true });
    const foreign = join(dirname(written.measurementPath), `${BENCHMARK_ID}-after-foreign.json`);
    writeFileSync(
      foreign,
      JSON.stringify({
        benchmarkId: 'another-benchmark',
        phase: 'after',
        window: { from: SINCE, to: EARLIER_TO }
      }),
      'utf8'
    );

    const result = probeAfterWindow({
      projectRoot: root,
      benchmarkId: BENCHMARK_ID,
      since: SINCE,
      now: NOW,
      streams
    });

    expect(result.alreadyMeasured).toBe(false);
    expect(result.measurementPath).toBeNull();
  });
});

describe('Scenario: render — the result is one self-contained readiness report', () => {
  it('when the window is not ready, should name the next measure command with both bounds', () => {
    // given: a frozen benchmark and an insufficient window
    // when:  the probe evaluates it
    // then:  the next action is the measure command over the same window
    const root = makeRoot();
    frozen(root);
    const result = probeAfterWindow({
      projectRoot: root,
      benchmarkId: BENCHMARK_ID,
      since: SINCE,
      now: NOW,
      streams: [benchmarkStream({ count: 5 })]
    });

    expect(result.benchmarkId).toBe(BENCHMARK_ID);
    expect(result.phase).toBe('after');
    expect(result.window).toEqual({ from: SINCE, to: NOW });
    expect(result.nextActions[0]).toBe(
      `peaks observability benchmark measure --benchmark ${BENCHMARK_ID} --phase after --from ${SINCE} --to ${NOW} --project .`
    );
  });

  it('when events fall later on the current UTC day, should count them instead of dropping them at midnight', () => {
    // given: forty check events at 17:00Z, after the window start but later on the same UTC day
    // when:  the probe evaluates from that start to 18:00Z
    // then:  the events inside the day are measured, not truncated to a date bound
    const root = makeRoot();
    frozen(root);
    seedStream(root, keyEvents({ count: 40, startMs: Date.UTC(2026, 11, 2, 17, 0, 0) }));
    const result = probeAfterWindow({
      projectRoot: root,
      benchmarkId: BENCHMARK_ID,
      since: '2026-12-02T16:51:23Z',
      now: '2026-12-02T18:00:00Z'
    });

    expect(result.window.to).toBe('2026-12-02T18:00:00Z');
    expect(result.counts.measuredKeys).toBe(40);
    expect(result.ready).toBe(true);
  });

  it('when the window starts inside the frozen baseline, should warn with both instants', () => {
    // given: a benchmark whose window ends after the probe window starts
    // when:  the probe evaluates the window
    // then:  the overlap is a warning and never a blocker
    const root = makeRoot();
    frozen(root);
    const result = probeAfterWindow({
      projectRoot: root,
      benchmarkId: BENCHMARK_ID,
      since: SINCE,
      now: NOW,
      streams: [benchmarkStream({ count: 50 })]
    });

    expect(result.overlapWithBaseline).toBe(true);
    expect(result.warnings[0]).toContain(SINCE);
    expect(result.warnings[0]).toContain('2026-12-02');
    expect(result.ready).toBe(true);
  });
});

describe('Scenario: integration — the window start and the read-only contract', () => {
  it('when --since is omitted, should resolve the policy commit in UTC seconds', () => {
    // given: a git project whose policy file has one commit
    // when:  the probe resolves the window start
    // then:  it equals that commit's UTC instant at whole-second precision
    const root = makeRoot();
    frozen(root);
    mkdirSync(join(root, '.peaks', 'policy'), { recursive: true });
    writeFileSync(join(root, AFTER_WINDOW_POLICY_RELATIVE_PATH), '# policy\n', 'utf8');
    execFileSync('git', ['init'], { cwd: root, stdio: 'ignore', windowsHide: true });
    execFileSync('git', ['add', AFTER_WINDOW_POLICY_RELATIVE_PATH], {
      cwd: root,
      stdio: 'ignore',
      windowsHide: true
    });
    execFileSync(
      'git',
      ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'policy'],
      { cwd: root, stdio: 'ignore', windowsHide: true }
    );
    const commitIso = execFileSync(
      'git',
      ['log', '-1', '--format=%cI', '--', AFTER_WINDOW_POLICY_RELATIVE_PATH],
      { cwd: root, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }
    )
      .toString('utf8')
      .trim();
    const expected = new Date(commitIso).toISOString().replace(/\.000Z$/, 'Z');

    const result = probeAfterWindow({
      projectRoot: root,
      benchmarkId: BENCHMARK_ID,
      now: NOW,
      streams: [benchmarkStream({ count: 50 })]
    });

    expect(result.window.from).toBe(expected);
    expect(result.window.from).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
  });

  it('when the probe reads a project, should leave every file byte-identical', () => {
    // given: a frozen benchmark and a seeded stream on disk
    // when:  the probe evaluates the window from disk
    // then:  no file is created, removed, resized or rewritten
    const root = makeRoot();
    frozen(root);
    seedStream(root, keyEvents({ count: 50 }));
    const before = snapshot(root);

    probeAfterWindow({
      projectRoot: root,
      benchmarkId: BENCHMARK_ID,
      since: SINCE,
      now: NOW
    });

    expect(snapshot(root)).toBe(before);
  });

  it('when a benchmark artifact exists and git resolves the commit, should expose the field', () => {
    // given: a git project with a committed policy and a frozen benchmark
    // when:  the presence wrapper probes it
    // then:  the readiness result is available
    const root = makeRoot();
    frozen(root);
    mkdirSync(join(root, '.peaks', 'policy'), { recursive: true });
    writeFileSync(join(root, AFTER_WINDOW_POLICY_RELATIVE_PATH), '# policy\n', 'utf8');
    execFileSync('git', ['init'], { cwd: root, stdio: 'ignore', windowsHide: true });
    execFileSync('git', ['add', '.'], { cwd: root, stdio: 'ignore', windowsHide: true });
    execFileSync(
      'git',
      ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'seed'],
      { cwd: root, stdio: 'ignore', windowsHide: true }
    );

    expect(probePresenceAfterWindow(root)).not.toBeNull();
  });

  it('when the project is not a git repository, should omit the presence field', () => {
    // given: a frozen benchmark in a project with no policy commit
    // when:  the presence wrapper probes it
    // then:  it returns null so presence omits the field
    const root = makeRoot();
    frozen(root);

    expect(probePresenceAfterWindow(root)).toBeNull();
  });

  it('when no benchmark artifact exists, should omit the presence field', () => {
    // given: a project with no benchmark directory
    // when:  the presence wrapper probes it
    // then:  it returns null and presence keeps its current shape
    expect(probePresenceAfterWindow(makeRoot())).toBeNull();
  });
});

describe('Scenario: a11y — a refusal names the way out', () => {
  it('when --since uses a non-ISO spelling Date.parse accepts, should still refuse it', () => {
    // given: a frozen benchmark
    // when:  the probe receives US-format, zone-less and natural-language spellings
    // then:  each is refused with the named since error instead of shifting the window
    const root = makeRoot();
    frozen(root);

    for (const since of ['12/01/2026', '2026-12-02T16:51:23', '2026', 'Dec 1 2026']) {
      expect(
        probeCodeOf(() =>
          probeAfterWindow({
            projectRoot: root,
            benchmarkId: BENCHMARK_ID,
            since,
            now: NOW,
            streams: []
          })
        )
      ).toBe('AFTER_WINDOW_INVALID_SINCE');
    }
  });

  it('when --since is calendar-invalid, should refuse it instead of rolling it forward', () => {
    // given: a frozen benchmark
    // when:  the probe receives 2026-02-30
    // then:  the named since error fires instead of a silent two-day shift
    const root = makeRoot();
    frozen(root);
    expect(
      probeCodeOf(() =>
        probeAfterWindow({ projectRoot: root, benchmarkId: BENCHMARK_ID, since: '2026-02-30' })
      )
    ).toBe('AFTER_WINDOW_INVALID_SINCE');
  });

  it('when --since is a date or an offset timestamp, should normalise it to UTC seconds', () => {
    // given: a frozen benchmark
    // when:  the probe receives a date-only bound and an explicit-offset timestamp
    // then:  the date reads at UTC midnight and the offset converts to UTC
    const root = makeRoot();
    frozen(root);
    const streams = [benchmarkStream({ count: 50 })];
    const dateOnly = probeAfterWindow({
      projectRoot: root,
      benchmarkId: BENCHMARK_ID,
      since: '2026-12-02',
      now: NOW,
      streams
    });
    const offset = probeAfterWindow({
      projectRoot: root,
      benchmarkId: BENCHMARK_ID,
      since: '2026-12-03T00:51:23+08:00',
      now: NOW,
      streams
    });

    expect(dateOnly.window.from).toBe('2026-12-02T00:00:00Z');
    expect(offset.window.from).toBe('2026-12-02T16:51:23Z');
  });

  it('when --since has an hour-only offset, should normalise it instead of refusing', () => {
    // given: a frozen benchmark
    // when:  the probe receives a valid ISO instant ending in +08
    // then:  it is accepted and converted to UTC
    const root = makeRoot();
    frozen(root);
    const result = probeAfterWindow({
      projectRoot: root,
      benchmarkId: BENCHMARK_ID,
      since: '2026-12-02T16:51:23+08',
      now: NOW,
      streams: [benchmarkStream({ count: 50 })]
    });

    expect(result.window.from).toBe('2026-12-02T08:51:23Z');
  });

  it('when the policy file has no commit, should raise the named commit error with the fix', () => {
    // given: a frozen benchmark in a project that is not a repository
    // when:  the probe resolves the window start without --since
    // then:  the error names --since as the way out
    const root = makeRoot();
    frozen(root);

    expect(
      probeCodeOf(() =>
        probeAfterWindow({ projectRoot: root, benchmarkId: BENCHMARK_ID, now: NOW })
      )
    ).toBe('AFTER_WINDOW_POLICY_NOT_COMMITTED');
    expect(() =>
      probeAfterWindow({ projectRoot: root, benchmarkId: BENCHMARK_ID, now: NOW })
    ).toThrowError(/pass --since/);
  });
});
