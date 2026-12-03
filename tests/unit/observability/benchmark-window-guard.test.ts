// tests/unit/observability/benchmark-window-guard.test.ts
//
// WHY THIS FILE EXISTS. A freeze used to accept any window end, so a baseline
// could be labeled with a date it had not yet observed. These tests pin the
// refusal of a future window end, the `frozenAt` audit field, and the older
// artifact shape that predates it. They live in their own file so the freeze
// suite stays under its line cap.
//
// Dimensions:
//   - behavior:    a future end is refused; a past date-only end is accepted
//   - render:      frozenAt is whole-second UTC and covered by the hash
//   - integration: an artifact without frozenAt still reads
//   - a11y:        OMITTED — the service returns a structure, not a surface

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';

import {
  benchmarkArtifactPath,
  freezeBenchmark,
  readBenchmarkArtifact
} from '~/src/services/observability/benchmark-artifact.js';
import { stableContentHash } from '~/src/services/observability/benchmark-hash.js';
import { BenchmarkError } from '~/src/services/observability/benchmark-types.js';
import { probeAfterWindow } from '~/src/services/observability/after-window-probe.js';
import { declareDimensions } from '../_setup/4dim-template.js';
import { cleanupRoots, makeRoot } from './first-pass-fixture.js';
import { benchmarkStream } from './benchmark-fixture.js';

declareDimensions(
  'tests/unit/observability/benchmark-window-guard.test.ts',
  ['behavior', 'render', 'integration'],
  [
    {
      dim: 'a11y',
      reason: 'the freeze service returns a structure and writes a file; it renders no surface'
    }
  ]
);

afterEach(cleanupRoots);

/** The code a typed benchmark failure carries, or a test failure if none raised. */
function codeOf(action: () => unknown): string {
  try {
    action();
  } catch (error) {
    if (error instanceof BenchmarkError) return error.code;
    throw error;
  }
  throw new Error('expected a BenchmarkError');
}

describe('Scenario: behavior — a window cannot end after the freeze instant', () => {
  it('when --to is later than the freeze instant, should refuse with the named code and write nothing', () => {
    // given: a freeze pinned to midday and a window ending an hour later
    // when:  the window is frozen
    // then:  it refuses as future and leaves no artifact behind
    const root = makeRoot();
    const action = (): unknown =>
      freezeBenchmark(root, {
        id: 'bench-future',
        to: '2026-12-02T13:00:00Z',
        now: '2026-12-02T12:00:00Z',
        streams: [benchmarkStream({ count: 50 })]
      });

    expect(codeOf(action)).toBe('BENCHMARK_WINDOW_IN_FUTURE');
    expect(existsSync(benchmarkArtifactPath(root, 'bench-future'))).toBe(false);
  });

  it('when --to is today as a date-only bound, should allow it because UTC midnight has passed', () => {
    // given: a freeze pinned to midday and a same-day date-only window end
    // when:  the window is frozen
    // then:  the date reads as UTC midnight, which is past, so it is accepted
    const root = makeRoot();
    const { artifact } = freezeBenchmark(root, {
      id: 'bench-today',
      to: '2026-12-02',
      now: '2026-12-02T12:00:00Z',
      streams: [benchmarkStream({ count: 50 })]
    });

    expect(artifact.window.to).toBe('2026-12-02T00:00:00Z');
  });

  it('when --to has no zone, should refuse with the named bound code instead of shifting it', () => {
    // given: a zone-less instant that a host would read in local time
    // when:  the window is frozen
    // then:  it is refused as an invalid bound rather than recorded at a shifted end
    const root = makeRoot();
    const action = (): unknown =>
      freezeBenchmark(root, {
        id: 'bench-zone-less',
        to: '2026-12-02T05:30:00',
        now: '2026-12-02T05:00:00Z',
        streams: [benchmarkStream({ count: 50 })]
      });

    expect(codeOf(action)).toBe('BENCHMARK_INVALID_WINDOW_BOUND');
  });
});

