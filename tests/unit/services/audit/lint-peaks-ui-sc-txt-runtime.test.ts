// tests/unit/services/audit/lint-peaks-ui-sc-txt-runtime.test.ts
//
// Runtime-contract markers for the peaks-ui / peaks-txt / peaks-perf-audit
// skills. Each enforcer scopes to one skill, reads the provided lines or falls
// back to splitting the body, and reports the exact missing markers.
//
// Dimensions covered: behavior, render.
// Omitted: integration (pure function over an in-memory SkillFile) and a11y
// (returns structured LintHit records, no terminal or exit-code surface).

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  lintPeaksPerfAuditScope,
  lintPeaksTxtUpstream,
  lintPeaksUiInvolvement,
  lintPeaksUiSuperpowersChain
} from '../../../../src/services/audit/enforcers/lint-peaks-ui-sc-txt-runtime.js';
import type { SkillFile } from '../../../../src/services/audit/enforcers/lint-style.js';

declareDimensions(
  'tests/unit/services/audit/lint-peaks-ui-sc-txt-runtime.test.ts',
  ['behavior', 'render'],
  [
    { dim: 'integration', reason: 'pure function over an in-memory SkillFile; no fs or env' },
    { dim: 'a11y', reason: 'returns structured LintHit data with no terminal or exit-code surface' }
  ]
);

function skill(name: string, body: string, lines: readonly string[] = []): SkillFile {
  return { name, path: `skills/${name}/SKILL.md`, body, lines };
}

describe('behavior — skill scoping and marker detection', () => {
  it('when another skill name is passed, should return no hits from every enforcer', () => {
    // given: a SkillFile whose name is none of the three targeted skills
    // when: all four enforcers run against it
    // then: every enforcer short-circuits to an empty hit list
    const other = skill(
      'peaks-other',
      'MUST NOT follow the superpowers chain. superpowers skills remain available as reference material. identify ui involvement. inspect upstream skill content before applying any method. memory block embedding rule. MUST NOT invoke this skill for non-perf slices.'
    );

    expect(lintPeaksUiSuperpowersChain(other)).toEqual([]);
    expect(lintPeaksUiInvolvement(other)).toEqual([]);
    expect(lintPeaksTxtUpstream(other)).toEqual([]);
    expect(lintPeaksPerfAuditScope(other)).toEqual([]);
  });

  it('when peaks-ui lines carry both superpowers markers in mixed case, should pass', () => {
    // given: a peaks-ui skill whose lines satisfy both case-insensitive markers
    // when: lintPeaksUiSuperpowersChain runs
    // then: no hit is reported
    const file = skill('peaks-ui', 'ignored body', [
      'must not follow the superpowers chain for this task',
      'superpowers skills remain available as reference material'
    ]);

    expect(lintPeaksUiSuperpowersChain(file)).toEqual([]);
  });

  it('when peaks-ui lines are empty, should split the CRLF body for the superpowers contract', () => {
    // given: a peaks-ui skill with empty lines and a CRLF body holding both markers
    // when: lintPeaksUiSuperpowersChain runs
    // then: the body fallback finds both markers and passes
    const body = [
      'Intro line',
      'MUST NOT follow the superpowers chain.',
      'superpowers skills remain available as reference material.'
    ].join('\r\n');
    const file = skill('peaks-ui', body, []);

    expect(lintPeaksUiSuperpowersChain(file)).toEqual([]);
  });

  it('when peaks-ui lacks only the superpowers refusal, should name that marker', () => {
    // given: a peaks-ui skill with only the reference-material marker
    // when: lintPeaksUiSuperpowersChain runs
    // then: one hit lists the missing refusal marker
    const file = skill('peaks-ui', '', [
      'superpowers skills remain available as reference material'
    ]);

    expect(lintPeaksUiSuperpowersChain(file)).toEqual([
      {
        catalogId: 'rl-peaks-ui-superpowers-chain-001',
        rule: 'peaks-ui SKILL.md must declare the superpowers chain refusal + reference-material contract',
        file: 'skills/peaks-ui/SKILL.md',
        line: 1,
        matchedText: 'missing markers: MUST NOT follow the superpowers chain'
      }
    ]);
  });

  it('when peaks-ui lacks only the reference-material marker, should name that marker', () => {
    // given: a peaks-ui skill with only the superpowers refusal marker
    // when: lintPeaksUiSuperpowersChain runs
    // then: one hit lists the missing reference-material marker
    const file = skill('peaks-ui', '', ['MUST NOT follow the superpowers chain']);

    expect(lintPeaksUiSuperpowersChain(file)[0]?.matchedText).toBe(
      'missing markers: superpowers skills remain available as reference material'
    );
  });

  it('when peaks-ui lacks both superpowers markers, should list both in order', () => {
    // given: a peaks-ui skill whose lines contain neither marker
    // when: lintPeaksUiSuperpowersChain runs
    // then: the hit lists the refusal followed by the reference-material marker
    const file = skill('peaks-ui', 'plain body', ['nothing relevant here']);

    expect(lintPeaksUiSuperpowersChain(file)[0]?.matchedText).toBe(
      'missing markers: MUST NOT follow the superpowers chain, superpowers skills remain available as reference material'
    );
  });

  it('when peaks-ui has the involvement marker, should pass from lines or body fallback', () => {
    // given: a peaks-ui skill with the identification marker in lines and in body
    // when: lintPeaksUiInvolvement runs for both
    // then: neither reports a hit
    expect(
      lintPeaksUiInvolvement(
        skill('peaks-ui', 'ignored', ['Identify UI involvement before UI work'])
      )
    ).toEqual([]);
    expect(
      lintPeaksUiInvolvement(skill('peaks-ui', 'Please identify ui involvement early.', []))
    ).toEqual([]);
  });

  it('when peaks-ui lacks the involvement marker, should emit the exact missing-marker hit', () => {
    // given: a peaks-ui skill without the UI-involvement identification block
    // when: lintPeaksUiInvolvement runs
    // then: the hit names the missing marker
    const file = skill('peaks-ui', 'ui guidance only', ['ui guidance only']);

    expect(lintPeaksUiInvolvement(file)).toEqual([
      {
        catalogId: 'rl-peaks-ui-involvement-001',
        rule: 'peaks-ui SKILL.md must declare the UI-involvement identification block',
        file: 'skills/peaks-ui/SKILL.md',
        line: 1,
        matchedText: 'missing "identify ui involvement" marker'
      }
    ]);
  });
});

