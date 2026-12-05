// tests/unit/scripts/release-preflight-census.test.ts
//
// F40 (G31): `pnpm release:preflight` moves the tracked-file/baseline census
// before the tag. A new tracked file the baseline does not name exits 1 with
// both populations; an agreeing population exits 0; the check writes nothing.
//
// The version-bump leg keeps its own contract (covered by the release-preflight
// suite); this file pins the census leg with synthetic baselines and does not
// need a repository.
//
// Dimensions covered:
//   - behavior:    stale (entered/left) vs fresh comparison
//   - integration: a real baseline file read from a temp project root
//   - render:      the refusal names both counts and the offending path
//   - a11y:        the exit-bearing verdict shape

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { withTmpWorkspacePerTest } from '../_setup/tmp-workspace.js';
import { compareCensus, runCensusCheck } from '../../../scripts/release-preflight-census.js';

declareDimensions('tests/unit/scripts/release-preflight-census.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

type Baseline = {
  scope: { dirs: string[]; extensions: string };
  files: Record<string, unknown>;
};

const BASELINE: Baseline = {
  scope: { dirs: ['src'], extensions: 'ts, tsx' },
  files: {
    'src/a.ts': { eslint: 0 },
    'src/b.ts': { eslint: 0 }
  }
};

function writeBaseline(root: string, baseline: Baseline): string {
  const path = join(root, '.peaks', 'lint', 'gate-baseline.json');
  mkdirSync(join(root, '.peaks', 'lint'), { recursive: true });
  writeFileSync(path, JSON.stringify(baseline), 'utf8');
  return path;
}

describe('Scenario: behavior — the population comparison is a set comparison', () => {
  it('when the populations agree, should report ok', () => {
    // given: the tracked list exactly matches the baseline rows
    // when: the census compares them
    // then: there is no mismatch and both counts are named
    const result = compareCensus(['src/a.ts', 'src/b.ts'], BASELINE);

    expect(result.ok).toBe(true);
    expect(result.trackedCount).toBe(2);
    expect(result.baselineCount).toBe(2);
    expect(result.entered).toEqual([]);
    expect(result.left).toEqual([]);
  });

  it('when a tracked file has no baseline row, should report it as entered', () => {
    // given: a new tracked file the baseline does not name
    // when: the census compares them
    // then: the file is entered, not silently absorbed
    const result = compareCensus(['src/a.ts', 'src/b.ts', 'src/new.ts'], BASELINE);

    expect(result.ok).toBe(false);
    expect(result.entered).toEqual(['src/new.ts']);
    expect(result.left).toEqual([]);
    expect(result.trackedCount).toBe(3);
    expect(result.baselineCount).toBe(2);
  });

  it('when a baseline row names no tracked file, should report it as left', () => {
    // given: a baseline row whose file is no longer tracked
    // when: the census compares them
    // then: the stale row is named
    const result = compareCensus(['src/a.ts'], BASELINE);

    expect(result.ok).toBe(false);
    expect(result.entered).toEqual([]);
    expect(result.left).toEqual(['src/b.ts']);
  });

  it('when the baseline carries no files map, should refuse rather than read it as empty', () => {
    // given: a malformed baseline
    // when: the census compares
    // then: the tracked population is reported as unmatched, never a pass
    const result = compareCensus(['src/a.ts'], {
      scope: { dirs: ['src'], extensions: 'ts' }
    } as unknown as Baseline);

    expect(result.ok).toBe(false);
    expect(result.entered).toEqual(['src/a.ts']);
  });
});

describe('Scenario: integration — the real verdict reads one baseline file', () => {
  const ws = withTmpWorkspacePerTest('peaks-release-census-');

  it('when the injected tracked list is stale, should refuse with both counts and write nothing', () => {
    // given: a baseline on disk and a tracked list with one extra file
    // when: the census verdict runs
    // then: it exits 1 by returning ok:false, names the numbers, and leaves the file byte-identical
    const path = writeBaseline(ws().path, BASELINE);
    const before = readFileSync(path, 'utf8');

    const verdict = runCensusCheck({
      projectRoot: ws().path,
      tracked: ['src/a.ts', 'src/b.ts', 'src/new.ts']
    });

    expect(verdict.ok).toBe(false);
    expect(verdict.message).toContain('tracked in-scope 3');
    expect(verdict.message).toContain('baseline rows 2');
    expect(verdict.message).toContain('src/new.ts');
    expect(readFileSync(path, 'utf8')).toBe(before);
  });

  it('when the injected tracked list agrees, should pass', () => {
    // given: a baseline on disk and the same tracked list
    // when: the census verdict runs
    // then: it is ok with an empty message
    writeBaseline(ws().path, BASELINE);

    const verdict = runCensusCheck({
      projectRoot: ws().path,
      tracked: ['src/a.ts', 'src/b.ts']
    });

    expect(verdict.ok).toBe(true);
    expect(verdict.message).toBe('');
  });

  it('when no baseline exists, should skip with a named note instead of failing', () => {
    // given: a repository that never adopted the lint ratchet
    // when: the census verdict runs
    // then: it is a named SKIP — not a pass claim and not a failure
    const verdict = runCensusCheck({
      projectRoot: ws().path,
      tracked: ['src/a.ts']
    });

    expect(verdict.ok).toBe(true);
    expect(verdict.skipped).toBe(true);
    expect(verdict.message).toContain('skipped');
    expect(verdict.message).toContain('.peaks/lint/gate-baseline.json');
  });

  it('when the baseline exists but is not parseable, should fail closed', () => {
    // given: a baseline file carrying invalid JSON
    // when: the census verdict runs
    // then: it refuses rather than claiming a clean population
    const path = join(ws().path, '.peaks', 'lint', 'gate-baseline.json');
    mkdirSync(join(ws().path, '.peaks', 'lint'), { recursive: true });
    writeFileSync(path, '{ not json', 'utf8');

    const verdict = runCensusCheck({
      projectRoot: ws().path,
      tracked: ['src/a.ts']
    });

    expect(verdict.ok).toBe(false);
    expect(verdict.skipped).toBe(false);
    expect(verdict.message).toContain('could not be read');
  });
});

describe('Scenario: render — the refusal is actionable', () => {
  const ws = withTmpWorkspacePerTest('peaks-release-census-render-');

  it('when a mismatch is rendered, should name the repair direction', () => {
    // given: a stale population
    // when: the message is read
    // then: it names the file and both populations
    writeBaseline(ws().path, BASELINE);

    const verdict = runCensusCheck({
      projectRoot: ws().path,
      tracked: ['src/a.ts', 'src/b.ts', 'src/extra.ts']
    });

    expect(verdict.message).toContain('src/extra.ts');
    expect(verdict.message).toContain('tracked in-scope');
    expect(verdict.message).toContain('baseline rows');
  });
});

describe('Scenario: a11y — the verdict carries the exit-bearing shape', () => {
  it('should expose ok plus the two counts for either state', () => {
    // given: a fresh and a stale comparison
    // when: the verdict shapes are read
    // then: both carry ok and the counts a caller prints
    const fresh = compareCensus(['src/a.ts', 'src/b.ts'], BASELINE);
    const stale = compareCensus(['src/a.ts'], BASELINE);

    expect(fresh.ok).toBe(true);
    expect(stale.ok).toBe(false);
    expect(typeof stale.trackedCount).toBe('number');
    expect(typeof stale.baselineCount).toBe('number');
  });
});