describe('Scenario: render — frozenAt records the observation instant', () => {
  it('when a window is frozen, should record frozenAt at whole-second precision', () => {
    // given: a freeze seam carrying milliseconds
    // when:  the window is frozen
    // then:  frozenAt is spelled in UTC seconds
    const root = makeRoot();
    const { artifact } = freezeBenchmark(root, {
      id: 'bench-frozen-at',
      now: '2026-12-02T12:00:00.789Z',
      streams: [benchmarkStream({ count: 50 })]
    });

    expect(artifact.frozenAt).toBe('2026-12-02T12:00:00Z');
  });

  it('when --to carries an offset, should store the normalised UTC label', () => {
    // given: a UTC+8 spelling of the policy instant
    // when:  the window is frozen with a later freeze seam
    // then:  the stored label is the UTC form the data actually covers
    const root = makeRoot();
    const { artifact } = freezeBenchmark(root, {
      id: 'bench-offset',
      to: '2026-12-03T00:51:23+08:00',
      now: '2026-12-02T16:51:24Z',
      streams: [benchmarkStream({ count: 50 })]
    });

    expect(artifact.window.to).toBe('2026-12-02T16:51:23Z');
  });

  it('when frozenAt is edited, should refuse the hash mismatch', () => {
    // given: a frozen benchmark whose frozenAt is edited without a new hash
    // when:  the artifact is reread by id
    // then:  the hash mismatch is refused, so frozenAt is covered by the hash
    const root = makeRoot();
    const { artifactPath } = freezeBenchmark(root, {
      id: 'bench-frozen-at-hash',
      now: '2026-12-02T12:00:00Z',
      streams: [benchmarkStream({ count: 50 })]
    });
    const record = JSON.parse(readFileSync(artifactPath, 'utf8')) as Record<string, unknown>;
    record['frozenAt'] = '2026-12-02T13:00:00Z';
    writeFileSync(artifactPath, `${JSON.stringify(record, null, 2)}\n`, 'utf8');

    expect(codeOf(() => readBenchmarkArtifact(root, 'bench-frozen-at-hash'))).toBe(
      'BENCHMARK_HASH_MISMATCH'
    );
  });
});

describe('Scenario: behavior — a baseline ending at the probe start does not overlap', () => {
  it('when the baseline end equals the probe since, should report no overlap and no warning', () => {
    // given: a benchmark whose window ends exactly where the probe window starts
    // when:  the probe evaluates from that instant
    // then:  touching boundaries are not an overlap
    const root = makeRoot();
    const benchmarkId = 'bench-boundary';
    freezeBenchmark(root, {
      id: benchmarkId,
      from: '2026-11-01',
      to: '2026-12-01T00:00:00Z',
      now: '2026-12-02T12:00:00Z',
      streams: [benchmarkStream({ count: 50 })]
    });

    const result = probeAfterWindow({
      projectRoot: root,
      benchmarkId,
      since: '2026-12-01T00:00:00Z',
      now: '2026-12-02T12:00:00Z',
      streams: [benchmarkStream({ count: 50 })]
    });

    expect(result.overlapWithBaseline).toBe(false);
    expect(result.warnings).toEqual([]);
  });
});

describe('Scenario: integration — an older artifact without frozenAt still reads', () => {
  it('when frozenAt is absent from the stored body, should accept the artifact', () => {
    // given: a frozen artifact whose frozenAt is removed and the body re-hashed
    // when:  the artifact is reread by id
    // then:  it is accepted with frozenAt absent
    const root = makeRoot();
    const { artifactPath } = freezeBenchmark(root, {
      id: 'bench-legacy',
      now: '2026-12-02T12:00:00Z',
      streams: [benchmarkStream({ count: 50 })]
    });
    const record = JSON.parse(readFileSync(artifactPath, 'utf8')) as Record<string, unknown>;
    delete record['frozenAt'];
    delete record['contentHash'];
    record['contentHash'] = stableContentHash(record);
    writeFileSync(artifactPath, `${JSON.stringify(record, null, 2)}\n`, 'utf8');

    const reread = readBenchmarkArtifact(root, 'bench-legacy');

    expect(reread.frozenAt).toBeUndefined();
    expect(reread.contentHash).toBe(record['contentHash']);
  });
});
