// tests/unit/services/audit/lint-bee-runtime-contract.test.ts
//
// Runtime-contract markers for the peaks-rd / peaks-ui / peaks-sc / peaks-txt
// skills. Each enforcer scopes to one skill, reads the provided lines or falls
// back to splitting the body, and reports the exact missing markers.
//
// Dimensions covered: behavior, render.
// Omitted: integration (pure function over an in-memory SkillFile) and a11y
// (returns structured LintHit records, no terminal or exit-code surface).

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  lintRdRuntimeContract,
  lintScTransitionGates,
  lintTxtRuntimeContract,
  lintUiTransitionGates
} from '../../../../src/services/audit/enforcers/lint-bee-runtime-contract.js';
import type { SkillFile } from '../../../../src/services/audit/enforcers/lint-style.js';

declareDimensions(
  'tests/unit/services/audit/lint-bee-runtime-contract.test.ts',
  ['behavior', 'render'],
  [
    { dim: 'integration', reason: 'pure function over an in-memory SkillFile; no fs or env' },
    { dim: 'a11y', reason: 'returns structured LintHit data with no terminal or exit-code surface' }
  ]
);

function skill(name: string, body: string, lines: readonly string[] = []): SkillFile {
  return { name, path: `skills/${name}/SKILL.md`, body, lines };
}

const RD_BODY = [
  'Intro line',
  'Use OpenSpec when the change is ready.',
  'rd work creates a frontend application only on request.'
].join('\r\n');

const TXT_BODY = [
  'Transition verification gates apply before handoff.',
  'Memory block embedding rule applies to every capsule.'
].join('\n');

describe('behavior — skill scoping and marker detection', () => {
  it('when another skill name is passed, should return no hits from every enforcer', () => {
    // given: a SkillFile whose name is none of the four targeted skills
    // when: all four runtime-contract enforcers run against it
    // then: every enforcer short-circuits to an empty hit list
    const other = skill('peaks-other', RD_BODY, RD_BODY.split('\r\n'));

    expect(lintRdRuntimeContract(other)).toEqual([]);
    expect(lintUiTransitionGates(other)).toEqual([]);
    expect(lintScTransitionGates(other)).toEqual([]);
    expect(lintTxtRuntimeContract(other)).toEqual([]);
  });

  it('when peaks-rd lines carry both markers, should pass', () => {
    // given: an rd skill whose lines mention OpenSpec usage and frontend generation
    // when: lintRdRuntimeContract runs
    // then: no hit is reported
    const file = skill('peaks-rd', 'ignored body', RD_BODY.split('\r\n'));

    expect(lintRdRuntimeContract(file)).toEqual([]);
  });

  it('when peaks-rd lines are empty, should split the body and still pass on CRLF content', () => {
    // given: an rd skill with empty lines and a CRLF body containing both markers
    // when: lintRdRuntimeContract runs
    // then: the body fallback finds both markers and passes
    const file = skill('peaks-rd', RD_BODY, []);

    expect(lintRdRuntimeContract(file)).toEqual([]);
  });

  it('when peaks-rd lacks frontend generation, should name only that marker', () => {
    // given: an rd skill with OpenSpec usage but no frontend-generation line
    // when: lintRdRuntimeContract runs
    // then: one hit names the missing frontend marker
    const file = skill('peaks-rd', '', ['Use OpenSpec when the spec is ready']);

    const hits = lintRdRuntimeContract(file);
    expect(hits).toHaveLength(1);
    expect(hits[0]?.catalogId).toBe('rl-peaks-rd-runtime-contract-001');
    expect(hits[0]?.file).toBe('skills/peaks-rd/SKILL.md');
    expect(hits[0]?.line).toBe(1);
    expect(hits[0]?.matchedText).toBe('missing markers: Frontend project generation');
    expect(hits[0]?.rule).toContain('OpenSpec usage + Frontend project generation');
  });

  it('when peaks-rd lacks OpenSpec usage, should name only the OpenSpec marker', () => {
    // given: an rd skill with frontend generation but no OpenSpec line
    // when: lintRdRuntimeContract runs
    // then: one hit names the missing OpenSpec marker
    const file = skill('peaks-rd', 'rd work creates a frontend application');

    expect(lintRdRuntimeContract(file)).toEqual([
      {
        catalogId: 'rl-peaks-rd-runtime-contract-001',
        rule: 'peaks-rd SKILL.md must declare the runtime contract (OpenSpec usage + Frontend project generation)',
        file: 'skills/peaks-rd/SKILL.md',
        line: 1,
        matchedText: 'missing markers: OpenSpec usage'
      }
    ]);
  });

  it('when peaks-rd lacks both markers, should list both in order', () => {
    // given: an rd skill whose lines contain neither runtime marker
    // when: lintRdRuntimeContract runs
    // then: the hit lists OpenSpec usage followed by frontend generation
    const file = skill('peaks-rd', 'plain body', ['nothing relevant here']);

    expect(lintRdRuntimeContract(file)[0]?.matchedText).toBe(
      'missing markers: OpenSpec usage, Frontend project generation'
    );
  });
});

