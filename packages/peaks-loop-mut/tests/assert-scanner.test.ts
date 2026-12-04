// packages/peaks-loop-mut/tests/assert-scanner.test.ts
//
// The detector this file pins: a self-comparison repeats the same simple value
// on both sides of `toBe` / `toEqual` inside ONE assertion statement. The
// scanner used to take the nearest earlier `expect(<simple identifier>)` as the
// receiver, so a later `toBe(pid)` inherited an earlier `expect(pid)` and
// flagged the valid `expect(statusEnv.data.pid).toBe(pid)` as a self-comparison.
// These scenarios pin statement-scope receiver extraction, the `.not`
// inequality exemption, and the genuine boolean-literal hit the scanner keeps.

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { scanAssertions } from '../src/services/mut/assert-scanner.js';
import type { AssertionsReport, WeakPattern } from '../src/services/mut/types.js';

let project = '';

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), 'mut-assert-scanner-'));
});

afterEach(() => {
  rmSync(project, { recursive: true, force: true });
});

/** Write one fixture test file and scan it. */
async function scanSource(source: string): Promise<AssertionsReport> {
  const file = 'sample.test.ts';
  writeFileSync(join(project, file), source, 'utf8');
  return scanAssertions({ project, testFiles: [file] });
}

/** Source for one assertion that repeats `receiver` on both sides. */
function selfAssertion(receiver: string, matcher: 'toBe' | 'toEqual'): string {
  return `expect(${receiver}).${matcher}(${receiver});`;
}

/** How many examples one weak pattern found. */
function countOf(report: AssertionsReport, pattern: WeakPattern): number {
  return report.weakPatterns.find((entry) => entry.pattern === pattern)?.count ?? 0;
}

/** The self-comparison examples across both self patterns. */
function selfCount(report: AssertionsReport): number {
  return countOf(report, 'toBe-self') + countOf(report, 'toEqual-self');
}

describe('the assertion scanner reports self-comparisons at statement scope (behavior)', () => {
  it('when a property is compared with an earlier expect argument, should not report a self-comparison', async () => {
    // given: an earlier assertion on pid and a later comparison of statusEnv.data.pid with pid
    // when: the scanner reads the file
    // then: the later assertion is not reported as a self-comparison
    const report = await scanSource(
      [
        'const pid = 42;',
        'expect(pid).toBeGreaterThan(0);',
        'const statusEnv = { data: { pid } };',
        'expect(statusEnv.data.pid).toBe(pid);'
      ].join('\n')
    );

    expect(selfCount(report)).toBe(0);
  });

  it('when a matcher is negated with .not, should never report a self-comparison', async () => {
    // given: negated toBe and toEqual matchers after an earlier assertion on base
    // when: the scanner reads the file
    // then: neither negated matcher is reported as a self-comparison
    const report = await scanSource(
      [
        'const value = 1;',
        'const base = 2;',
        'expect(base).toBe(2);',
        'expect(value).not.toBe(base);',
        'expect(value).not.toEqual(base);'
      ].join('\n')
    );

    expect(selfCount(report)).toBe(0);
  });

  it('when receiver and argument are the same simple value, should report both self-comparison patterns', async () => {
    // given: one toBe assertion and one toEqual assertion that repeat the same value
    // when: the scanner reads the file
    // then: both are reported under their own patterns
    const report = await scanSource(
      ['const x = 1;', selfAssertion('x', 'toBe'), selfAssertion('x', 'toEqual')].join('\n')
    );

    expect(countOf(report, 'toBe-self')).toBe(1);
    expect(countOf(report, 'toEqual-self')).toBe(1);
  });

  it('when the literal true is compared with itself, should keep the genuine toBe-self hit', async () => {
    // given: a boolean-literal assertion that repeats true on both sides
    // when: the scanner reads the file
    // then: it is reported as a toBe-self weak assertion
    const report = await scanSource(`${selfAssertion('true', 'toBe')}\n`);

    expect(countOf(report, 'toBe-self')).toBe(1);
  });
});
