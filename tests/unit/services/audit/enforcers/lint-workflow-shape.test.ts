// tests/unit/services/audit/enforcers/lint-workflow-shape.test.ts
//
// Coverage for the workflow-shape enforcers: OpenSpec acceptance-bullet
// scanning (missing heading, missing bullets, next-heading slicing, non-dir
// and missing-proposal entries), spec-reference headings, and the
// peaks-doctor acknowledgement for request-artifact-writing skills.
//
// Dimensions covered: behavior, integration, render, a11y.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../../_setup/4dim-template.js';
import {
  lintOpenSpecAcceptanceBullets,
  lintOpenSpecSpecReference,
  lintPeaksDoctorAcknowledged
} from '../../../../../src/services/audit/enforcers/lint-workflow-shape.js';
import type { SkillFile } from '../../../../../src/services/audit/enforcers/lint-style.js';

declareDimensions('tests/unit/services/audit/enforcers/lint-workflow-shape.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-workflow-shape-'));
  roots.push(root);
  return root;
}

function writeChange(root: string, name: string, body: string): string {
  const dir = join(root, 'openspec', 'changes', name);
  mkdirSync(dir, { recursive: true });
  const proposal = join(dir, 'proposal.md');
  writeFileSync(proposal, body, 'utf8');
  return proposal;
}

function makeSkill(body: string, path = 'skills/peaks-rd/SKILL.md'): SkillFile {
  return {
    name: 'peaks-rd',
    path,
    body,
    lines: body.split(/\r?\n/)
  };
}

describe('integration — openspec changes directory scanning', () => {
  it('when the openspec changes directory is absent, should return no hits from either enforcer', () => {
    // given: a project with no openspec/changes directory
    // when: both openspec enforcers run
    // then: both return empty arrays
    const root = makeRoot();

    expect(lintOpenSpecAcceptanceBullets(root)).toEqual([]);
    expect(lintOpenSpecSpecReference(root)).toEqual([]);
  });

  it('when entries are files or directories without proposal.md, should skip them', () => {
    // given: an empty changes root, a stray file, and a change dir with no proposal
    // when: the openspec enforcers run
    // then: both return no hits
    const root = makeRoot();
    const changesDir = join(root, 'openspec', 'changes');
    mkdirSync(changesDir, { recursive: true });
    writeFileSync(join(changesDir, 'notes.txt'), 'not a change\n', 'utf8');
    mkdirSync(join(changesDir, 'empty-change'), { recursive: true });

    expect(lintOpenSpecAcceptanceBullets(root)).toEqual([]);
    expect(lintOpenSpecSpecReference(root)).toEqual([]);
  });

  it('when proposals have canonical headings and bullets, should pass both enforcers', () => {
    // given: a proposal with an Acceptance Criteria bullet and canonical Spec reference
    // when: both openspec enforcers run
    // then: both report no hits
    const root = makeRoot();
    writeChange(
      root,
      'good-change',
      [
        '# Proposal',
        '',
        '## Acceptance Criteria',
        '- the feature works',
        '',
        '## Spec reference (canonical)',
        'links/spec.md'
      ].join('\n')
    );

    expect(lintOpenSpecAcceptanceBullets(root)).toEqual([]);
    expect(lintOpenSpecSpecReference(root)).toEqual([]);
  });
});