describe('render — exact lint hit shapes for txt and perf-audit', () => {
  it('when peaks-txt lines carry both markers, should pass', () => {
    // given: a peaks-txt skill with both upstream-inspection and memory-block markers
    // when: lintPeaksTxtUpstream runs
    // then: no hit is emitted
    const file = skill('peaks-txt', '', [
      'inspect upstream skill content before applying any method',
      'memory block embedding rule applies to capsules'
    ]);

    expect(lintPeaksTxtUpstream(file)).toEqual([]);
  });

  it('when peaks-txt lines are empty, should split the CRLF body and pass on both markers', () => {
    // given: a peaks-txt skill with empty lines and a CRLF body holding both markers
    // when: lintPeaksTxtUpstream runs
    // then: the body fallback finds both markers
    const body = [
      'inspect upstream skill content before applying any method',
      'memory block embedding rule'
    ].join('\r\n');

    expect(lintPeaksTxtUpstream(skill('peaks-txt', body, []))).toEqual([]);
  });

  it('when peaks-txt lacks only the upstream-inspection marker, should name it first', () => {
    // given: a peaks-txt skill with only the memory-block marker
    // when: lintPeaksTxtUpstream runs
    // then: the hit lists only the missing upstream marker
    const file = skill('peaks-txt', '', ['memory block embedding rule']);

    expect(lintPeaksTxtUpstream(file)[0]?.matchedText).toBe(
      'missing markers: inspect upstream skill content before applying any method'
    );
  });

  it('when peaks-txt lacks only the memory-block marker, should name it second', () => {
    // given: a peaks-txt skill with only the upstream-inspection marker
    // when: lintPeaksTxtUpstream runs
    // then: the hit lists only the missing memory-block marker
    const file = skill('peaks-txt', 'inspect upstream skill content before applying any method');

    expect(lintPeaksTxtUpstream(file)[0]?.matchedText).toBe(
      'missing markers: memory block embedding rule'
    );
  });

  it('when peaks-txt lacks both markers, should emit the exact contract hit', () => {
    // given: a peaks-txt skill whose lines carry neither marker
    // when: lintPeaksTxtUpstream runs
    // then: the hit lists both markers in declaration order
    const file = skill('peaks-txt', 'plain text', ['plain text']);

    expect(lintPeaksTxtUpstream(file)).toEqual([
      {
        catalogId: 'rl-peaks-txt-upstream-001',
        rule: 'peaks-txt SKILL.md must declare the upstream-inspection + memory-block contract',
        file: 'skills/peaks-txt/SKILL.md',
        line: 1,
        matchedText:
          'missing markers: inspect upstream skill content before applying any method, memory block embedding rule'
      }
    ]);
  });

  it('when peaks-perf-audit declares the non-perf clause, should pass from lines or body', () => {
    // given: a peaks-perf-audit skill with the clause on one line and via body fallback
    // when: lintPeaksPerfAuditScope runs for both
    // then: neither reports a hit
    expect(
      lintPeaksPerfAuditScope(
        skill('peaks-perf-audit', '', ['MUST NOT invoke this skill for non-perf slices'])
      )
    ).toEqual([]);
    expect(
      lintPeaksPerfAuditScope(
        skill('peaks-perf-audit', 'must not invoke this skill for NON-PERF slices', [])
      )
    ).toEqual([]);
  });

  it('when peaks-perf-audit lacks the non-perf clause, should emit the exact scope hit', () => {
    // given: a peaks-perf-audit skill that mentions the skill without the non-perf clause
    // when: lintPeaksPerfAuditScope runs
    // then: the hit names the missing clause and its catalog id
    const file = skill('peaks-perf-audit', 'MUST NOT invoke this skill for unrelated slices', [
      'MUST NOT invoke this skill for unrelated slices'
    ]);

    expect(lintPeaksPerfAuditScope(file)).toEqual([
      {
        catalogId: 'rl-peaks-perf-audit-scope-001',
        rule: 'peaks-perf-audit SKILL.md must declare the non-perf MUST NOT invoke clause',
        file: 'skills/peaks-perf-audit/SKILL.md',
        line: 1,
        matchedText: 'missing "MUST NOT invoke this skill for non-perf slices" marker'
      }
    ]);
  });
});