describe('render — exact lint hit shapes for ui, sc and txt', () => {
  it('when peaks-ui has the transition gates line in any case, should pass', () => {
    // given: a peak-ui skill whose body uses mixed case for the gates heading
    // when: lintUiTransitionGates runs
    // then: the case-insensitive marker matches and no hit is emitted
    const file = skill('peaks-ui', 'transition verification gates apply');

    expect(lintUiTransitionGates(file)).toEqual([]);
  });

  it('when peaks-ui lacks transition gates, should emit the missing heading hit', () => {
    // given: a peaks-ui skill without the transition verification gates marker
    // when: lintUiTransitionGates runs
    // then: the exact hit shape names the missing heading
    const file = skill('peaks-ui', 'ui guidance only', ['ui guidance only']);

    expect(lintUiTransitionGates(file)).toEqual([
      {
        catalogId: 'rl-peaks-ui-transition-gates-001',
        rule: 'peaks-ui SKILL.md must declare the Transition verification gates section',
        file: 'skills/peaks-ui/SKILL.md',
        line: 1,
        matchedText: 'missing "Transition verification gates" heading'
      }
    ]);
  });

  it('when peaks-sc has transition gates, should pass', () => {
    // given: a peaks-sc skill with the gates marker on its lines
    // when: lintScTransitionGates runs
    // then: no hit is emitted
    const file = skill('peaks-sc', '', ['Transition verification gates are mandatory']);

    expect(lintScTransitionGates(file)).toEqual([]);
  });

  it('when peaks-sc lacks transition gates, should emit the missing heading hit', () => {
    // given: a peaks-sc skill without the transition verification gates marker
    // when: lintScTransitionGates runs
    // then: the exact hit shape names the missing heading
    const file = skill('peaks-sc', 'sc guidance only');

    expect(lintScTransitionGates(file)).toEqual([
      {
        catalogId: 'rl-peaks-sc-transition-gates-001',
        rule: 'peaks-sc SKILL.md must declare the Transition verification gates section',
        file: 'skills/peaks-sc/SKILL.md',
        line: 1,
        matchedText: 'missing "Transition verification gates" heading'
      }
    ]);
  });

  it('when peaks-txt has both markers, should pass', () => {
    // given: a peaks-txt skill with both transition gates and memory block markers
    // when: lintTxtRuntimeContract runs
    // then: no hit is emitted
    const file = skill('peaks-txt', TXT_BODY);

    expect(lintTxtRuntimeContract(file)).toEqual([]);
  });

  it('when peaks-txt lacks only transition gates, should name that marker', () => {
    // given: a peaks-txt skill with only the memory block embedding rule
    // when: lintTxtRuntimeContract runs
    // then: one hit lists the missing transition gates marker
    const file = skill('peaks-txt', 'Memory block embedding rule', []);

    expect(lintTxtRuntimeContract(file)[0]?.matchedText).toBe(
      'missing markers: Transition verification gates'
    );
  });

  it('when peaks-txt lacks only memory block, should name that marker', () => {
    // given: a peaks-txt skill with only transition verification gates
    // when: lintTxtRuntimeContract runs
    // then: one hit lists the missing memory block marker
    const file = skill('peaks-txt', '', ['Transition verification gates']);

    expect(lintTxtRuntimeContract(file)[0]?.matchedText).toBe(
      'missing markers: Memory block embedding rule'
    );
  });

  it('when peaks-txt lacks both markers, should list both in order with the contract id', () => {
    // given: a peaks-txt skill whose lines carry neither marker
    // when: lintTxtRuntimeContract runs
    // then: the hit uses the txt catalog id and lists both missing markers
    const file = skill('peaks-txt', 'plain text', ['plain text']);

    expect(lintTxtRuntimeContract(file)).toEqual([
      {
        catalogId: 'rl-peaks-txt-runtime-contract-001',
        rule: 'peaks-txt SKILL.md must declare the runtime contract (Transition verification gates + Memory block embedding rule)',
        file: 'skills/peaks-txt/SKILL.md',
        line: 1,
        matchedText: 'missing markers: Transition verification gates, Memory block embedding rule'
      }
    ]);
  });
});