describe('behavior — acceptance bullets enforcer', () => {
  it('when the Acceptance Criteria heading is missing, should report the missing heading hit', () => {
    // given: a proposal with no Acceptance Criteria heading
    // when: lintOpenSpecAcceptanceBullets runs
    // then: exactly one hit names the missing heading
    const root = makeRoot();
    const proposal = writeChange(root, 'no-heading', '# Proposal\n\n- not a criteria bullet\n');

    expect(lintOpenSpecAcceptanceBullets(root)).toEqual([
      {
        catalogId: 'rl-openspec-proposal-has-acceptance-bullets-001',
        rule: 'openspec proposal has non-empty Acceptance Criteria bullets',
        file: proposal,
        line: 1,
        matchedText: '(missing ## Acceptance Criteria heading)'
      }
    ]);
  });

  it('when the Acceptance Criteria section has no bullet before the next heading, should report the missing-bullet hit', () => {
    // given: a proposal whose bullet appears only after the next H2 heading
    // when: lintOpenSpecAcceptanceBullets runs
    // then: the section slice is empty of bullets and one hit is returned
    const root = makeRoot();
    const proposal = writeChange(
      root,
      'empty-section',
      [
        '# Proposal',
        '',
        '## Acceptance Criteria',
        'prose only',
        '',
        '## Notes',
        '- a bullet outside the acceptance section'
      ].join('\n')
    );

    expect(lintOpenSpecAcceptanceBullets(root)).toEqual([
      {
        catalogId: 'rl-openspec-proposal-has-acceptance-bullets-001',
        rule: 'openspec proposal has non-empty Acceptance Criteria bullets',
        file: proposal,
        line: 1,
        matchedText: '(no `- ` bullet under ## Acceptance Criteria)'
      }
    ]);
  });

  it('when the Acceptance Criteria heading is last with no bullet tail, should report the missing bullet', () => {
    // given: a proposal ending directly after the Acceptance Criteria heading
    // when: lintOpenSpecAcceptanceBullets runs
    // then: the unfenced tail has no bullet and one hit is returned
    const root = makeRoot();
    const proposal = writeChange(root, 'tail-section', '# Proposal\n## Acceptance Criteria\n');

    expect(lintOpenSpecAcceptanceBullets(root)).toEqual([
      {
        catalogId: 'rl-openspec-proposal-has-acceptance-bullets-001',
        rule: 'openspec proposal has non-empty Acceptance Criteria bullets',
        file: proposal,
        line: 1,
        matchedText: '(no `- ` bullet under ## Acceptance Criteria)'
      }
    ]);
  });

  it('when the heading is lowercase and the bullet ends the file, should accept it', () => {
    // given: a lowercase acceptance heading followed by an indented bullet with no next heading
    // when: lintOpenSpecAcceptanceBullets runs
    // then: the case-insensitive heading and bullet pass
    const root = makeRoot();
    writeChange(root, 'lower-heading', '# Proposal\n## acceptance criteria   \n  - indented ok\n');

    expect(lintOpenSpecAcceptanceBullets(root)).toEqual([]);
  });

  it('when a proposal has a bullet immediately under the heading and a later section, should accept it', () => {
    // given: a proposal whose acceptance bullet precedes the next H2 heading
    // when: lintOpenSpecAcceptanceBullets runs
    // then: the sliced block still contains the bullet and passes
    const root = makeRoot();
    writeChange(
      root,
      'sliced-block',
      '## Acceptance Criteria\n- first\n\n## Other\nno bullet here\n'
    );

    expect(lintOpenSpecAcceptanceBullets(root)).toEqual([]);
  });
});

describe('behavior — spec reference enforcer', () => {
  it('when the canonical Spec reference heading is absent, should report one hit', () => {
    // given: a proposal mentioning the heading only inside prose
    // when: lintOpenSpecSpecReference runs
    // then: one hit names the missing canonical heading
    const root = makeRoot();
    const proposal = writeChange(
      root,
      'missing-spec',
      '# Proposal\n\nThe text ## Spec reference is not a heading.\n'
    );

    expect(lintOpenSpecSpecReference(root)).toEqual([
      {
        catalogId: 'rl-openspec-proposal-has-spec-changes-001',
        rule: 'openspec proposal has Spec reference (canonical) link',
        file: proposal,
        line: 1,
        matchedText: '(missing ## Spec reference (canonical) heading)'
      }
    ]);
  });

  it('when the heading is bare or canonical in any case, should accept both spellings', () => {
    // given: two proposals using the bare and canonical headings in mixed case
    // when: lintOpenSpecSpecReference runs
    // then: both pass without hits
    const root = makeRoot();
    writeChange(root, 'bare', '# P\n## spec reference\n');
    writeChange(root, 'canonical', '# P\n## Spec Reference (Canonical)   \n');

    expect(lintOpenSpecSpecReference(root)).toEqual([]);
  });
});

