// tests/unit/skills/frontend-acl-guidance.test.ts
//
// The ACL guidance is prose, so nothing compiles it and nothing notices when a
// later edit drops a rule or softens the DTO → ViewModel contract. This file
// reads the REAL reference files from disk and pins the markers the PRD
// requires (AC-P5-1..4):
//
//   1. The five external-boundary rules are present in the RD ACL reference.
//   2. The original three DTO → ViewModel rules are still there verbatim.
//   3. The anti-patterns are named explicitly.
//   4. The peaks-code frontend-only reference cross-links the ACL file.
//
// The text is read from disk, never copied into the test: a copy would guard the
// copy instead of the shipped documentation.
//
// Omitting the `a11y` dimension: this guard has no human-visible surface of its
// own beyond the assertions it makes.

import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';

declareDimensions(
  'tests/unit/skills/frontend-acl-guidance.test.ts',
  ['render', 'behavior', 'integration'],
  [{ dim: 'a11y', reason: 'no user-facing surface beyond the assertion messages' }]
);

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const ACL_REFERENCE = join(
  REPO_ROOT,
  'skills',
  'bee',
  'peaks-rd',
  'references',
  'frontend-acl-mapper.md'
);
const FRONTEND_ONLY_REFERENCE = join(
  REPO_ROOT,
  'skills',
  'peaks-code',
  'references',
  'frontend-only-mode.md'
);

/** The five external-boundary markers the ACL section must carry. */
const FIVE_RULE_MARKERS = [
  'packages/contracts',
  'single source of truth',
  'generated client',
  'ACL adapter',
  'generated from the contract',
  'base URL'
] as const;

/** The anti-pattern markers the ACL section must name explicitly. */
const ANTI_PATTERN_MARKERS = [
  'Frontend bypasses the ACL',
  'raw upstream',
  'Hand-written DTOs',
  'mock file maintained separately'
] as const;

/** Text from the original three DTO → ViewModel rules that must survive. */
const PRESERVED_RULE_MARKERS = [
  'ACL — protect the frontend internals.',
  'DTO ↔ ViewModel mapping — external fields → internal fields.',
  'Mapper aggregation — one file per domain.',
  'All conversion logic for a domain lives in exactly one mapper file'
] as const;

function readReference(path: string): string {
  return readFileSync(path, 'utf8');
}

describe('Scenario: render — the ACL reference carries the five rules and the anti-patterns', () => {
  it('when the ACL reference is read, should contain every external-boundary rule marker', () => {
    // given: the shipped RD ACL reference
    // when: it is searched for the five rule markers
    // then: every marker is present, so no external-boundary rule was dropped
    const reference = readReference(ACL_REFERENCE);
    for (const marker of FIVE_RULE_MARKERS) {
      expect(reference).toContain(marker);
    }
  });

  it('when the ACL reference is read, should name every anti-pattern explicitly', () => {
    // given: the shipped RD ACL reference
    // when: its anti-pattern section is searched
    // then: each named anti-pattern is present
    const reference = readReference(ACL_REFERENCE);
    for (const marker of ANTI_PATTERN_MARKERS) {
      expect(reference).toContain(marker);
    }
  });
});

describe('Scenario: behavior — the original DTO → ViewModel contract survives verbatim', () => {
  it('when the ACL reference is read, should keep the three DTO → ViewModel rules', () => {
    // given: the shipped RD ACL reference
    // when: it is searched for the original rule markers
    // then: all three rules are still there, word for word
    const reference = readReference(ACL_REFERENCE);
    for (const marker of PRESERVED_RULE_MARKERS) {
      expect(reference).toContain(marker);
    }
  });
});

describe('Scenario: integration — the peaks-code reference links back to the ACL file', () => {
  it('when the frontend-only reference is read, should link to the ACL reference file', () => {
    // given: the shipped peaks-code frontend-only reference
    // when: it is searched for the cross-link
    // then: it names the ACL filename and its five-rule section
    const reference = readReference(FRONTEND_ONLY_REFERENCE);
    expect(reference).toContain('../../bee/peaks-rd/references/frontend-acl-mapper.md');
    expect(reference).toContain('Five ACL rules (shared contract)');
  });
});
