/**
 * tests/unit/scripts/test-changed-classify-a11y.test.ts
 *
 * THE REASONS ARE THE STDERR NARRATION THE HOOK PRINTS. A verdict that carries no reason, or a
 * reason that does not name the rule that fired, makes a 0-test green indistinguishable from a
 * suite that ran. Split out of `test-changed-classify.test.ts` when that file went over the
 * 500-line tests cap; the arms are moved verbatim, not rewritten.
 *
 * Dimensions: `render` is omitted (the classifier renders nothing — its verdict is an object),
 * `behavior` is omitted (the membership arms live in the entry file), and `integration` is
 * omitted (no fs/git fixture is driven here).
 */

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { loadModule } from './_test-changed-classify-helpers.js';

declareDimensions(
  'tests/unit/scripts/test-changed-classify-a11y.test.ts',
  ['a11y'],
  [
    { dim: 'render', reason: 'the classifier renders nothing — its verdict is an object' },
    { dim: 'behavior', reason: 'the pure-rule arms live in test-changed-classify.test.ts' },
    { dim: 'integration', reason: 'no fs/git fixture is driven here; the rules are pure' }
  ]
);

// ---------------------------------------------------------------------------
// a11y — the reasons are the stderr narration the hook prints
// ---------------------------------------------------------------------------

describe('Scenario: a11y — every verdict carries the reason it will be printed with', () => {
  it('when the whole suite is chosen, should say so', async () => {
    // given: a diff the classifier declines to reason about
    // when:  its reasons are read
    // then:  they name the whole suite, so the hook's stderr explains the cost
    const mod = await loadModule();
    const plan = mod.classifyChanged([{ status: 'M', path: 'package.json' }]);

    expect(plan.reasons.length).toBeGreaterThan(0);
    expect(plan.reasons.join(' ')).toMatch(/whole suite/);
  });

  it('when a subset is chosen, should name the rule that selected each part', async () => {
    // given: a diff that reaches both the artifact rule and the file-set rule at once
    // when:  its reasons are read
    // then:  the artifact and the file-set change are each named, with the suites they reach
    const mod = await loadModule();
    const plan = mod.classifyChanged([
      { status: 'M', path: mod.BASELINE_REL },
      { status: 'A', path: 'src/services/distribution/added-runner.ts' }
    ]);
    const narrated = plan.reasons.join(' | ');

    expect(plan.reasons.length).toBeGreaterThan(1);
    expect(narrated).toContain(mod.BASELINE_REL);
    expect(narrated).toContain(mod.STANDARDS_GUARD_PATH);
    expect(narrated).toContain('file set changed');
  });

  it('when nothing maps, should say why the whole suite is the answer', async () => {
    // given: an unmapped diff — the §0 shape whose verdict the gate's operator will read
    // when:  its reasons are read
    // then:  the reason explains the fallback instead of printing an empty list
    const mod = await loadModule();
    const plan = mod.classifyChanged([{ status: 'A', path: '.changeset/config.json' }]);

    expect(plan.code).toBe('unmapped');
    expect(plan.reasons.join(' ')).toMatch(/whole suite/);
  });

  it('when the zero-test verdict is reached, should say the artifact was inert', async () => {
    // given: the only 0-test path — the runner prints this and exits 0
    // when:  its reasons are read
    // then:  it names the artifact, so a 0-test green is never mistaken for a suite that ran
    const mod = await loadModule();
    const plan = mod.classifyChanged([{ status: 'M', path: mod.BASELINE_REL }], {
      baselineContentMoved: false
    });

    expect(plan.reasons.join(' ')).toContain(mod.BASELINE_REL);
    expect(plan.reasons.join(' ')).toMatch(/0 test files/);
  });
});