describe('behavior — peaks-doctor acknowledgement enforcer', () => {
  it('when the skill body never writes a request artifact, should return no hits', () => {
    // given: a skill body with no peaks request verb
    // when: lintPeaksDoctorAcknowledged runs
    // then: it returns an empty array even without a doctor mention
    expect(lintPeaksDoctorAcknowledged(makeSkill('# Skill\nplain instructions\n'))).toEqual([]);
  });

  it('when the skill does not use an init, show or transition verb, should not require a doctor mention', () => {
    // given: a skill body mentioning peaks request status only
    // when: lintPeaksDoctorAcknowledged runs
    // then: it does not fire the enforcer
    expect(
      lintPeaksDoctorAcknowledged(makeSkill('# Skill\nrun peaks request status --json\n'))
    ).toEqual([]);
  });

  it('when a request-writing skill omits any doctor mention, should report one hit per verb', () => {
    // given: three skill bodies using init, show and transition without peaks doctor
    // when: lintPeaksDoctorAcknowledged runs on each
    // then: each returns the same missing-acknowledgement hit
    for (const verb of ['init', 'show', 'transition']) {
      const skill = makeSkill(`# Skill\nRun peaks   request   ${verb} --apply\n`);
      const hits = lintPeaksDoctorAcknowledged(skill);

      expect(hits).toEqual([
        {
          catalogId: 'rl-peaks-doctor-skill-acknowledged-001',
          rule: 'skill that writes a request artifact acknowledges peaks doctor',
          file: skill.path,
          line: 1,
          matchedText: '(no peaks doctor / peaks-doctor mention in skill body)'
        }
      ]);
    }
  });

  it('when a request-writing skill mentions peaks doctor in any spelling, should return no hits', () => {
    // given: request-writing bodies mentioning peaks-doctor and PEAKS DOCTOR
    // when: lintPeaksDoctorAcknowledged runs
    // then: both acknowledged spellings pass
    const variants = [
      'peaks request init\nrun peaks-doctor before starting',
      'peaks request show\nalways run PEAKS DOCTOR first'
    ];
    for (const body of variants) {
      expect(lintPeaksDoctorAcknowledged(makeSkill(body))).toEqual([]);
    }
  });
});

describe('render — lint hit shape', () => {
  it('when each enforcer reports a hit, should expose the five LintHit fields', () => {
    // given: a root triggering both openspec enforcers and a request-writing skill
    // when: all three enforcers run
    // then: every hit has exactly catalogId, rule, file, line and matchedText
    const root = makeRoot();
    writeChange(root, 'empty', '# Proposal\n');
    const hits = [
      ...lintOpenSpecAcceptanceBullets(root),
      ...lintOpenSpecSpecReference(root),
      ...lintPeaksDoctorAcknowledged(makeSkill('peaks request init\n'))
    ];

    expect(hits).toHaveLength(3);
    for (const hit of hits) {
      expect(Object.keys(hit).sort()).toEqual(['catalogId', 'file', 'line', 'matchedText', 'rule']);
      expect(hit.line).toBe(1);
    }
  });
});

describe('a11y — human-readable finding text', () => {
  it('when a request-writing skill fails, should explain the missing doctor acknowledgement', () => {
    // given: a request-writing skill without a doctor mention
    // when: the enforcer reports
    // then: the rule and matched text explain the missing acknowledgement in plain words
    const hits = lintPeaksDoctorAcknowledged(makeSkill('peaks request transition --confirm\n'));

    expect(hits[0]?.rule).toBe('skill that writes a request artifact acknowledges peaks doctor');
    expect(hits[0]?.matchedText).toContain('peaks doctor');
    expect(hits[0]?.matchedText).toContain('skill body');
  });
});
