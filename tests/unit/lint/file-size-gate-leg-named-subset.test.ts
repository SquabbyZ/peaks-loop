// tests/unit/lint/file-size-gate-leg-named-subset.test.ts
//
// Split out of `file-size-gate-leg.test.ts` (the 500-line cap forced the split; that
// file is now under the cap and this one keeps its named-file-subset arms). These are
// the repair-cycle F1 arms: a named-file SUBSET is not the whole-tree row, so the leg
// must refuse to report one as if it were, and a deliberate control arm may report
// what it measured only while saying — in the same breath — that it is not the row.
//
// Dimensions:
//   - behavior:    the refusal, and the control arm's disclaimer on a red exit
//   - a11y:        the exit codes and human-visible refusal/disclaimer text
//
// Omitting `render` and `integration`: those arms (the row's printed shape, the
// census cross-measurement) stay with the untouched suite in the parent file, which
// still owns the shared machinery through `_file-size-gate-leg-helpers.ts`.

import { afterAll, describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { SUBPROCESS_TEST_TIMEOUT_MS } from '../_setup/subprocess-timeouts.js';
import { overCapFixture } from '../standards/_file-size-cap-scan.js';
import {
  FILE_SIZE_CAP_DEFAULT,
  FILE_SIZE_CAP_TESTS,
  countRawLines,
  fileSizeCapFor
} from '../../../src/services/scan/file-size-policy.js';
import {
  CONTROL_ARM,
  ROW,
  cleanupScratch,
  overCapPaths,
  publishedCeiling,
  rowFor,
  runLeg
} from './_file-size-gate-leg-helpers.js';

declareDimensions(
  'tests/unit/lint/file-size-gate-leg-named-subset.test.ts',
  ['behavior', 'a11y'],
  [
    { dim: 'render', reason: 'the row-printing arms stay in file-size-gate-leg.test.ts' },
    {
      dim: 'integration',
      reason: 'the census cross-measurement arms stay in file-size-gate-leg.test.ts'
    }
  ]
);

afterAll(cleanupScratch);

describe('Scenario: behavior — a named-file subset is not the row (repair cycle F1)', () => {
  it(
    'when handed one existing in-scope file with no control-arm flag, should refuse, print no row, and exit 1',
    { timeout: SUBPROCESS_TEST_TIMEOUT_MS },
    () => {
      // given: one existing in-scope file named without the control-arm flag, and
      //        the defect this arm kills, reproduced 2026-09-30: this exact command
      //        printed `✓ file-size over cap 0 (ceiling 174)` and
      //        `file-size ceiling held` and exited 0.
      // when: the leg is asked to speak the whole-tree row for that named subset
      // then: it refuses, prints no row, and exits 1 — a run that names one file
      //        cannot contain an over-cap file the whole-tree row does not already
      //        count, so its `0` was never a measurement of the row; it was the
      //        absence of one, reported as a pass.
      const run = runLeg(['src/services/scan/file-size-policy.ts']);
      expect(run.code, run.out).toBe(1);
      expect(run.out).toContain('REFUSING to report the fileSizeOverCap row');
      expect(run.out).toContain('a subset cannot fail a whole-tree row');
      expect(run.out).toContain(CONTROL_ARM);
      expect(run.out).not.toMatch(/[✓✗] file-size over cap/);
      expect(run.out).not.toContain('ceiling held');
    }
  );

  it(
    'when a control arm measures files the policy does not count, should say so and never claim the row',
    { timeout: SUBPROCESS_TEST_TIMEOUT_MS },
    () => {
      // given: the scoped run is still allowed — it is how the +1 arm in the parent
      //        file works — but it may not speak in the row's voice. The fixtures
      //        are OS-tmp paths, outside `git ls-files <policy dirs>`, so this run
      //        measures exactly what it names.
      // when: a control arm measures that file at the published ceiling 0, where
      //        the one over-cap file is itself a breach and the exit code is 1
      // then: the disclaimer holds on a red control arm too — CONTROL ARM / NOT
      //        THE REPO ROW / `Do not read this exit code as the repo holding` —
      //        and it never claims the row or prints a whole-scope note.
      const run = runLeg(overCapPaths(1), true);
      expect(run.code, run.out).toBe(1);
      const row = rowFor(run.out);
      expect(row.mark, run.out).toBe('✗');
      expect(run.out).toContain(`${ROW}: 1 > ceiling ${publishedCeiling()} (+1)`);
      expect(run.out).toContain('CONTROL ARM');
      expect(run.out).toContain('NOT THE REPO ROW');
      expect(run.out).toContain('Do not read this exit code as the repo holding');
      expect(run.out).not.toContain('file-size ceiling held');
      // The whole-scope `scope note:` line belongs to a run that measured the row.
      expect(run.out).not.toContain('scope note');
    }
  );

  it('when the control arm sizes its fixture, should take the cap from the policy, not restate it', () => {
    // given: the shared helper builds its over-cap fixture at `FILE_SIZE_CAP_DEFAULT`
    // when: the policy is asked for the cap of an `src/` path and a `tests/` path
    // then: they are the src cap and the tests cap, and the fixture the arm above
    //       measures sits exactly one raw line over the former — so this file is
    //       wired to the policy (`file-size-cap`'s wiring rule) rather than
    //       restating a number it would then be free to drift from.
    expect(fileSizeCapFor('src/services/scan/file-size-policy.ts')).toBe(FILE_SIZE_CAP_DEFAULT);
    expect(fileSizeCapFor('tests/unit/lint/file-size-gate-leg-named-subset.test.ts')).toBe(
      FILE_SIZE_CAP_TESTS
    );
    expect(countRawLines(overCapFixture(FILE_SIZE_CAP_DEFAULT))).toBe(
      fileSizeCapFor('src/services/scan/file-size-policy.ts') + 1
    );
  });
});
