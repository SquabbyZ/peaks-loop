/**
 * tests/unit/scripts/test-changed-trigger-list.test.ts
 *
 * THE FULL-SUITE TRIGGERS AND THE generatedAt COMPARISON: the two policy surfaces that decide
 * "the whole suite runs" and "a no-op regeneration costs zero tests". Split out of
 * `test-changed-classify.test.ts` when that file went over the 500-line tests cap; the arms are
 * moved verbatim, not rewritten.
 *
 * Dimensions: `render` is omitted (the classifier renders nothing — its verdict is an object),
 * `integration` is omitted (no fs/plant fixture is driven here), and `a11y` is omitted (the
 * runner's narration is asserted in `test-changed-classify-a11y.test.ts`).
 */

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import {
  MAPPED_CONTENT_ONLY,
  TRIGGER_CASES,
  loadModule,
  type Plan
} from './_test-changed-classify-helpers.js';

declareDimensions(
  'tests/unit/scripts/test-changed-trigger-list.test.ts',
  ['behavior'],
  [
    { dim: 'render', reason: 'the classifier renders nothing — its verdict is an object' },
    { dim: 'integration', reason: 'no fs/git fixture is driven here; the rules are pure' },
    {
      dim: 'a11y',
      reason: 'the runner stderr narration is asserted in test-changed-classify-a11y.test.ts'
    }
  ]
);

// ---------------------------------------------------------------------------
// behavior — the full-suite triggers, and the increment they are keyed to
// ---------------------------------------------------------------------------

describe('Scenario: behavior — the trigger list and the generatedAt comparison', () => {
  it.each(TRIGGER_CASES)(
    'when %s changes, should decline to reason and run the whole suite',
    async (path) => {
      // given: a path from the full-fallback trigger list
      // when:  the classifier classifies it
      // then:  the verdict is the whole suite, coded 'trigger' (not the unmapped fallback)
      const mod = await loadModule();
      const plan = mod.classifyChanged([{ status: 'M', path }]);

      expect(plan.mode).toBe('full');
      expect(plan.code, 'a trigger arm asserting mode alone cannot tell the two fulls apart').toBe(
        'trigger'
      );
      expect(plan.paths).toEqual([]);
    }
  );

  it('when the diff is empty, should run the whole suite under its own code', async () => {
    // given: no changed paths at all
    // when:  the classifier classifies it
    // then:  an empty diff proves nothing, so the whole suite runs, coded 'empty-diff'
    const mod = await loadModule();
    const plan = mod.classifyChanged([]);

    expect(plan.mode).toBe('full');
    expect(plan.code).toBe('empty-diff');
  });

  it('when a path is outside the trigger list, should not be read as a full-suite trigger', async () => {
    // given: paths that share a PREFIX with a trigger but are not one
    // when:  the trigger list is asked about each
    // then:  none of them matches — the list is anchored, not a prefix rule
    const mod = await loadModule();
    for (const path of [
      'src/services/x.ts',
      'tests/unit/services/x.test.ts',
      '.peaksish/x.md',
      'scripts.mjs'
    ]) {
      expect(
        mod.FULL_FALLBACK_TRIGGERS.some((re) => re.test(path)),
        `${path} must not be a full-suite trigger`
      ).toBe(false);
    }
  });

  it('when a regeneration moves only generatedAt, should compare as unchanged', async () => {
    // given: the artifact body before and after a no-op regeneration — one line differs
    // when:  both are read through the comparison the runner uses
    // then:  they are equal, and a real content move is not
    const mod = await loadModule();
    const before = '{\n  "generatedAt": "2026-10-09T14:04:05.236Z",\n  "files": 659\n}\n';
    const after = '{\n  "generatedAt": "2026-10-09T17:23:39.114Z",\n  "files": 659\n}\n';
    const moved = '{\n  "generatedAt": "2026-10-09T17:23:39.114Z",\n  "files": 657\n}\n';

    expect(mod.withoutGeneratedAt(before)).toBe(mod.withoutGeneratedAt(after));
    expect(mod.withoutGeneratedAt(before), 'a real content move must be visible').not.toBe(
      mod.withoutGeneratedAt(moved)
    );
    expect(mod.withoutGeneratedAt(before), 'autocrlf must not read as content').toBe(
      mod.withoutGeneratedAt(before.replace(/\n/g, '\r\n'))
    );
  });

  it('when every verdict is reached, should carry a machine-readable code', async () => {
    // given: one diff per code the classifier can return, including the 0-test path
    // when:  each is classified
    // then:  each verdict names its own code and narrates a reason, so no arm can prove a
    //        verdict by `mode` alone and every branch (none included) is reachable
    const mod = await loadModule();
    const cases: ReadonlyArray<readonly [string, Plan]> = [
      ['empty-diff', mod.classifyChanged([])],
      ['trigger', mod.classifyChanged([{ status: 'M', path: 'package.json' }])],
      ['unmapped', mod.classifyChanged([{ status: 'M', path: 'LICENSE' }])],
      [
        'baseline-inert',
        mod.classifyChanged([{ status: 'M', path: mod.BASELINE_REL }], {
          baselineContentMoved: false
        })
      ],
      ['r1-readers', mod.classifyChanged([{ status: 'M', path: mod.BASELINE_REL }])],
      ['subset', mod.classifyChanged([MAPPED_CONTENT_ONLY])]
    ];

    for (const [code, plan] of cases) {
      expect(plan.code, `${code} is not the verdict's code`).toBe(code);
      expect(plan.reasons.length, `${code} carried no reason to print`).toBeGreaterThan(0);
    }
  });

  it('when the module declares its policy lists, should carry the ten triggers and two exemptions', async () => {
    // given: the policy lists every arm above is keyed to
    // when:  the module is read
    // then:  the counts and the exemptions are exactly what the gate was measured against
    const mod = await loadModule();

    expect(mod.FULL_FALLBACK_TRIGGERS.length, 'a trigger was added or dropped').toBe(10);
    expect([...mod.FULL_FALLBACK_EXEMPT]).toEqual([
      mod.BASELINE_REL,
      mod.SKILL_QUALITY_BASELINE_REL
    ]);
    expect([...mod.FILE_SET_STATUSES]).toEqual(['A', 'D', 'R', 'C']);
    expect(mod.STANDARDS_GUARD_PATH).toBe('tests/unit/standards/');
    expect(mod.LINT_GUARD_PATH).toBe('tests/unit/lint/');
  });
});
