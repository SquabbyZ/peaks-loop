// tests/unit/services/audit/lint-prd-artifact-handoff.test.ts
//
// PRD artifact handoff enforcer: scope, lines-vs-body source selection,
// presence of each of the three required markers, missing-marker ordering,
// case and word-boundary matching, and the emitted hit payload.
//
// Dimensions covered: behavior, render, a11y.
// Omitted: integration — pure in-memory scan over a SkillFile; no fs,
// subprocess, network or env boundary.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { lintPrdArtifactHandoff } from '../../../../src/services/audit/enforcers/lint-prd-artifact-handoff.js';
import type { SkillFile } from '../../../../src/services/audit/enforcers/lint-style.js';

declareDimensions(
  'tests/unit/services/audit/lint-prd-artifact-handoff.test.ts',
  ['behavior', 'render', 'a11y'],
  [
    {
      dim: 'integration',
      reason: 'pure in-memory text scan over a SkillFile value; no IO or env boundary'
    }
  ]
);

const ALL_MARKERS = [
  '## Preserved behavior',
  '5.5 — write the immutable handoff',
  '## Transition verification gates'
].join('\n');

function makeSkill(body: string, overrides: Partial<SkillFile> = {}): SkillFile {
  return {
    name: overrides.name ?? 'peaks-prd',
    path: overrides.path ?? 'skills/peaks-prd/SKILL.md',
    body,
    lines: overrides.lines ?? body.split(/\r?\n/)
  };
}

function expectOneHit(skill: SkillFile, missingText: string): void {
  const hits = lintPrdArtifactHandoff(skill);
  expect(hits).toHaveLength(1);
  expect(hits[0]).toEqual({
    catalogId: 'rl-prd-artifact-handoff-001',
    rule: 'peaks-prd SKILL.md must declare the artifact handoff contract (Preserved behavior + step 5.5 + Transition verification gates)',
    file: skill.path,
    line: 1,
    matchedText: `missing markers: ${missingText}`
  });
}

describe('behavior — scope and complete contract', () => {
  it('when the skill is not peaks-prd, should return no hits', () => {
    // given: skills with the right and wrong names
    // when: lintPrdArtifactHandoff scans them
    // then: only non-peaks-prd names are ignored completely
    expect(lintPrdArtifactHandoff(makeSkill(ALL_MARKERS, { name: 'peaks-rd' }))).toEqual([]);
    expect(lintPrdArtifactHandoff(makeSkill('', { name: 'peaks-qa' }))).toEqual([]);
  });

  it('when peaks-prd declares all three markers, should pass with no hits', () => {
    // given: a peaks-prd body carrying each required marker
    // when: lintPrdArtifactHandoff scans it
    // then: no hit is emitted
    expect(lintPrdArtifactHandoff(makeSkill(ALL_MARKERS))).toEqual([]);
  });

  it('when lines is empty, should split the CRLF body and still find the markers', () => {
    // given: a SkillFile whose lines array is empty and whose CRLF body has all markers
    // when: lintPrdArtifactHandoff scans it
    // then: the body fallback finds the markers and passes
    const body = ALL_MARKERS.replace(/\n/g, '\r\n');
    expect(lintPrdArtifactHandoff(makeSkill(body, { lines: [] }))).toEqual([]);
  });

  it('when lines is provided, should trust lines over the body', () => {
    // given: complete markers in the body but incomplete lines
    // when: lintPrdArtifactHandoff scans it
    // then: the missing lines mark the required markers absent
    const skill = makeSkill(ALL_MARKERS, { lines: ['no markers here'] });
    expectOneHit(
      skill,
      'Preserved behavior, step 5.5 (write the immutable handoff), Transition verification gates'
    );
  });

  it('when lines is empty and body lacks every marker, should report all three missing', () => {
    // given: an empty lines array and a body without any marker
    // when: lintPrdArtifactHandoff scans it
    // then: all three markers are listed in canonical order
    const skill = makeSkill('plain prose only', { lines: [] });
    expectOneHit(
      skill,
      'Preserved behavior, step 5.5 (write the immutable handoff), Transition verification gates'
    );
  });
});

describe('render — individual and combined missing markers', () => {
  it('when only Preserved behavior is missing, should report just that marker', () => {
    // given: handoff step and transition gates present
    // when: scanned
    // then: only the preserved marker is reported
    expectOneHit(
      makeSkill('5.5 — write the immutable handoff\nTransition verification gates'),
      'Preserved behavior'
    );
  });

  it('when only step 5.5 is missing, should report the handoff step', () => {
    // given: Preserved behavior and transition gates present
    // when: scanned
    // then: only the handoff step is reported
    expectOneHit(
      makeSkill('Preserved behavior\nTransition verification gates'),
      'step 5.5 (write the immutable handoff)'
    );
  });

  it('when only Transition verification gates is missing, should report that heading', () => {
    // given: Preserved behavior and handoff step present
    // when: scanned
    // then: only the transition gates marker is reported
    expectOneHit(
      makeSkill('Preserved behavior\n5.5 — write the immutable handoff'),
      'Transition verification gates'
    );
  });

  it('when two markers are missing, should list them in contract order', () => {
    // given: only one of the three markers present in each case
    // when: scanned
    // then: the two absent markers appear in Preserved / step 5.5 / Transition order
    expectOneHit(
      makeSkill('Preserved behavior'),
      'step 5.5 (write the immutable handoff), Transition verification gates'
    );
    expectOneHit(
      makeSkill('5.5 — write the immutable handoff'),
      'Preserved behavior, Transition verification gates'
    );
    expectOneHit(
      makeSkill('Transition verification gates'),
      'Preserved behavior, step 5.5 (write the immutable handoff)'
    );
  });
});

describe('a11y — marker matching rules and hit payload', () => {
  it('when case varies or spacing around the em-dash changes, should match the regex forms', () => {
    // given: uppercase transition gates and a no-space step 5.5 variant
    // when: scanned
    // then: these variants satisfy their markers
    expect(
      lintPrdArtifactHandoff(
        makeSkill(
          'Preserved behavior\n5.5—write the immutable handoff\nTRANSITION VERIFICATION GATES'
        )
      )
    ).toEqual([]);
  });

  it('when Preserved behavior is lowercase or glued to a word, should not satisfy the marker', () => {
    // given: lowercase and boundary-violating preserved-behavior lines
    // when: scanned
    // then: only the preserved marker is missing
    const lower = makeSkill(
      'preserved behavior\n5.5 — write the immutable handoff\nTransition verification gates'
    );
    const glued = makeSkill(
      'Preserved behaviorX\n5.5 — write the immutable handoff\nTransition verification gates'
    );
    expectOneHit(lower, 'Preserved behavior');
    expectOneHit(glued, 'Preserved behavior');
  });

  it('when a hit is emitted, should carry the skill path and line 1 on every field', () => {
    // given: a skill with a custom path and no markers
    // when: scanned
    // then: the hit exposes the path, catalog id, rule and missing list
    const hits = lintPrdArtifactHandoff(
      makeSkill('nothing', { path: 'custom/peaks-prd/SKILL.md' })
    );
    expect(hits).toHaveLength(1);
    expect(hits[0]?.catalogId).toBe('rl-prd-artifact-handoff-001');
    expect(hits[0]?.file).toBe('custom/peaks-prd/SKILL.md');
    expect(hits[0]?.line).toBe(1);
    expect(hits[0]?.matchedText).toBe(
      'missing markers: Preserved behavior, step 5.5 (write the immutable handoff), Transition verification gates'
    );
  });
});
