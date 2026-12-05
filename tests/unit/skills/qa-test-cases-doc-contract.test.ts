// tests/unit/skills/qa-test-cases-doc-contract.test.ts
//
// F19: the QA and RD role documents must state the test-cases file's canonical
// shape — a top-level `## Test cases` heading plus at least one `test(` or
// `it(` call — because that is exactly what `rd:qa-handoff` reads. A file
// authored from the documented shape must pass the real prerequisite checks;
// the matcher itself is NOT changed (R10 keeps both idioms equal).
//
// Dimensions covered:
//   - render:      the documented markers are present in each carrier
//   - behavior:    a minimal documented file passes TEST_CASES / UNIT_TESTS
//   - a11y:        OMITTED — no human-facing CLI surface in this guard
//   - integration: the real prerequisite predicates are the oracle

import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { TEST_CASES, UNIT_TESTS } from '../../../src/services/artifacts/prerequisite-fragments.js';
import { prerequisiteBodyViolations } from '../../../src/services/artifacts/prerequisite-checks.js';

declareDimensions(
  'tests/unit/skills/qa-test-cases-doc-contract.test.ts',
  ['render', 'behavior', 'integration'],
  [{ dim: 'a11y', reason: 'the guard reads doc files; it prints nothing of its own' }]
);

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

const CARRIERS = [
  'skills/bee/peaks-qa/SKILL.md',
  'skills/bee/peaks-qa/references/test-case-generation.md',
  'skills/bee/peaks-qa/references/qa-runbook.md',
  'skills/bee/peaks-rd/references/rd-sub-agent-dispatch.md'
] as const;

function read(relative: string): string {
  return readFileSync(join(REPO_ROOT, relative), 'utf8');
}

describe('render — every carrier states the canonical markers', () => {
  it('when each role document is read, should name the heading and both idioms', () => {
    // given: the four docs the QA/RD roles follow
    // when: each is searched for the canonical shape
    // then: the heading and at least one of the two idioms appear in each
    for (const relative of CARRIERS) {
      const body = read(relative);
      expect(body, relative).toContain('## Test cases');
      expect(body, relative).toMatch(/\btest\(|\bit\(/);
    }
  });
});

describe('behavior — a minimal documented file passes the real gate', () => {
  it('when a file uses the documented shape, should satisfy TEST_CASES and UNIT_TESTS', () => {
    // given: the smallest file the docs describe
    // when: the real prerequisite predicates read it
    // then: neither row reports a missing marker
    const body = "## Test cases\n\nit('when x, should y', () => {});\n";

    const testCasesViolations = prerequisiteBodyViolations(TEST_CASES, body);
    const unitTestsViolations = prerequisiteBodyViolations(UNIT_TESTS, body);

    expect(testCasesViolations).toEqual([]);
    expect(unitTestsViolations).toEqual([]);
  });

  it('when the file omits the heading, should still be refused — the matcher was not loosened', () => {
    // given: code with the idiomatic call but no section heading
    // when: the real predicate reads it
    // then: the heading is still required
    const body = "it('when x, should y', () => {});\n";

    const violations = prerequisiteBodyViolations(TEST_CASES, body);

    expect(violations.join('\n')).toContain('## Test cases');
  });
});

describe('integration — both idioms remain accepted', () => {
  it('when only test( is used, should pass; when only it( is used, should pass', () => {
    // given: one file per idiom, both with the heading
    // when: the real predicate reads each
    // then: neither idiom is preferred
    const withTest = "## Test cases\n\ntest('x', () => {});\n";
    const withIt = "## Test cases\n\nit('x', () => {});\n";

    const testViolations = prerequisiteBodyViolations(UNIT_TESTS, withTest);
    const itViolations = prerequisiteBodyViolations(UNIT_TESTS, withIt);

    expect(testViolations).toEqual([]);
    expect(itViolations).toEqual([]);
  });
});
