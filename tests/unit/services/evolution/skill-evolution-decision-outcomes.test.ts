// tests/unit/services/evolution/skill-evolution-decision-outcomes.test.ts
//
// Outcome-pair and attachment validation for a skill-evolution decision
// record: baseline/candidate scores and verdicts, kept-only rules, evidence,
// frozen assets, target skill directory containment and changed paths.
//
// Dimensions covered: behavior, integration, a11y (error messages).
// Omitted: render — returns a caseId or null plus error strings, no rendered
// output.

import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  cleanupFixtures,
  FROZEN_HASH,
  makeFixture,
  recordWith,
  runValidation
} from './_skill-evolution-decision-fixture.js';

declareDimensions(
  'tests/unit/services/evolution/skill-evolution-decision-outcomes.test.ts',
  ['behavior', 'integration', 'a11y'],
  [{ dim: 'render', reason: 'returns a caseId or null with error strings, no rendered output' }]
);

afterEach(cleanupFixtures);

describe('behavior — baseline and candidate outcome pair', () => {
  it('when baseline is not an object, should report the baseline object error', () => {
    // given: a record whose baseline is a string
    // when: the decision record is validated
    // then: the baseline must-be-object error is reported
    const fixture = makeFixture();
    const { errors } = runValidation(recordWith({ baseline: 'nope' }), fixture);

    expect(errors).toContain('decisions/dec-001.json: baseline must be an object');
  });

  it('when baseline fields are invalid, should report score, verdict and evidence errors', () => {
    // given: baselines with non-finite scores, wrong verdict and missing evidence
    // when: each is validated
    // then: the corresponding baseline errors are reported
    const fixture = makeFixture();
    for (const score of ['88', Number.NaN, Number.POSITIVE_INFINITY]) {
      const { errors } = runValidation(
        recordWith({ baseline: { score, verdict: 'pass', evidence: 'evidence/missing.md' } }),
        fixture
      );
      expect(errors).toContain('decisions/dec-001.json: baseline.score must be a finite number');
      expect(errors).toContain('decisions/dec-001.json: baseline.verdict must be "fail"');
      expect(errors).toContain(
        'decisions/dec-001.json: baseline.evidence does not exist: evidence/missing.md'
      );
    }
  });

  it('when candidate is not an object, should report the candidate object error', () => {
    // given: a kept record whose candidate is null
    // when: the decision record is validated
    // then: the candidate must-be-object error is reported without kept checks
    const fixture = makeFixture();
    const { errors } = runValidation(recordWith({ candidate: null }), fixture);

    expect(errors).toEqual(['decisions/dec-001.json: candidate must be an object']);
  });

  it('when candidate fields and hardFindings are invalid, should report each error', () => {
    // given: candidates with bad score, verdict, evidence and hardFindings shapes
    // when: each is validated
    // then: the matching candidate errors are reported
    const fixture = makeFixture();
    const base = { score: 95, verdict: 'pass', evidence: 'evidence/cand.md' };
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ ...base, score: '95' }, 'decisions/dec-001.json: candidate.score must be a finite number'],
      [
        { ...base, score: Number.NaN },
        'decisions/dec-001.json: candidate.score must be a finite number'
      ],
      [{ ...base, verdict: 'fail' }, 'decisions/dec-001.json: candidate.verdict must be "pass"'],
      [
        { ...base, evidence: 'evidence/none.md' },
        'decisions/dec-001.json: candidate.evidence does not exist: evidence/none.md'
      ],
      [
        { ...base, hardFindings: 'oops' },
        'decisions/dec-001.json: candidate.hardFindings must be an array of strings'
      ],
      [
        { ...base, hardFindings: ['ok', 1] },
        'decisions/dec-001.json: candidate.hardFindings must be an array of strings'
      ]
    ];
    for (const [candidate, expected] of cases) {
      const { errors } = runValidation(recordWith({ candidate }), fixture);
      expect(errors).toContain(expected);
    }
  });

  it('when outcome is invalid, should report the kept-or-reverted error', () => {
    // given: outcomes that are missing, empty and unknown
    // when: each record is validated
    // then: the outcome error is reported each time
    const fixture = makeFixture();
    for (const outcome of [undefined, '', 'maybe', 5]) {
      const { errors } = runValidation(recordWith({ outcome }), fixture);
      expect(errors).toContain('decisions/dec-001.json: outcome must be "kept" or "reverted"');
    }
  });

  it('when a kept decision breaks hardFindings or score rules, should report both violations', () => {
    // given: kept records with non-empty hardFindings and scores at or below minScore
    // when: each is validated
    // then: the kept-specific errors are reported
    const fixture = makeFixture();
    const withFinding = runValidation(
      recordWith({
        candidate: {
          score: 95,
          verdict: 'pass',
          evidence: 'evidence/cand.md',
          hardFindings: ['leftover']
        }
      }),
      fixture
    );
    expect(withFinding.errors).toContain(
      'decisions/dec-001.json: candidate.hardFindings must be empty for a kept decision'
    );

    for (const score of [92, 50]) {
      const low = runValidation(
        recordWith({
          candidate: { score, verdict: 'pass', evidence: 'evidence/cand.md', hardFindings: [] }
        }),
        fixture
      );
      expect(low.errors).toContain(
        'decisions/dec-001.json: candidate.score must be strictly greater than 92'
      );
    }

    const weirdScore = runValidation(
      recordWith({
        candidate: {
          score: Number.NaN,
          verdict: 'pass',
          evidence: 'evidence/cand.md',
          hardFindings: []
        }
      }),
      fixture
    );
    expect(weirdScore.errors).toContain(
      'decisions/dec-001.json: candidate.score must be a finite number'
    );
    expect(weirdScore.errors.some((error) => error.includes('strictly greater than'))).toBe(false);
  });
});

describe('behavior — attachments and changed paths', () => {
  it('when targetSkillDir is missing or invalid, should report path errors', () => {
    // given: targetSkillDir values that are empty, missing, a file, absolute and escaping
    // when: each record is validated
    // then: each targetSkillDir error is reported
    const fixture = makeFixture();
    const expectations: Array<[unknown, string]> = [
      [undefined, 'targetSkillDir must be a non-empty path string'],
      ['', 'targetSkillDir must be a non-empty path string'],
      ['skills/missing', 'targetSkillDir does not exist: skills/missing'],
      ['evidence/list.md', 'targetSkillDir must be a directory: evidence/list.md'],
      ['../outside', 'targetSkillDir escapes the project root: ../outside'],
      [
        join(fixture.root, 'skills'),
        `targetSkillDir must be relative to the project root: ${join(fixture.root, 'skills')}`
      ]
    ];
    for (const [targetSkillDir, expected] of expectations) {
      const { errors } = runValidation(recordWith({ targetSkillDir }), fixture);
      expect(errors.some((error) => error.includes(expected))).toBe(true);
    }
  });

  it('when changedPaths violate containment or overlap frozen assets, should report both', () => {
    // given: changedPaths outside the target dir, overlapping a frozen asset, or malformed
    // when: each record is validated
    // then: the containment, overlap and path errors are reported
    const fixture = makeFixture();
    const outside = runValidation(recordWith({ changedPaths: ['evidence/list.md'] }), fixture);
    expect(outside.errors).toContain(
      'decisions/dec-001.json: changedPaths[0] must stay inside targetSkillDir (skills/demo): evidence/list.md'
    );

    const overlap = runValidation(recordWith({ changedPaths: ['skills/demo/frozen.md'] }), fixture);
    expect(overlap.errors).toContain(
      'decisions/dec-001.json: changedPaths[0] overlaps a frozen evaluator asset: skills/demo/frozen.md vs skills/demo/frozen.md'
    );

    const malformed = runValidation(
      recordWith({ changedPaths: [5, '', '../escape', 'skills/demo/SKILL.md'] }),
      fixture
    );
    expect(malformed.errors).toContain(
      'decisions/dec-001.json: changedPaths[0] must be a non-empty path string'
    );
    expect(malformed.errors).toContain(
      'decisions/dec-001.json: changedPaths[1] must be a non-empty path string'
    );
    expect(
      malformed.errors.some((error) => error.includes('changedPaths[2] escapes the project root'))
    ).toBe(true);

    const empty = runValidation(recordWith({ changedPaths: [] }), fixture);
    expect(empty.errors).toContain(
      'decisions/dec-001.json: changedPaths must be a non-empty array'
    );
  });

  it('when frozenAssets and evidence are malformed, should report attachment errors', () => {
    // given: empty evidence/frozen lists, duplicate frozen paths and a bad digest
    // when: each record is validated
    // then: the attachment errors are reported
    const fixture = makeFixture();
    const empty = runValidation(recordWith({ evidence: [], frozenAssets: [] }), fixture);
    expect(empty.errors).toContain(
      'decisions/dec-001.json: evidence must be a non-empty array of evidence paths'
    );
    expect(empty.errors).toContain(
      'decisions/dec-001.json: frozenAssets must be a non-empty array'
    );

    const badFrozen = runValidation(
      recordWith({
        frozenAssets: [
          'not-an-object',
          { path: 'skills/demo/frozen.md', sha256: 'ABC' },
          { path: 'skills/demo/frozen.md', sha256: FROZEN_HASH }
        ]
      }),
      fixture
    );
    expect(badFrozen.errors).toContain('decisions/dec-001.json: frozenAssets[0] must be an object');
    expect(badFrozen.errors).toContain(
      'decisions/dec-001.json: frozenAssets[1].sha256 must be a 64-character hex digest'
    );
    expect(badFrozen.errors.some((error) => error.includes('frozen asset hash mismatch'))).toBe(
      true
    );
    expect(
      badFrozen.errors.some((error) => error.includes('frozenAssets[2].path is duplicated'))
    ).toBe(true);

    const badEvidence = runValidation(
      recordWith({ evidence: ['evidence/list.md', 'evidence/none.md'] }),
      fixture
    );
    expect(
      badEvidence.errors.some((error) =>
        error.includes('decisions/dec-001.json: evidence[1] does not exist')
      )
    ).toBe(true);
  });
});

describe('a11y — combined error text names every broken field', () => {
  it('when many fields are broken, should list all human-readable errors together', () => {
    // given: a record with invalid header, candidates, baseline, outcome and paths
    // when: the decision record is validated
    // then: errors name each field with its file label and expected shape
    const fixture = makeFixture();
    const record = recordWith({
      schemaVersion: 9,
      candidates: 'none',
      baseline: { score: 88, verdict: 'pass', evidence: 'evidence/missing.md' },
      outcome: 'unknown-outcome',
      targetSkillDir: 'skills/missing'
    });
    const { result, errors } = runValidation(record, fixture);

    expect(result).toBe('case-001');
    expect(errors).toContain('decisions/dec-001.json: schemaVersion must be 1');
    expect(errors).toContain('decisions/dec-001.json: candidates must be a non-empty array');
    expect(errors).toContain('decisions/dec-001.json: baseline.verdict must be "fail"');
    expect(errors).toContain('decisions/dec-001.json: outcome must be "kept" or "reverted"');
    expect(errors.some((error) => error.includes('targetSkillDir does not exist'))).toBe(true);
    expect(errors.every((error) => error.startsWith('decisions/dec-001.json: '))).toBe(true);
  });
});
